// Performing with an actual hand. This wraps MediaPipe's hand
// landmarker, but only just: the package is an optional peer, loaded
// lazily through a variable specifier so the core builds and runs
// fine without it. No dependency, no camera code in the bundle until
// somebody asks for it. If it isn't there, you get a typed error you
// can show the user, not a module resolution stack trace.

export interface HandLandmark {
  x: number;
  y: number;
  z: number;
}

export interface HandSample {
  /** Palm centre, normalized 0–1, mirrored like a selfie preview. */
  x: number;
  y: number;
  /** Normalized units per second, smoothed. */
  vx: number;
  vy: number;
  /** Milliseconds. */
  t: number;
  /** All 21 landmarks, MediaPipe order, x already mirrored. */
  landmarks: HandLandmark[];
  handedness: 'Left' | 'Right' | null;
  confidence: number;
  /**
   * Thumb-to-index distance over hand size. Near 0 is a pinch —
   * handy as a grab, or mapped to scale while the palm conducts.
   */
  pinch: number;
}

export type TrackingCallback = (sample: HandSample) => void;

export interface TrackingAdapter {
  readonly kind: 'hand';
  readonly running: boolean;
  /** Resolves once the camera and model are live. Silence from the
   *  callback means no hand in frame, not an error. */
  start(callback: TrackingCallback): Promise<void>;
  stop(): void;
}

export type TrackingErrorCode =
  'module-unavailable' | 'model-unavailable' | 'camera-unavailable';

export class TrackingUnavailableError extends Error {
  readonly code: TrackingErrorCode;
  override readonly cause?: unknown;

  constructor(code: TrackingErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'TrackingUnavailableError';
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

// Structural stand-ins for the DOM bits, so this types without the
// DOM lib and tests can fake a video element.
export interface VideoLike {
  videoWidth: number;
  videoHeight: number;
  readyState: number;
  currentTime?: number;
  srcObject?: unknown;
  muted?: boolean;
  playsInline?: boolean;
  play(): Promise<void>;
  pause?(): void;
}

export interface HandTrackingOptions {
  /** Bring your own <video>; otherwise one is created offscreen and
   *  fed from the camera. */
  video?: VideoLike;
  /** Override where the optional package is loaded from. */
  moduleSpecifier?: string;
  modelAssetPath?: string;
  wasmPath?: string;
  delegate?: 'GPU' | 'CPU';
  numHands?: number;
  /** Mirror x so moving your hand right moves the sample right. */
  mirror?: boolean;
  onError?: (error: unknown) => void;
}

export const DEFAULT_HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
export const DEFAULT_WASM_PATH =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm';

// The slice of @mediapipe/tasks-vision we actually touch.
interface LandmarkerResult {
  landmarks?: HandLandmark[][];
  handedness?: { categoryName?: string; score?: number }[][];
  handednesses?: { categoryName?: string; score?: number }[][];
}
interface HandLandmarkerLike {
  detectForVideo(video: VideoLike, timestamp: number): LandmarkerResult;
  close?(): void;
}
interface MediaPipeModule {
  FilesetResolver: {
    forVisionTasks(wasmPath: string): Promise<unknown>;
  };
  HandLandmarker: {
    createFromOptions(
      fileset: unknown,
      options: Record<string, unknown>,
    ): Promise<HandLandmarkerLike>;
  };
}

interface StreamLike {
  getTracks(): { stop(): void }[];
}
interface BrowserGlobals {
  navigator?: {
    mediaDevices?: {
      getUserMedia(constraints: unknown): Promise<StreamLike>;
    };
  };
  document?: { createElement(tag: string): VideoLike };
  requestAnimationFrame?: (cb: () => void) => number;
  cancelAnimationFrame?: (id: number) => void;
  setTimeout?: (cb: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
  performance?: { now(): number };
}

const globals = globalThis as unknown as BrowserGlobals;
const now = (): number => globals.performance?.now() ?? Date.now();

async function loadMediaPipe(specifier: string): Promise<MediaPipeModule> {
  let loaded: unknown;
  try {
    // Variable specifier on purpose: bundlers leave this alone, so
    // the optional package never becomes a hard dependency.
    loaded = await import(/* @vite-ignore */ specifier);
  } catch (cause) {
    throw new TrackingUnavailableError(
      'module-unavailable',
      'Hand tracking needs the optional @mediapipe/tasks-vision package. ' +
        'Install it, or pass moduleSpecifier pointing at a build of it.',
      cause,
    );
  }
  const mod = loaded as Partial<MediaPipeModule>;
  if (!mod.FilesetResolver || !mod.HandLandmarker) {
    throw new TrackingUnavailableError(
      'module-unavailable',
      'The loaded module does not look like @mediapipe/tasks-vision ' +
        '(no FilesetResolver / HandLandmarker).',
    );
  }
  return mod as MediaPipeModule;
}

class HandTracking implements TrackingAdapter {
  readonly kind = 'hand' as const;
  private readonly options: HandTrackingOptions;
  private landmarker: HandLandmarkerLike;
  private video: VideoLike | null = null;
  private stream: StreamLike | null = null;
  private ownStream = false;
  private callback: TrackingCallback | null = null;
  private frameId: number | null = null;
  private timerId: unknown = null;
  private last: HandSample | null = null;
  private lastTimestamp = -1;
  private lastVideoTime = -1;
  running = false;

  constructor(landmarker: HandLandmarkerLike, options: HandTrackingOptions) {
    this.landmarker = landmarker;
    this.options = options;
  }

  async start(callback: TrackingCallback): Promise<void> {
    if (this.running) return;
    this.callback = callback;
    try {
      this.video = await this.openVideo();
    } catch (cause) {
      this.callback = null;
      if (cause instanceof TrackingUnavailableError) throw cause;
      throw new TrackingUnavailableError(
        'camera-unavailable',
        'Could not open the camera for hand tracking.',
        cause,
      );
    }
    this.running = true;
    this.last = null;
    this.lastTimestamp = -1;
    this.lastVideoTime = -1;
    this.schedule();
  }

  stop(): void {
    this.running = false;
    this.callback = null;
    if (this.frameId !== null) globals.cancelAnimationFrame?.(this.frameId);
    if (this.timerId !== null) globals.clearTimeout?.(this.timerId);
    this.frameId = null;
    this.timerId = null;
    if (this.ownStream) {
      for (const track of this.stream?.getTracks() ?? []) track.stop();
    }
    this.stream = null;
    this.ownStream = false;
    this.video?.pause?.();
    this.video = null;
    this.last = null;
  }

  private async openVideo(): Promise<VideoLike> {
    let video = this.options.video;
    if (!video) {
      if (!globals.document) {
        throw new TrackingUnavailableError(
          'camera-unavailable',
          'No document to create a video element in; pass options.video.',
        );
      }
      video = globals.document.createElement('video');
      video.muted = true;
      video.playsInline = true;
    }
    if (!video.srcObject) {
      const mediaDevices = globals.navigator?.mediaDevices;
      if (!mediaDevices) {
        throw new TrackingUnavailableError(
          'camera-unavailable',
          'No camera API here (navigator.mediaDevices is missing).',
        );
      }
      this.stream = await mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: 640, height: 480 },
        audio: false,
      });
      this.ownStream = true;
      video.srcObject = this.stream;
    }
    await video.play();
    return video;
  }

  private schedule(): void {
    if (!this.running) return;
    if (globals.requestAnimationFrame) {
      this.frameId = globals.requestAnimationFrame(() => this.frame());
    } else if (globals.setTimeout) {
      this.timerId = globals.setTimeout(() => this.frame(), 33);
    }
  }

  private frame(): void {
    if (!this.running || !this.video || !this.callback) return;
    try {
      const video = this.video;
      const ready = video.readyState >= 2 && video.videoWidth > 0;
      const fresh =
        video.currentTime === undefined || video.currentTime !== this.lastVideoTime;
      if (ready && fresh) {
        this.lastVideoTime = video.currentTime ?? this.lastVideoTime;
        // detectForVideo insists timestamps strictly increase.
        const timestamp = Math.max(now(), this.lastTimestamp + 1);
        this.lastTimestamp = timestamp;
        const result = this.landmarker.detectForVideo(video, timestamp);
        const sample = this.toSample(result, timestamp);
        if (sample) {
          this.last = sample;
          this.callback(sample);
        }
      }
    } catch (error) {
      this.stop();
      this.options.onError?.(error);
      return;
    }
    this.schedule();
  }

  private toSample(result: LandmarkerResult, t: number): HandSample | null {
    const raw = result.landmarks?.[0];
    if (!raw || raw.length < 21) return null;
    const mirror = this.options.mirror ?? true;
    const landmarks = raw.map((p) => ({
      x: mirror ? 1 - p.x : p.x,
      y: p.y,
      z: p.z ?? 0,
    }));

    // Palm centre: wrist and the four knuckles. Steadier than a
    // fingertip, which is what you want for a baton; the fingers
    // are still there in landmarks for finer gestures.
    const palm = [0, 5, 9, 13, 17].map((i) => landmarks[i] as HandLandmark);
    const x = palm.reduce((sum, p) => sum + p.x, 0) / palm.length;
    const y = palm.reduce((sum, p) => sum + p.y, 0) / palm.length;

    const dist = (a: HandLandmark, b: HandLandmark): number =>
      Math.hypot(a.x - b.x, a.y - b.y);
    const handSize = Math.max(
      dist(landmarks[0] as HandLandmark, landmarks[9] as HandLandmark),
      1e-6,
    );
    const pinch =
      dist(landmarks[4] as HandLandmark, landmarks[8] as HandLandmark) / handSize;

    let vx = 0;
    let vy = 0;
    if (this.last) {
      const dt = (t - this.last.t) / 1000;
      if (dt > 0 && dt < 0.25) {
        const a = 0.45;
        vx = this.last.vx + ((x - this.last.x) / dt - this.last.vx) * a;
        vy = this.last.vy + ((y - this.last.y) / dt - this.last.vy) * a;
      }
    }

    const category = (result.handedness ?? result.handednesses)?.[0]?.[0];
    const handedness =
      category?.categoryName === 'Left' || category?.categoryName === 'Right'
        ? category.categoryName
        : null;

    return {
      x,
      y,
      vx,
      vy,
      t,
      landmarks,
      handedness,
      confidence: category?.score ?? 0,
      pinch,
    };
  }
}

// Loads the optional package and the model, and hands back an
// adapter ready to start. Rejects with TrackingUnavailableError if
// the package or model can't be had — check `error.code`.
export async function createHandTracking(
  options: HandTrackingOptions = {},
): Promise<TrackingAdapter> {
  const specifier: string = options.moduleSpecifier ?? '@mediapipe/tasks-vision';
  const mediapipe = await loadMediaPipe(specifier);

  let landmarker: HandLandmarkerLike;
  try {
    const fileset = await mediapipe.FilesetResolver.forVisionTasks(
      options.wasmPath ?? DEFAULT_WASM_PATH,
    );
    landmarker = await mediapipe.HandLandmarker.createFromOptions(fileset, {
      baseOptions: {
        modelAssetPath: options.modelAssetPath ?? DEFAULT_HAND_MODEL_URL,
        delegate: options.delegate ?? 'GPU',
      },
      runningMode: 'VIDEO',
      numHands: options.numHands ?? 1,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  } catch (cause) {
    if (cause instanceof TrackingUnavailableError) throw cause;
    throw new TrackingUnavailableError(
      'model-unavailable',
      'Hand tracking model failed to load.',
      cause,
    );
  }

  return new HandTracking(landmarker, options);
}

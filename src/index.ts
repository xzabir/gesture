/**
 * Gesture — perform animation.
 *
 * Conduct typography and motion with pointer or touch, record the
 * take, and export editable keyframes. The engine is three pieces:
 * a Recorder captures values as a hand produces them, a Timeline
 * samples the resulting performance at any instant, and a Player
 * walks that timeline frame by frame. Around those sit the
 * Conductor (letters answering a baton), input adapters (pointer,
 * hand tracking), and exporters that turn a performance into JSON,
 * CSS, WAAPI, After Effects, and Blender keyframes.
 */

export const VERSION = '0.2.0';

export {
  KNOWN_PROPERTIES,
  emptyPerformance,
  isPerformance,
  sampleKey,
  type CubicBezier,
  type EasingName,
  type Keyframe,
  type KnownProperty,
  type Layer,
  type LayerKind,
  type Performance,
  type RecordedSample,
  type SampleMap,
  type Track,
  type Vec2,
} from './core/types.js';

export {
  Player,
  Timeline,
  applyEasing,
  clamp,
  clamp01,
  cubicBezier,
  lerp,
  sampleTrack,
  type FrameCallback,
  type PlayerOptions,
} from './core/timeline.js';

export {
  Recorder,
  simplifySamples,
  type RecorderLayer,
  type RecorderOptions,
} from './core/recorder.js';

export {
  Conductor,
  conductTypography,
  type ConductPointer,
  type ConductorOptions,
  type LetterHome,
  type LetterPose,
} from './core/conductor.js';

// Interpolation helpers. `clamp`, `lerp`, and `cubicBezier` above are
// the canonical copies; this module adds the spring, the named
// easings, and path smoothing on top of them.
export {
  Spring,
  catmullRom,
  ease,
  smoothPath,
  type Point,
  type SpringOptions,
} from './core/interpolation.js';

export {
  PointerInput,
  type PointerCallback,
  type PointerEventLike,
  type PointerInputOptions,
  type PointerPhase,
  type PointerSample,
  type PointerTarget,
} from './core/input/pointer.js';

export {
  DEFAULT_HAND_MODEL_URL,
  DEFAULT_WASM_PATH,
  TrackingUnavailableError,
  createHandTracking,
  type HandLandmark,
  type HandSample,
  type HandTrackingOptions,
  type TrackingAdapter,
  type TrackingCallback,
  type TrackingErrorCode,
  type VideoLike,
} from './core/input/tracking.js';

export {
  GESTURE_SCHEMA,
  exportJSON,
  parseJSON,
  toGestureDocument,
  type GestureDocument,
} from './exporters/json.js';
export { cssEasing, exportCSS } from './exporters/css.js';
export { exportWAAPI } from './exporters/waapi.js';
export { exportAfterEffects } from './exporters/after-effects.js';
export { exportBlender } from './exporters/blender.js';
export { downloadText } from './exporters/download.js';

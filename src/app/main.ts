// Gesture playground.
//
// Conduct the selected layer with the pointer, record the take, scrub it,
// bend it in the curve editor, export keyframes that open anywhere.
//
// Built on the engine: a Recorder captures the take, a Timeline holds it,
// a Player walks it, the Conductor phrases the letters, and the exporters
// write the files. The local model below is only the stage's view of a
// performance — layers with a pose now and keyframes over time.

import {
  Conductor,
  Player,
  Recorder,
  Timeline,
  exportAfterEffects,
  exportBlender,
  exportCSS,
  exportJSON,
  exportWAAPI,
  type Performance,
} from '../index';
import { CurveEditor, type CurvePoint, type CurveRange } from './curve-editor';
import './style.css';

type Prop = 'x' | 'y' | 'scale' | 'rotation' | 'weight';
type Pose = Record<Prop, number>;
type ShapeKind = 'disc' | 'ring' | 'bar' | 'block';

interface Keyframe extends Pose {
  t: number;
}

interface Layer {
  id: number;
  name: string;
  kind: 'type' | 'shape';
  text: string;
  shape: ShapeKind;
  visible: boolean;
  pose: Pose; // where it is now
  target: Pose; // where the hand / playhead wants it
  tracking: number;
  keys: Keyframe[];
  node: HTMLElement;
  letters: HTMLElement[];
  letterLag: { x: number; y: number; vx: number; vy: number }[];
}

const PROPS: { id: Prop; label: string; range: CurveRange }[] = [
  {
    id: 'x',
    label: 'X',
    range: { min: -0.45, max: 0.45, format: (v) => `${Math.round(v * 100)}%` },
  },
  {
    id: 'y',
    label: 'Y',
    range: { min: -0.45, max: 0.45, format: (v) => `${Math.round(v * 100)}%` },
  },
  {
    id: 'scale',
    label: 'Scale',
    range: { min: 0.4, max: 1.8, format: (v) => v.toFixed(2) },
  },
  {
    id: 'rotation',
    label: 'Rotate',
    range: {
      min: -0.6,
      max: 0.6,
      format: (v) => `${Math.round((v * 180) / Math.PI)}°`,
    },
  },
  {
    id: 'weight',
    label: 'Weight',
    range: { min: 100, max: 900, format: (v) => `${Math.round(v)}` },
  },
];
const SHAPES: ShapeKind[] = ['disc', 'ring', 'bar', 'block'];
const MAX_RECORD_S = 30;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const smoother = (k: number) => k * k * k * (k * (k * 6 - 15) + 10);
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'layer';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const stage = $('stage');
const layersStage = $('layers-stage');
const baton = $('baton');
const hint = $('hint');
const readout = $('readout');
const statusEl = $('status');
const layerList = $('layer-list');
const layerText = $<HTMLInputElement>('layer-text');
const shapeKindBtn = $<HTMLButtonElement>('shape-kind');
const deleteLayerBtn = $<HTMLButtonElement>('layer-delete');
const conductBtn = $<HTMLButtonElement>('conduct');
const recordBtn = $<HTMLButtonElement>('record');
const recordLabel = $('record-label');
const playBtn = $<HTMLButtonElement>('play');
const playLabel = $('play-label');
const loopBtn = $<HTMLButtonElement>('loop');
const curveToggle = $<HTMLButtonElement>('curve-toggle');
const curvePanel = $('curve-panel');
const curveLayerName = $('curve-layer-name');
const propChips = $('prop-chips');
const curveReadout = $('curve-readout');
const keyAddBtn = $<HTMLButtonElement>('key-add');
const keyDeleteBtn = $<HTMLButtonElement>('key-delete');
const scrub = $<HTMLInputElement>('scrub');
const timeNow = $('time-now');
const timeEnd = $('time-end');
const fpsSelect = $<HTMLSelectElement>('fps');
const exportBtn = $<HTMLButtonElement>('export');
const exportMenu = $('export-menu');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let nextId = 1;
const layers: Layer[] = [];
let selectedId = 0;
let prop: Prop = 'y';
let fps = 30;
let playhead = 0;
let playing = false;
let loop = true;
let conducting = true;
let recording: { layerId: number; startedAt: number; raw: Keyframe[] } | null = null;
let timeline: Timeline | null = null;
let player: Player | null = null;
let timelineDirty = true;
let coreRecorder: Recorder | null = null;
const conductor = new Conductor();

const pointer = {
  nx: 0.5,
  ny: 0.5,
  vx: 0,
  vy: 0,
  press: 0,
  seen: false,
  last: 0,
  x: 0,
  y: 0,
};

const selected = (): Layer =>
  layers.find((l) => l.id === selectedId) ?? (layers[0] as Layer);
const duration = (): number =>
  Math.max(
    2,
    ...layers.map((l) =>
      l.keys.length ? (l.keys[l.keys.length - 1] as Keyframe).t : 0,
    ),
  );

function setStatus(text: string): void {
  statusEl.textContent = text;
}

/* ------------------------------------------------------------------ layers */

function basePose(): Pose {
  return { x: 0, y: 0, scale: 1, rotation: 0, weight: 560 };
}

function buildLetters(layer: Layer): void {
  layer.node.innerHTML = '';
  layer.letters = [];
  layer.letterLag = [];
  if (layer.kind === 'shape') {
    const fill = document.createElement('div');
    fill.className = 'shape-fill';
    layer.node.append(fill);
    return;
  }
  const makeRow = (echo: boolean): HTMLElement[] => {
    const row = document.createElement('span');
    if (echo) {
      row.className = 'echo';
      row.setAttribute('aria-hidden', 'true');
    }
    const spans: HTMLElement[] = [];
    for (const ch of layer.text || ' ') {
      const span = document.createElement('span');
      span.className = 'letter';
      span.textContent = ch === ' ' ? ' ' : ch;
      row.append(span);
      spans.push(span);
    }
    layer.node.append(row);
    return spans;
  };
  const echoLetters = makeRow(true);
  const mainLetters = makeRow(false);
  layer.letters = mainLetters;
  layer.letterLag = mainLetters.map(() => ({ x: 0, y: 0, vx: 0, vy: 0 }));
  // The acid echo trails the same letters; keep a handle for the lag pass.
  (layer as Layer & { echoLetters?: HTMLElement[] }).echoLetters = echoLetters;
}

function addLayer(
  kind: 'type' | 'shape',
  text: string,
  shape: ShapeKind = 'disc',
): Layer {
  const node = document.createElement('div');
  node.className = kind === 'type' ? 'layer-node type-node' : 'layer-node shape-node';
  if (kind === 'shape') node.dataset.shape = shape;
  node.dataset.layerId = String(nextId);
  layersStage.append(node);
  const layer: Layer = {
    id: nextId++,
    name:
      kind === 'type'
        ? text
        : `Shape ${layers.filter((l) => l.kind === 'shape').length + 1}`,
    kind,
    text,
    shape,
    visible: true,
    pose: basePose(),
    target: basePose(),
    tracking: 0,
    keys: [],
    node,
    letters: [],
    letterLag: [],
  };
  // New layers land slightly off-centre so they don't hide the last one.
  if (layers.length > 0) {
    layer.pose.y = layer.target.y = 0.16;
    layer.pose.scale = layer.target.scale = kind === 'shape' ? 0.8 : 0.55;
  }
  layers.push(layer);
  buildLetters(layer);
  return layer;
}

function renderLayerList(): void {
  layerList.innerHTML = '';
  layers.forEach((layer, i) => {
    const li = document.createElement('li');
    li.className =
      'layer-row' +
      (layer.id === selectedId ? ' is-selected' : '') +
      (layer.visible ? '' : ' is-hidden-layer');

    const main = document.createElement('button');
    main.type = 'button';
    main.className = 'layer-main';
    main.setAttribute('aria-current', layer.id === selectedId ? 'true' : 'false');
    main.innerHTML =
      `<span class="idx">${String(i + 1).padStart(2, '0')}</span>` +
      `<span class="name"></span><span class="kind">${layer.kind}</span>`;
    (main.querySelector('.name') as HTMLElement).textContent = layer.name;
    main.addEventListener('click', () => selectLayer(layer.id));

    const eye = document.createElement('button');
    eye.type = 'button';
    eye.className = 'eye';
    eye.textContent = layer.visible ? '◉' : '○';
    eye.title = layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`;
    eye.setAttribute('aria-label', eye.title);
    eye.setAttribute('aria-pressed', String(layer.visible));
    eye.addEventListener('click', () => {
      layer.visible = !layer.visible;
      layer.node.classList.toggle('is-hidden', !layer.visible);
      renderLayerList();
      setStatus(layer.visible ? `${layer.name} shown` : `${layer.name} hidden`);
    });

    li.append(main, eye);
    layerList.append(li);
  });

  const layer = selected();
  layerText.value = layer.kind === 'type' ? layer.text : '';
  layerText.disabled = layer.kind !== 'type';
  shapeKindBtn.hidden = layer.kind !== 'shape';
  shapeKindBtn.textContent = `Shape: ${layer.shape}`;
  deleteLayerBtn.disabled = layers.length <= 1;
  curveLayerName.textContent = layer.name;
  renderPropChips();
}

function renderPropChips(): void {
  propChips.innerHTML = '';
  const layer = selected();
  if (layer.kind === 'shape' && prop === 'weight') prop = 'scale';
  for (const p of PROPS) {
    if (layer.kind === 'shape' && p.id === 'weight') continue;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.textContent = p.label;
    chip.setAttribute('aria-pressed', String(p.id === prop));
    chip.addEventListener('click', () => {
      prop = p.id;
      renderPropChips();
      refreshCurve();
    });
    propChips.append(chip);
  }
}

function selectLayer(id: number): void {
  selectedId = id;
  for (const layer of layers) {
    layer.node.classList.toggle('is-selected', layer.id === id);
  }
  renderLayerList();
  refreshCurve();
  setStatus(`${selected().name} selected — conduct it`);
}

/* --------------------------------------------------------------- keyframes */

function sampleKeys(keys: Keyframe[], t: number): Pose {
  if (!keys.length) return basePose();
  const first = keys[0] as Keyframe;
  if (t <= first.t) return { ...first };
  const last = keys[keys.length - 1] as Keyframe;
  if (t >= last.t) return { ...last };
  let i = 1;
  while ((keys[i] as Keyframe).t < t) i++;
  const a = keys[i - 1] as Keyframe;
  const b = keys[i] as Keyframe;
  const k = smoother((t - a.t) / Math.max(1e-6, b.t - a.t));
  return {
    x: lerp(a.x, b.x, k),
    y: lerp(a.y, b.y, k),
    scale: lerp(a.scale, b.scale, k),
    rotation: lerp(a.rotation, b.rotation, k),
    weight: lerp(a.weight, b.weight, k),
  };
}

/** The stage as the engine sees it: x/y normalized 0–1, one track per property. */
function buildPerformance(): Performance {
  const d = duration();
  return {
    name: 'gesture take',
    duration: d,
    fps,
    layers: layers.map((layer) => {
      const frames = layer.keys.length
        ? layer.keys
        : [
            { t: 0, ...layer.pose },
            { t: d, ...layer.pose },
          ];
      return {
        id: String(layer.id),
        name: layer.name,
        kind: layer.kind,
        tracks: (['x', 'y', 'scale', 'rotation', 'weight'] as Prop[]).map((p) => ({
          id: `${layer.id}.${p}`,
          property: p,
          keyframes: frames.map((k) => ({
            time: k.t,
            value: p === 'x' || p === 'y' ? k[p] + 0.5 : k[p],
            easing: 'ease-in-out' as const,
          })),
        })),
      };
    }),
  };
}

function applyValues(values: Map<string, number>, exceptId?: number): void {
  for (const layer of layers) {
    if (layer.id === exceptId || !layer.keys.length) continue;
    const pose = { ...layer.pose };
    for (const p of ['x', 'y', 'scale', 'rotation', 'weight'] as Prop[]) {
      const value = values.get(`${layer.id}.${p}`);
      if (value !== undefined) pose[p] = p === 'x' || p === 'y' ? value - 0.5 : value;
    }
    layer.target = pose;
    layer.pose = { ...pose };
  }
}

/** Rebuild the engine timeline after any edit, keeping the playhead put. */
function rebuildTimeline(): void {
  timelineDirty = false;
  timeline = new Timeline(buildPerformance());
  if (!player) {
    player = new Player(
      timeline,
      (values, time) => {
        if (recording) return;
        playhead = time;
        applyValues(values);
        syncScrub();
      },
      {
        loop,
        onEnded: () => {
          setPlaying(false);
          setStatus('Played back');
        },
      },
    );
  } else {
    const wasPlaying = playing;
    player.load(timeline);
    player.loop = loop;
    player.seek(clamp(playhead, 0, duration()));
    if (wasPlaying) player.play();
  }
}

function applyTimeline(t: number, exceptId?: number): void {
  if (timelineDirty || !timeline) rebuildTimeline();
  if (timeline) applyValues(timeline.sample(t), exceptId);
}

/** A recorded take, thinned to the keys a hand would actually edit. */
function thinTake(raw: Keyframe[]): Keyframe[] {
  if (raw.length < 2) return raw;
  const kept: Keyframe[] = [raw[0] as Keyframe];
  for (const frame of raw.slice(1, -1)) {
    const prev = kept[kept.length - 1] as Keyframe;
    const moved =
      Math.abs(frame.x - prev.x) > 0.006 ||
      Math.abs(frame.y - prev.y) > 0.006 ||
      Math.abs(frame.scale - prev.scale) > 0.015 ||
      Math.abs(frame.rotation - prev.rotation) > 0.015 ||
      Math.abs(frame.weight - prev.weight) > 18 ||
      frame.t - prev.t > 0.3;
    if (moved) kept.push(frame);
  }
  kept.push(raw[raw.length - 1] as Keyframe);
  return kept;
}

/** The take that's loaded on arrival, so play/scrub/export work at once. */
function demoTake(): Keyframe[] {
  const rows: [number, number, number, number, number, number][] = [
    // t,    x,     y,     scale, rotation, weight
    [0.0, -0.1, 0.05, 0.92, -0.05, 340],
    [0.6, -0.04, -0.03, 1.0, -0.01, 520],
    [1.2, 0.07, -0.08, 1.1, 0.04, 760],
    [1.8, 0.11, 0.0, 1.04, 0.07, 640],
    [2.4, 0.02, 0.07, 0.96, 0.02, 420],
    [3.0, -0.08, 0.02, 1.02, -0.04, 580],
    [3.6, -0.03, -0.05, 1.08, -0.02, 720],
    [4.0, -0.1, 0.05, 0.92, -0.05, 340], // lands where it started: loops clean
  ];
  return rows.map(([t, x, y, scale, rotation, weight]) => ({
    t,
    x,
    y,
    scale,
    rotation,
    weight,
  }));
}

/* ------------------------------------------------------------ curve editor */

const curve = new CurveEditor($<HTMLCanvasElement>('curve'), {
  playhead: () => playhead,
  onChange: (points) => syncKeysFromCurve(points),
  onSelect: (_index, point) => {
    keyDeleteBtn.disabled = !point || selected().keys.length <= 2;
    if (point) {
      const range = PROPS.find((p) => p.id === prop)?.range;
      curveReadout.textContent = `${point.t.toFixed(2)}s · ${range?.format(point.value) ?? ''}`;
    } else {
      curveReadout.textContent = '';
    }
  },
});

function refreshCurve(): void {
  const layer = selected();
  const range = PROPS.find((p) => p.id === prop)?.range as CurveRange;
  curve.setData(
    layer.keys.map((k) => ({ t: k.t, value: k[prop] })),
    duration(),
    range,
  );
  keyDeleteBtn.disabled = curve.selected < 0 || layer.keys.length <= 2;
  syncScrub();
}

function syncKeysFromCurve(points: CurvePoint[]): void {
  const layer = selected();
  const old = layer.keys;
  layer.keys = points.map((point) => {
    // Other properties keep whatever the take was doing at that moment.
    const base = old.length ? sampleKeys(old, point.t) : { ...layer.pose };
    return { t: point.t, ...base, [prop]: point.value } as Keyframe;
  });
  timelineDirty = true;
  // Keep the stage honest while editing: show the playhead pose.
  if (!playing && !recording) applyTimeline(playhead);
  syncScrub();
}

/* ---------------------------------------------------------------- transport */

function syncScrub(): void {
  const d = duration();
  scrub.max = String(d);
  scrub.value = String(clamp(playhead, 0, d));
  scrub.style.setProperty('--fill', `${(clamp(playhead, 0, d) / d) * 100}%`);
  timeNow.textContent = `${playhead.toFixed(2)}s`;
  timeEnd.textContent = `${d.toFixed(2)}s`;
}

function setPlaying(next: boolean): void {
  playing = next;
  playBtn.setAttribute('aria-pressed', String(next));
  playLabel.textContent = next ? 'Pause' : 'Play';
  if (!player) return;
  if (next) {
    if (timelineDirty) rebuildTimeline();
    player.loop = loop;
    player.seek(playhead >= duration() - 0.001 ? 0 : playhead);
    player.play();
  } else {
    player.pause();
  }
}

function togglePlay(): void {
  if (recording) return;
  if (playing) {
    setPlaying(false);
    setStatus(`Paused at ${playhead.toFixed(2)}s`);
    return;
  }
  setPlaying(true);
  hint.classList.add('gone');
  setStatus('Playing');
}

function toggleLoop(): void {
  loop = !loop;
  loopBtn.setAttribute('aria-pressed', String(loop));
  if (player) player.loop = loop;
  setStatus(loop ? 'Loop on' : 'Loop off');
}

function toggleRecord(): void {
  if (recording) {
    const take = recording;
    recording = null;
    recordBtn.setAttribute('aria-pressed', 'false');
    recordLabel.textContent = 'Record';
    playBtn.disabled = false;
    const layer = layers.find((l) => l.id === take.layerId) ?? selected();
    coreRecorder?.stop();
    if (take.raw.length > 4 && (take.raw[take.raw.length - 1] as Keyframe).t > 0.25) {
      layer.keys = thinTake(take.raw);
      timelineDirty = true;
      playhead = 0;
      applyTimeline(0);
      selectLayer(layer.id);
      setStatus(
        `${layer.keys.length} keyframes · ${duration().toFixed(1)}s take on ${layer.name}`,
      );
    } else {
      setStatus('Too short — hold the take a little longer');
    }
    refreshCurve();
    return;
  }
  setPlaying(false);
  playhead = 0;
  recording = { layerId: selectedId, startedAt: performance.now(), raw: [] };
  recordBtn.setAttribute('aria-pressed', 'true');
  recordLabel.textContent = 'Stop';
  playBtn.disabled = true;
  hint.classList.add('gone');
  setStatus(`Recording ${selected().name} — perform`);
  coreRecorder = new Recorder({
    layers: layers.map((l) => ({ id: String(l.id), name: l.name, kind: l.kind })),
  });
  coreRecorder.start();
}

/* ----------------------------------------------------------------- conduct */

function conductTarget(now: number): Pose {
  let { nx, ny } = pointer;
  if (!pointer.seen && !reducedMotion) {
    // Idle: the word conducts itself until a hand shows up.
    const t = now / 1000;
    nx = 0.5 + Math.sin(t * 0.55) * 0.26;
    ny = 0.5 + Math.sin(t * 0.83 + 1.2) * 0.2;
  }
  return {
    x: (nx - 0.5) * 0.55,
    y: (ny - 0.5) * 0.55,
    scale: 0.8 + ny * 0.45 + pointer.press * 0.14,
    rotation: (nx - 0.5) * 0.3 + clamp(pointer.vx * 0.00012, -0.18, 0.18),
    weight: clamp(240 + ny * 560 + pointer.press * 110, 100, 900),
  };
}

function renderLayer(layer: Layer, dt: number): void {
  const rect = stage.getBoundingClientRect();
  const { pose } = layer;
  layer.node.style.transform =
    `translate(-50%, -50%) translate(${pose.x * rect.width}px, ${pose.y * rect.height}px)` +
    ` rotate(${pose.rotation}rad) scale(${pose.scale})`;

  if (layer.kind !== 'type') return;
  const weight = Math.round(pose.weight);
  const echo = (layer as Layer & { echoLetters?: HTMLElement[] }).echoLetters ?? [];

  // While a hand is conducting this layer, the Conductor phrases the
  // letters: near the baton they swell and lean, the rest follow.
  const conducted =
    conducting && pointer.seen && !playing && !reducedMotion && layer.id === selectedId
      ? conductor.update(
          {
            x: pointer.nx,
            y: pointer.ny,
            vx: pointer.vx / Math.max(1, rect.width),
            vy: pointer.vy / Math.max(1, rect.height),
          },
          dt,
          layer.letters.map((_, i) => ({
            x: 0.5 + pose.x + (i - (layer.letters.length - 1) / 2) * 0.085,
            y: 0.46 + pose.y,
          })),
        )
      : null;
  if (conducted?.length) {
    layer.tracking = Math.max(
      layer.tracking,
      Math.abs((conducted[0] as { tracking: number }).tracking),
    );
  }
  layer.letters.forEach((letter, i) => {
    const lag = layer.letterLag[i] as Layer['letterLag'][number];
    // Each letter chases the layer, a little lazier than the one before it.
    const stiffness = reducedMotion ? 400 : 170 - i * 12;
    lag.vx += (-lag.x * stiffness - lag.vx * 15) * dt;
    lag.vy += (-lag.y * stiffness - lag.vy * 15) * dt;
    lag.x += lag.vx * dt;
    lag.y += lag.vy * dt;
    const tilt = clamp(lag.x * 0.004, -0.2, 0.2);
    const phrase = conducted?.[i];
    const homeX = 0.5 + pose.x + (i - (layer.letters.length - 1) / 2) * 0.085;
    const dx = lag.x + (phrase ? (phrase.x - homeX) * rect.width : 0);
    const dy = lag.y + (phrase ? (phrase.y - (0.46 + pose.y)) * rect.height : 0);
    const letterWeight = phrase ? Math.round(phrase.weight) : weight;
    const transform =
      `translate(${dx}px, ${dy}px) rotate(${tilt + (phrase?.rotation ?? 0)}rad)` +
      (phrase ? ` scale(${phrase.scale})` : '');
    letter.style.transform = transform;
    letter.style.fontWeight = String(letterWeight);
    letter.style.fontVariationSettings = `"wght" ${letterWeight}`;
    const echoLetter = echo[i];
    if (echoLetter) {
      echoLetter.style.transform =
        `translate(${dx - clamp(pointer.vx * 0.01, -16, 16)}px,` +
        ` ${dy - clamp(pointer.vy * 0.01, -16, 16)}px) rotate(${tilt}rad)`;
      echoLetter.style.fontWeight = String(letterWeight);
      echoLetter.style.fontVariationSettings = `"wght" ${letterWeight}`;
    }
  });
  layer.node.style.letterSpacing = `${layer.tracking * 0.09}em`;
}

let lastFrame = performance.now();
let lastCurveHead = -1;

function frame(now: number): void {
  const dt = clamp((now - lastFrame) / 1000, 0.001, 0.033);
  lastFrame = now;
  const decay = Math.exp(-dt * 5);
  pointer.vx *= decay;
  pointer.vy *= decay;

  if (recording) {
    const elapsed = (now - recording.startedAt) / 1000;
    playhead = elapsed;
    const layer = layers.find((l) => l.id === recording?.layerId) ?? selected();
    if (conducting) layer.target = conductTarget(now);
    applyTimeline(elapsed, layer.id); // other layers play along: overdub
    if (elapsed >= MAX_RECORD_S) toggleRecord();
    else setStatus(`● ${elapsed.toFixed(1)}s — recording ${layer.name}`);
  } else if (conducting && !pointer.seen && !playing) {
    // (while playing, the Player owns the playhead and the poses)
    selected().target = conductTarget(now); // idle self-conduct
  }

  for (const layer of layers) {
    const prevX = layer.pose.x;
    const prevY = layer.pose.y;
    // Playback and scrub track tightly; a live hand gets more spring.
    const grip = playing || recording ? 14 : 8;
    const k = reducedMotion ? 1 : 1 - Math.exp(-dt * grip);
    for (const p of ['x', 'y', 'scale', 'rotation', 'weight'] as Prop[]) {
      layer.pose[p] = lerp(layer.pose[p], layer.target[p], k);
    }
    const speed = Math.hypot(pointer.vx, pointer.vy);
    layer.tracking = lerp(
      layer.tracking,
      clamp(speed / 4200, 0, 1),
      1 - Math.exp(-dt * 6),
    );
    // Feed layer velocity into the letter lag.
    const rect = stage.getBoundingClientRect();
    const vx = ((layer.pose.x - prevX) * rect.width) / dt;
    const vy = ((layer.pose.y - prevY) * rect.height) / dt;
    layer.letterLag.forEach((lag, i) => {
      lag.vx -= vx * i * 0.055 * dt * 10;
      lag.vy -= vy * i * 0.055 * dt * 10;
    });
    renderLayer(layer, dt);
  }

  if (recording) {
    const layer = layers.find((l) => l.id === recording?.layerId) ?? selected();
    const t = (now - recording.startedAt) / 1000;
    recording.raw.push({ t, ...layer.pose });
    if (coreRecorder) {
      const id = String(layer.id);
      coreRecorder.record(id, 'x', layer.pose.x + 0.5, t);
      coreRecorder.record(id, 'y', layer.pose.y + 0.5, t);
      coreRecorder.record(id, 'scale', layer.pose.scale, t);
      coreRecorder.record(id, 'rotation', layer.pose.rotation, t);
      coreRecorder.record(id, 'weight', layer.pose.weight, t);
    }
  }

  if (playing || recording) syncScrub();
  if (Math.abs(playhead - lastCurveHead) > 0.004 && !curvePanel.hidden) {
    lastCurveHead = playhead;
    curve.draw();
  }

  const layer = selected();
  readout.innerHTML =
    `x <b>${(0.5 + layer.pose.x).toFixed(2)}</b> &nbsp; y <b>${(0.5 + layer.pose.y).toFixed(2)}</b>` +
    ` &nbsp; scale <b>${layer.pose.scale.toFixed(2)}</b>` +
    ` &nbsp; rot <b>${Math.round((layer.pose.rotation * 180) / Math.PI)}°</b>` +
    (layer.kind === 'type'
      ? ` &nbsp; wght <b>${Math.round(layer.pose.weight)}</b>`
      : '');

  requestAnimationFrame(frame);
}

/* ----------------------------------------------------------------- exports */

interface ExportData {
  name: string;
  fps: number;
  duration: number;
  layers: {
    name: string;
    kind: 'type' | 'shape';
    text?: string;
    shape?: ShapeKind;
    keyframes: Keyframe[];
  }[];
}

function bakedFrames(layer: Layer): Keyframe[] {
  const d = duration();
  const frames: Keyframe[] = [];
  const count = Math.max(1, Math.round(d * fps));
  for (let i = 0; i <= count; i++) {
    const t = Math.min(d, i / fps);
    const pose = layer.keys.length ? sampleKeys(layer.keys, t) : { ...layer.pose };
    frames.push({
      t: round(t),
      x: round(0.5 + pose.x),
      y: round(0.5 + pose.y),
      scale: round(pose.scale),
      rotation: round(pose.rotation),
      weight: Math.round(pose.weight),
    });
  }
  return frames;
}

const round = (n: number) => Math.round(n * 10000) / 10000;

function exportData(): ExportData {
  return {
    name: 'gesture',
    fps,
    duration: round(duration()),
    layers: layers.map((layer) => ({
      name: layer.name,
      kind: layer.kind,
      ...(layer.kind === 'type' ? { text: layer.text } : { shape: layer.shape }),
      keyframes: bakedFrames(layer),
    })),
  };
}

const transformOf = (k: Keyframe) =>
  `translate(${(k.x - 0.5) * 100}vw, ${(k.y - 0.5) * 100}vh)` +
  ` rotate(${round((k.rotation * 180) / Math.PI)}deg) scale(${k.scale})`;

function localExport(format: string, data: ExportData): string {
  if (format === 'json') return JSON.stringify(data, null, 2);

  if (format === 'css') {
    const blocks = data.layers.map((layer) => {
      const name = `gesture-${slug(layer.name)}`;
      const stops = layer.keyframes
        .map((k) => {
          const pct = round((k.t / data.duration) * 100);
          const weight =
            layer.kind === 'type'
              ? ` font-variation-settings: "wght" ${k.weight};`
              : '';
          return `  ${pct}% { transform: translate(-50%, -50%) ${transformOf(k)};${weight} }`;
        })
        .join('\n');
      return (
        `/* ${layer.name} (${layer.kind}) — place at left:50%; top:46% */\n` +
        `@keyframes ${name} {\n${stops}\n}\n` +
        `.${name} {\n  position: absolute; left: 50%; top: 46%;\n` +
        `  transform-origin: center;\n` +
        `  animation: ${name} ${data.duration}s linear infinite;\n}`
      );
    });
    return `/* Gesture take — ${data.fps} fps, ${data.duration}s. */\n\n${blocks.join('\n\n')}\n`;
  }

  if (format === 'waapi') {
    const blocks = data.layers.map((layer) => {
      const frames = layer.keyframes
        .map((k) => {
          const parts = [
            `transform: 'translate(-50%, -50%) ${transformOf(k)}'`,
            ...(layer.kind === 'type'
              ? [`fontVariationSettings: '"wght" ${k.weight}'`]
              : []),
            `offset: ${round(k.t / data.duration)}`,
          ];
          return `    { ${parts.join(', ')} },`;
        })
        .join('\n');
      return (
        `// ${layer.name} (${layer.kind}) — point this at your element.\n` +
        `document.querySelector('[data-gesture="${slug(layer.name)}"]')?.animate([\n${frames}\n], {\n` +
        `  duration: ${Math.round(data.duration * 1000)},\n  iterations: Infinity,\n  easing: 'linear',\n});`
      );
    });
    return `// Gesture take — ${data.fps} fps, ${data.duration}s.\n\n${blocks.join('\n\n')}\n`;
  }

  if (format === 'ae') {
    const blocks = data.layers.map((layer) => {
      const lines = layer.keyframes
        .map(
          (k) =>
            `  pos.setValueAtTime(${k.t}, [${round(k.x * 1920)}, ${round(k.y * 1080)}]);\n` +
            `  scl.setValueAtTime(${k.t}, [${round(k.scale * 100)}, ${round(k.scale * 100)}]);\n` +
            `  rot.setValueAtTime(${k.t}, ${round((k.rotation * 180) / Math.PI)});`,
        )
        .join('\n');
      const create =
        layer.kind === 'type'
          ? `comp.layers.addText(${JSON.stringify(layer.text ?? layer.name)})`
          : `comp.layers.addSolid([0.85, 1, 0.29], ${JSON.stringify(layer.name)}, 240, 240, 1)`;
      return (
        `{\n  var layer = ${create};\n  layer.name = ${JSON.stringify(layer.name)};\n` +
        `  var pos = layer.property('Position');\n` +
        `  var scl = layer.property('Scale');\n` +
        `  var rot = layer.property('Rotation');\n${lines}\n}`
      );
    });
    return (
      `// Gesture take — run in After Effects (File > Scripts > Run Script File).\n` +
      `app.beginUndoGroup('Gesture take');\n` +
      `var comp = app.project.items.addComp('Gesture', 1920, 1080, 1, ${data.duration}, ${data.fps});\n` +
      `${blocks.join('\n')}\ncomp.openInViewer();\napp.endUndoGroup();\n`
    );
  }

  // Blender
  const blocks = data.layers.map((layer) => {
    const lines = layer.keyframes
      .map((k) => {
        const frame = Math.round(k.t * data.fps) + 1;
        return (
          `    obj.location = (${round((k.x - 0.5) * 8)}, ${round((0.5 - k.y) * 4.5)}, 0)\n` +
          `    obj.rotation_euler = (0, 0, ${round(-k.rotation)})\n` +
          `    obj.scale = (${k.scale}, ${k.scale}, ${k.scale})\n` +
          `    obj.keyframe_insert('location', frame=${frame})\n` +
          `    obj.keyframe_insert('rotation_euler', frame=${frame})\n` +
          `    obj.keyframe_insert('scale', frame=${frame})`
        );
      })
      .join('\n');
    const create =
      layer.kind === 'type'
        ? `bpy.ops.object.text_add()\n    obj = bpy.context.active_object\n` +
          `    obj.data.body = ${JSON.stringify(layer.text ?? layer.name)}\n` +
          `    obj.data.align_x = 'CENTER'\n    obj.data.align_y = 'CENTER'`
        : `bpy.ops.mesh.primitive_circle_add(radius=0.6, fill_type='NGON')\n` +
          `    obj = bpy.context.active_object`;
    return `def make_${slug(layer.name).replace(/-/g, '_')}():\n    ${create}\n    obj.name = ${JSON.stringify(layer.name)}\n${lines}\n    return obj`;
  });
  const calls = data.layers
    .map((layer) => `make_${slug(layer.name).replace(/-/g, '_')}()`)
    .join('\n');
  return (
    `# Gesture take — run in Blender's Scripting workspace.\nimport bpy\n\n` +
    `scene = bpy.context.scene\nscene.render.fps = ${data.fps}\n` +
    `scene.frame_start = 1\nscene.frame_end = ${Math.round(data.duration * data.fps) + 1}\n\n` +
    `${blocks.join('\n\n')}\n\n${calls}\n`
  );
}

const EXPORT_FILES: Record<string, { file: string; type: string; marker: RegExp }> = {
  json: { file: 'gesture.json', type: 'application/json', marker: /"keyframes"/ },
  css: { file: 'gesture.css', type: 'text/css', marker: /@keyframes/ },
  waapi: { file: 'gesture-waapi.js', type: 'text/javascript', marker: /\.animate\(/ },
  ae: {
    file: 'gesture-after-effects.jsx',
    type: 'text/javascript',
    marker: /setValueAtTime/,
  },
  blender: {
    file: 'gesture-blender.py',
    type: 'text/x-python',
    marker: /keyframe_insert/,
  },
};

function downloadExport(format: string): void {
  const spec = EXPORT_FILES[format];
  if (!spec) return;
  const data = exportData();
  let text: string | null = null;

  // The engine's exporter writes the file; the local writer below is
  // only a safety net if its output doesn't speak the format.
  const EXPORTERS: Record<string, (perf: Performance) => string> = {
    json: exportJSON,
    css: exportCSS,
    waapi: exportWAAPI,
    ae: exportAfterEffects,
    blender: exportBlender,
  };
  try {
    const out = EXPORTERS[format]?.(buildPerformance());
    if (typeof out === 'string' && spec.marker.test(out)) text = out;
  } catch {
    text = null;
  }
  if (!text) text = localExport(format, data);

  const url = URL.createObjectURL(new Blob([text], { type: spec.type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = spec.file;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const frames = data.layers[0]?.keyframes.length ?? 0;
  setStatus(`Exported ${spec.file} · ${frames} frames @ ${fps} fps`);
}

/* ------------------------------------------------------------------ events */

function onPointerMove(event: PointerEvent): void {
  if ((event.target as HTMLElement).closest('.rail')) return;
  const rect = stage.getBoundingClientRect();
  const now = performance.now();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  if (pointer.seen && now > pointer.last) {
    const dt = (now - pointer.last) / 1000;
    pointer.vx = lerp(pointer.vx, (x - pointer.x) / dt, 0.35);
    pointer.vy = lerp(pointer.vy, (y - pointer.y) / dt, 0.35);
  }
  pointer.x = x;
  pointer.y = y;
  pointer.nx = clamp(x / rect.width, 0, 1);
  pointer.ny = clamp(y / rect.height, 0, 1);
  pointer.seen = true;
  pointer.last = now;
  hint.classList.add('gone');
  baton.style.transform = `translate(${x}px, ${y}px)`;
  baton.classList.toggle('on', conducting);
  if (conducting && !playing) selected().target = conductTarget(now);
}

stage.addEventListener('pointermove', onPointerMove);
stage.addEventListener('pointerdown', (event) => {
  if ((event.target as HTMLElement).closest('.rail')) return;
  const node = (event.target as HTMLElement).closest<HTMLElement>('.layer-node');
  if (node?.dataset.layerId) selectLayer(Number(node.dataset.layerId));
  if (playing) setPlaying(false); // grabbing the stage takes over from playback
  onPointerMove(event);
  pointer.press = 1;
  baton.classList.add('press');
  stage.setPointerCapture(event.pointerId);
});
for (const type of ['pointerup', 'pointercancel'] as const) {
  stage.addEventListener(type, () => {
    pointer.press = 0;
    baton.classList.remove('press');
  });
}
stage.addEventListener('pointerleave', () => baton.classList.remove('on'));

conductBtn.addEventListener('click', () => {
  conducting = !conducting;
  conductBtn.setAttribute('aria-pressed', String(conducting));
  stage.classList.toggle('conduct-off', !conducting);
  baton.classList.toggle('on', conducting && pointer.seen);
  setStatus(
    conducting ? 'Conduct on — move over the stage' : 'Conduct off — stage is still',
  );
});
recordBtn.addEventListener('click', toggleRecord);
playBtn.addEventListener('click', togglePlay);
loopBtn.addEventListener('click', toggleLoop);

curveToggle.addEventListener('click', () => {
  const show = curvePanel.hidden;
  curvePanel.hidden = !show;
  curveToggle.setAttribute('aria-pressed', String(show));
  curveToggle.setAttribute('aria-expanded', String(show));
  if (show) curve.draw();
});

scrub.addEventListener('input', () => {
  if (recording) return;
  setPlaying(false);
  playhead = Number(scrub.value);
  if (timelineDirty) rebuildTimeline();
  player?.seek(playhead); // renders the scrubbed frame immediately
  syncScrub();
  curve.draw();
});

fpsSelect.addEventListener('change', () => {
  fps = Number(fpsSelect.value);
  timelineDirty = true;
  setStatus(`${fps} fps — applies to the next take and every export`);
});

keyAddBtn.addEventListener('click', () => {
  const layer = selected();
  const value = layer.keys.length
    ? sampleKeys(layer.keys, playhead)[prop]
    : layer.pose[prop];
  curve.addPoint(playhead, value);
  setStatus(`Keyframe at ${playhead.toFixed(2)}s on ${layer.name}`);
});
keyDeleteBtn.addEventListener('click', () => {
  if (curve.deleteSelected()) setStatus('Keyframe deleted');
  else setStatus('Select a keyframe in the curve first');
});

$('add-type').addEventListener('click', () => {
  if (recording) return setStatus('Stop the take before adding layers');
  if (layers.length >= 8) return setStatus('Eight layers is plenty for one take');
  const layer = addLayer('type', 'TYPE');
  timelineDirty = true;
  selectLayer(layer.id);
  layerText.focus();
  layerText.select();
});
$('add-shape').addEventListener('click', () => {
  if (recording) return setStatus('Stop the take before adding layers');
  if (layers.length >= 8) return setStatus('Eight layers is plenty for one take');
  const layer = addLayer(
    'shape',
    '',
    SHAPES[layers.length % SHAPES.length] as ShapeKind,
  );
  timelineDirty = true;
  selectLayer(layer.id);
});
deleteLayerBtn.addEventListener('click', () => {
  if (recording) return setStatus('Stop the take before deleting layers');
  if (layers.length <= 1) return;
  const layer = selected();
  layer.node.remove();
  layers.splice(layers.indexOf(layer), 1);
  timelineDirty = true;
  selectLayer((layers[0] as Layer).id);
  setStatus(`${layer.name} deleted`);
});
layerText.addEventListener('input', () => {
  const layer = selected();
  if (layer.kind !== 'type') return;
  layer.text = layerText.value.toUpperCase() || ' ';
  layer.name = layer.text.trim() || 'Type';
  timelineDirty = true;
  buildLetters(layer);
  curveLayerName.textContent = layer.name;
  const row = layerList.querySelector('.layer-row.is-selected .name');
  if (row) row.textContent = layer.name;
});
shapeKindBtn.addEventListener('click', () => {
  const layer = selected();
  if (layer.kind !== 'shape') return;
  layer.shape = SHAPES[(SHAPES.indexOf(layer.shape) + 1) % SHAPES.length] as ShapeKind;
  layer.node.dataset.shape = layer.shape;
  shapeKindBtn.textContent = `Shape: ${layer.shape}`;
  setStatus(`${layer.name} is a ${layer.shape} now`);
});

function setExportMenu(open: boolean): void {
  exportMenu.hidden = !open;
  exportBtn.setAttribute('aria-expanded', String(open));
  if (open) exportMenu.querySelector<HTMLButtonElement>('button')?.focus();
}
exportBtn.addEventListener('click', () => setExportMenu(exportMenu.hidden));
exportMenu.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
    '[data-export]',
  );
  if (!button) return;
  setExportMenu(false);
  exportBtn.focus();
  downloadExport(button.dataset.export as string);
});
document.addEventListener('pointerdown', (event) => {
  if (!exportMenu.hidden && !(event.target as HTMLElement).closest('.export-wrap')) {
    setExportMenu(false);
  }
});

window.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  if (target.matches('input, select, textarea') || event.metaKey || event.ctrlKey)
    return;
  if (event.key === 'Escape') {
    setExportMenu(false);
    exportBtn.focus();
    return;
  }
  const key = event.key.toLowerCase();
  if (key === ' ') {
    if (target.tagName === 'BUTTON') return; // let the focused button have it
    event.preventDefault();
    togglePlay();
  } else if (key === 'r') {
    toggleRecord();
  } else if (key === 'l') {
    toggleLoop();
  } else if ((key === 'arrowleft' || key === 'arrowright') && target.id !== 'curve') {
    event.preventDefault();
    setPlaying(false);
    const step = (event.shiftKey ? 0.5 : 1 / fps) * (key === 'arrowright' ? 1 : -1);
    playhead = clamp(playhead + step, 0, duration());
    if (timelineDirty) rebuildTimeline();
    player?.seek(playhead);
    syncScrub();
    curve.draw();
  }
});

window.addEventListener('resize', () => curve.draw());

/* -------------------------------------------------------------------- init */

const headline = addLayer('type', 'GESTURE');
headline.keys = demoTake();
const disc = addLayer('shape', '', 'disc');
disc.pose = disc.target = { x: 0.3, y: -0.24, scale: 0.55, rotation: 0, weight: 560 };
disc.keys = demoTake().map((k) => ({
  t: k.t,
  x: 0.3 - k.x * 0.7,
  y: -0.24 - k.y * 0.6,
  scale: 0.55 + (k.scale - 1) * 0.5,
  rotation: -k.rotation,
  weight: k.weight,
}));
selectLayer(headline.id);
applyTimeline(0);
headline.pose = { ...headline.target };
disc.pose = { ...disc.target };
syncScrub();
refreshCurve();
rebuildTimeline();
requestAnimationFrame(frame);

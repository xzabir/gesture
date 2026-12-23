# Gesture

[![CI](https://github.com/xzabir/gesture/actions/workflows/ci.yml/badge.svg)](https://github.com/xzabir/gesture/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-black.svg)](LICENSE)

Perform animation. Don't keyframe it.

I keep coming back to the same frustration: I can _feel_ how a headline
should move — swell a little, hesitate, open up, settle — and then I sit
in a timeline nudging numbers until the feeling is gone. Conductors don't
draw curves. They raise a hand and the orchestra gets louder. Gesture is
my attempt to make animation work like that.

You play your design, you move — cursor, finger, or your actual hand in
front of a webcam — and Gesture records the performance as a **take**:
timestamped samples of whatever properties you mapped the movement to,
turned into plain editable keyframes. Keep the third take, the one with
the mistake that turns out to be the good part. Export it to CSS, JSON,
the Web Animations API, After Effects, or Blender, and finish the work
wherever you normally finish work.

## The demo

**[xzabir.github.io/gesture](https://xzabir.github.io/gesture/)**

The demo is a stage of layers waiting to be conducted — type and shapes.
Move your pointer over the stage and the selected layer answers: hand low
and still, it's light and tight and quiet; sweep up and out and the
weight swells while the tracking pulls apart, letters near the baton
answering first. Hit **Record**, perform the phrase, hit stop. Play the
take back, scrub it, bend it in the curve editor, then export from the
menu: JSON, CSS `@keyframes`, a Web Animations snippet, an After Effects
script, or a Blender script.

Record slower than feels natural. Playback can be sped up; hesitation
can't be added back in.

## Install

Honest status: Gesture isn't on npm yet. `npm i gesture` is where this
is headed, but today you clone it:

```sh
git clone https://github.com/xzabir/gesture.git
cd gesture
npm install
npm run dev
```

That runs the demo locally. The engine itself — recorder, timeline,
player, conductor, exporters — is dependency-free TypeScript with no DOM
in it, so it runs in Node just as happily as in a browser. The demo is
the only part that needs a stage. From inside the repo, import the
engine from `./src/index` (adjust the path to where your file sits).

## Quickstart

Conduct a headline's weight and tracking with the pointer, record the
take, export CSS:

```ts
import { PointerInput, Recorder, exportCSS } from './src/index';

const stage = document.querySelector('#stage') as HTMLElement;
const headline = document.querySelector('#headline') as HTMLElement;

// Layers are declared up front so they keep their name and kind.
// Anything you record without declaring joins in first-seen order.
const recorder = new Recorder({
  layers: [{ id: 'headline', name: 'Headline', kind: 'type' }],
});

// PointerInput normalizes positions to 0-1 across the element and
// smooths velocity a little, so conducting doesn't read as nerves.
const pointer = new PointerInput({ clamp: true });
pointer.attach(stage, (s) => {
  const weight = 300 + (1 - s.y) * 600; // hand high = loud
  const tracking = -0.02 + s.x * 0.3; // hand right = open
  headline.style.fontWeight = String(weight);
  headline.style.letterSpacing = `${tracking}em`;

  if (recorder.recording) {
    recorder.record('headline', 'weight', weight);
    recorder.record('headline', 'tracking', tracking);
  }
});

recordButton.onclick = () => recorder.start();
stopButton.onclick = () => {
  recorder.stop();
  const performance = recorder.toPerformance(undefined, 30);
  const css = exportCSS(performance);
  // @keyframes gesture-headline { 0% { font-weight: 300; ... } }
  // .gesture-headline { animation: gesture-headline 2s linear both; }
};
```

That's the whole loop. What a channel _means_ is your call — the
recorder takes any property name and a number: position, scale,
rotation, font weight, camera yaw. Gesture records the movement; the
mapping is where the design happens. See
[`examples/conduct-type.md`](examples/conduct-type.md) for the variable
font version in full, and [`examples/basic.ts`](examples/basic.ts) for a
take you can run in a terminal, no browser involved:

```sh
npx vite-node examples/basic.ts
```

## How a take works

While recording, the `Recorder` collects values as fast as your input
gives them — unevenly spaced, a bit noisy, exactly like a performance.
Each sample is one property of one layer at one instant, time in
seconds. Nothing is resampled or smoothed behind your back; the take is
what your hand did.

When you stop, `toPerformance()` turns the samples into a
**Performance**: layers, each with a track per recorded property, each
track a list of keyframes sorted by time, one pose per instant. Plain
JSON all the way down:

```json
{
  "duration": 2,
  "fps": 30,
  "layers": [
    {
      "id": "headline",
      "name": "Headline",
      "kind": "type",
      "tracks": [
        {
          "id": "headline.weight",
          "property": "weight",
          "keyframes": [
            { "time": 0, "value": 300 },
            { "time": 1, "value": 900, "easing": "ease-out" },
            { "time": 2, "value": 340 }
          ]
        }
      ]
    }
  ]
}
```

A keyframe's `easing` describes the segment that _starts_ at it; no
easing means linear, which is what a recorded performance is, frame by
frame. If a 120Hz hand gave you more keyframes than a person can edit,
`recorder.simplify(tolerance)` thins them first — dropped samples stay
within the tolerance (in value units) of the line replacing them, and
the endpoints always survive.

Wrap a performance in a `Timeline` to interrogate it — `sample(time)`
gives every property at an instant, `valueAt(layer, property, time)`
gives one — or hand it to a `Player` and render each frame yourself.

## API

| Export                                                                   | What it does                                                                                                                                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `new Recorder({ layers?, defaultKind?, now? })`                          | Collects a take. `now` is a clock in seconds, injectable for tests.                                                                                                                                     |
| `recorder.start(at?)` / `recorder.stop(at?)`                             | Begin / end a take. Times are seconds; omit them and the recorder reads the clock.                                                                                                                      |
| `recorder.record(layerId, property, value, time?)`                       | Capture one value. Returns `false` when stopped and the sample was dropped. `recordPoint(layerId, { x, y }, time?)` captures a point as `x` and `y`.                                                    |
| `recorder.simplify(tolerance)`                                           | Thin the take to the keyframes that carry the movement. Tolerance is in value units.                                                                                                                    |
| `recorder.toPerformance(duration?, fps?)`                                | The take as plain data (above). `toTimeline(duration?, fps?)` wraps it ready to play.                                                                                                                   |
| `new Timeline(performance)`                                              | Sample and edit a performance: `sample`, `valueAt`, `addKeyframe`, `removeKeyframe`, `clone`.                                                                                                           |
| `new Player(timelineOrPerformance, onFrame, { loop?, rate?, onEnded? })` | Walks a timeline frame by frame; `play`, `pause`, `seek`. Rendering is your callback.                                                                                                                   |
| `new Conductor(letters?, options?)`                                      | Letters answering a baton, each channel a spring. `update(pointer, dt)` returns a pose per letter. `conductTypography(pointer, letters, options?)` is the stateless one-frame version.                  |
| `new PointerInput({ smoothing?, clamp?, capture? })`                     | Mouse/finger/pen as one normalized stream. `attach(element, callback)` returns a detach function.                                                                                                       |
| `createHandTracking(options?)`                                           | Webcam hand tracking via MediaPipe, loaded lazily as an optional peer — nothing to install until you ask for it. Rejects with `TrackingUnavailableError` if the package, model, or camera can't be had. |
| `Spring`, `ease`, `cubicBezier`, `catmullRom`, `smoothPath`              | The maths of arriving: springs for performed motion, easings for planned motion, splines for paths a hand took.                                                                                         |
| `exportJSON(performance)` / `parseJSON(text)`                            | The canonical `gesture/1` document, and back.                                                                                                                                                           |
| `exportCSS(performance)`                                                 | `@keyframes` plus a class per layer. `weight` becomes `font-weight`, `tracking` letter-spacing, `x`/`y` translate in stage fractions.                                                                   |
| `exportWAAPI(performance)`                                               | A JS snippet that plays the take with `element.animate()` on elements tagged `data-gesture-layer`.                                                                                                      |
| `exportAfterEffects(performance)`                                        | An ExtendScript (`.jsx`) file that builds a comp with a keyframed null per layer.                                                                                                                       |
| `exportBlender(performance)`                                             | A Python script that keyframes an Empty per layer; parent your real objects to them.                                                                                                                    |

The thinking behind samples, takes, and mappings is in
[`docs/concepts.md`](docs/concepts.md); what each exporter keeps and
throws away is in [`docs/exporters.md`](docs/exporters.md).

## Architecture

```
input ──▶ Recorder ──▶ Performance ──▶ Timeline / Player
          (samples,     (layers,       (sample, play)
           simplify)     tracks,
                         keyframes) ──▶ exporters
                                        (JSON, CSS, WAAPI,
                                         AE, Blender)
```

Three layers, deliberately boring:

- **Input** is anything that can produce values over time — today
  that's a pointer and a hand in front of a webcam. Inputs are adapters
  at the edge, never in the core.
- **The core** (`Recorder`, `Timeline`, `Player`, `Conductor`) is pure
  TypeScript, no DOM, no dependencies. If it can't run in Node, it
  doesn't belong here. This is what makes a take testable: feed it
  samples, assert on keyframes.
- **Exporters** turn a performance into something another tool can
  edit. They only read the performance, so adding one never touches
  recording.

The demo is a Vite app that wires a pointer to type and shapes through
the same public API you'd use. No private back doors.

## Roadmap

In rough order of how much I want them:

- [ ] **After Effects / Blender round-trip** — export exists today;
      importing a refined take back home is the part that would make
      Gesture an instrument you keep next to the editor instead of a
      toy you leave.
- [ ] **Phone as camera** — gyro orientation streamed in; perform the
      shot by moving the phone, keep the handheld imperfection.
- [ ] **Multi-track takes** — one hand for position, the other for
      scale; or record the second pass while the first plays back.
- [ ] **Take comparison** — record five, audition them side by side,
      keep the one with life in it. Takes are cheap; choosing is the
      work.
- [ ] **Publish to npm** — so `npm i gesture` stops being a promise.

## Status

Early, and I'd rather say so than dress it up. Pointer and hand
recording, simplifying, playback, conducting type, and all five
exporters work today. The interesting inputs still to come — face,
body, phone — are adapters the core is built to accept without a
rewrite.

## Development

```sh
npm install
npm run dev        # demo
npm test           # engine tests
npm run typecheck
npm run lint
npm run build      # demo + library + declarations, all into dist/
```

If you want to add an input adapter or an exporter, read
[`CONTRIBUTING.md`](CONTRIBUTING.md) first — it's short, and mostly
about keeping the core pure and the takes honest.

## License

MIT. Do what you want with it; if you perform something good, I'd like
to see it.

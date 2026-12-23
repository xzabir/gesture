# Gesture

Perform animation. Don't keyframe it.

Gesture is a small engine for recording movement — mouse, finger, hand,
face, body, a phone waved around like a camera — and turning that
performance into editable keyframes.

You move. It records. You export the keyframes and use them wherever
you actually finish work.

## Why

Timeline keyframing is precise and completely dead. You nudge a value,
scrub, nudge again, add an ease, and somehow the thing still moves like
a spreadsheet. Real movement has hesitation in it. It overshoots. It
arrives late on purpose.

Conductors don't draw curves. Puppeteers don't either. So: what if
animation worked like that? Play your design, move your hand, and the
logo follows — badly at first, then better on the third take, like
anything performed. Keep the take with the mistake that turns out to
be the good part. That's the whole idea.

Things I want this for:

- conducting typography like an orchestra — swell the weight, pull the
  tracking apart, let a headline breathe
- performing a camera move with a phone instead of typing rotation values
- recording a logo's movement by just moving your hand
- getting a first pass of any motion in ten seconds, then editing the
  keyframes properly instead of starting from a blank timeline

## Try it

Demo: https://xzabir.github.io/gesture/

Or run it locally — it's one page, no build step:

```sh
git clone https://github.com/xzabir/gesture.git
cd gesture
python3 -m http.server 8000
# open http://localhost:8000
```

Move your mouse (or finger) over the stage. Hit **Record**, perform
the movement, hit stop. Play it back, smooth it if your hand was
shaky, export the keyframes as JSON.

## How recording works

While recording, Gesture samples the pointer position with a
timestamp, as fast as the browser gives it to us:

```js
{ t: 1234.5, x: 0.42, y: 0.61 }   // t in ms, x/y normalized 0–1
```

Raw samples are noisy and unevenly spaced, which is fine — they're a
performance, not the deliverable. Smoothing is applied as you move
(exponential, adjustable — a little goes a long way; too much and it
feels like moving through soup), and on export the take gets:

1. **Resampled** — interpolated onto a fixed frame rate (30fps by
   default), so every keyframe lands on a frame boundary.
2. **Normalized** — time starts at 0 and is in seconds, positions are
   0–1 relative to the stage, so the same take works at any size.

The core is dependency-free and lives in `src/gesture.js`:

```js
import { smooth, createRecorder, toKeyframes, keyframesToJSON }
  from './src/gesture.js';

const recorder = createRecorder();
recorder.start(performance.now());
recorder.add({ t: performance.now(), x: 0.42, y: 0.61 });
// ... more samples as the pointer moves, smoothed on the way in:
// x = smooth(x, pointerX, 0.35)
const samples = recorder.stop();

const keyframes = toKeyframes(samples, { fps: 30 });
const json = keyframesToJSON(keyframes);
```

## Keyframe format

Plain JSON, nothing clever. `t` in seconds, `x`/`y` normalized:

```json
[
  { "t": 0,     "x": 0.12, "y": 0.80, "scale": 1,    "rotation": 0 },
  { "t": 0.033, "x": 0.18, "y": 0.74, "scale": 1.02, "rotation": 0.01 },
  { "t": 0.067, "x": 0.26, "y": 0.66, "scale": 1.05, "rotation": 0.02 },
  { "t": 1,     "x": 0.88, "y": 0.30, "scale": 1.20, "rotation": 0.10 }
]
```

`t` is seconds from the start of the take, `scale` is around 1,
`rotation` is radians. The last keyframe's `t` is the duration.

Map `x` and `y` to whatever you like — position, scale, rotation,
font weight, camera yaw. Gesture records the movement; what it
*means* is your call. See `examples/conduct-type.md` for one take on
that.

## Status

v0.1, honest version: mouse and touch recording, smoothing, playback,
JSON export. That's it. It works, it's small, and the interesting
inputs aren't in yet.

## Roadmap

- [ ] Hand tracking (webcam) — perform with your actual hand, not a cursor
- [ ] Face / body tracking — head turns, leans, shrugs as animation input
- [ ] Phone as camera — gyro orientation streamed in, perform the shot
- [ ] Multi-track takes — one hand for position, the other for scale
- [ ] Exporters: After Effects (keyframe data / JSX), Blender, CSS
      `@keyframes`, Lottie
- [ ] Take comparison — record five, keep the one with life in it

Order isn't promised. Whatever gets used most gets built first.

## Tests

```sh
node --test
```

## License

MIT. Do what you want with it; if you perform something good, I'd
like to see it.

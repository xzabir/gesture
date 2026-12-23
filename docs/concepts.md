# Concepts

Gesture has four nouns. Everything else is plumbing.

## Sample

A sample is one value of one property of one layer, at one instant:

```ts
{ layerId: 'headline', property: 'weight', value: 640, time: 1.25 }
```

`time` is seconds from the start of the take — never milliseconds,
never frames. `value` is a plain number in whatever unit the property
uses: `x`/`y` normalized 0–1 against the stage, `scale` around 1,
`rotation` in radians, `opacity` 0–1, `weight` a font weight. The
engine interpolates numbers; meaning is the caller's.

Samples arrive unevenly. Browsers report pointer movement when they
feel like it, webcams drop frames, hands shake. That's fine. Samples
are the performance, not the deliverable.

## Take

A take is one recorded performance, start to stop. The `Recorder`
collects samples exactly as they arrive — no resampling, no smoothing
behind your back — and turns them into a performance when you ask.

If the raw stream is denser than a person can edit, thin it on purpose:
`recorder.simplify(tolerance)` drops the samples the movement doesn't
need, keeping every dropped point within the tolerance (in value units)
of the line that replaces it. Endpoints always survive, so the take
still starts and ends where the hand did. A shaky hand at 120Hz becomes
a handful of keyframes; the hesitation stays, because hesitation is
movement too.

Takes are cheap and disposable on purpose. The workflow Gesture wants
is: record five, keep one. The good take is rarely the cleanest one;
it's the one where you nearly lost it halfway and recovered.

## Performance

A performance is a take made editable: layers, each with a track per
recorded property, each track a list of keyframes `{ time, value }`
sorted by time, one pose per instant. `duration` is seconds, `fps`
says how finely the take was captured or should be resampled on export.

```ts
recorder.stop();
const performance = recorder.toPerformance(undefined, 30);
performance.duration; // 2.4 — seconds
performance.layers[0].tracks[0].keyframes; // [{ time, value }, ...]
```

A keyframe may carry an `easing` — `linear`, `ease-in`, `ease-out`,
`ease-in-out`, `spring`, or `bezier` with control points — describing
the segment that _starts_ at that keyframe. No easing means linear,
which is what a recorded performance is, frame by frame.

A performance is plain JSON. You can build one by hand, load one from
JSON someone emailed you (`parseJSON`), trim it, stretch it, reverse
it. Exporters only ever read performances, so anything that produces
one is a first-class citizen.

## Timeline and Player

Wrap a performance in a `Timeline` to interrogate it: `sample(time)`
returns every property of every layer at that instant, keyed by
`${layerId}.${property}`; `valueAt(layerId, property, time)` returns
one. The timeline also edits — `addKeyframe`, `removeKeyframe`,
`addLayer` — and the edits land on the performance object itself, ready
to hand straight to an exporter.

A `Player` walks a timeline frame by frame and calls you back with the
sampled values and the playhead. It owns the clock; rendering is
whatever your callback does. Seeking renders immediately, even while
paused, so a scrubbed stage is never a frame behind the hand scrubbing
it.

## Mapping

Gesture records movement. What the movement _means_ is the mapping, and
the mapping is yours. You decide it where you call `record`:

| Channel         | Could drive                                          |
| --------------- | ---------------------------------------------------- |
| `x`             | horizontal position, letter-spacing, camera yaw, pan |
| `y`             | vertical position, font weight, volume, focus        |
| `scale`         | size, zoom, brush radius, how close the camera feels |
| `rotation`      | tilt, roll, a logo leaning into the turn             |
| speed (derived) | how hard a change lands, motion blur, a swell        |

This separation is the whole design. A conductor's hand doesn't know
what a violin is; the score decides which section answers which gesture.
Record once, map the same take onto type weight in one project and a
camera move in another, and it will feel like the same phrase both
times — because it is.

Two habits that make mappings feel performed instead of mechanical:

- **Map to ranges, not absolutes.** Hand at the bottom of the stage
  shouldn't mean weight 100 if your typeface gets ugly below 300. Decide
  the quietest and loudest the design can be, and let the take move
  inside that.
- **Let stillness be a value.** The most expressive moment in a take is
  often where the hand stops. If your mapping only reacts to movement,
  you've thrown away the rests — and music is mostly rests.

## What Gesture is not

Not a timeline editor — it produces keyframes for the editor you already
use. Not motion capture in the film sense — no markers, no calibration,
no accuracy claims. And not an easing library: if you want a perfect
cubic-bezier, those exist and they're great. Gesture is for the motion
you can do with your hand faster than you can describe it.

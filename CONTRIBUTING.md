# Contributing

Gesture is small on purpose. Contributions that keep it small are the
ones most likely to land.

## Getting set up

```sh
git clone https://github.com/xzabir/gesture.git
cd gesture
npm install
npm run dev        # the demo — conduct the headline, that's the test rig
npm test
npm run typecheck
npm run build
```

Node 22. No other tooling to install; if a change needs a new dependency
in the core, that's a conversation to have in an issue first.

## The one architectural rule

**The core has no DOM and no dependencies.** `Recorder`, `Timeline`,
`Player`, `Conductor`, and the exporters are pure TypeScript that runs
in Node. Inputs (pointer, webcam, phone gyro) are adapters at the edge
that feed values to `recorder.record(layerId, property, value)`; the
demo is a consumer of the public API, not a privileged one.

If your change makes the core know what a browser is, it will be asked
to move. Everything else is negotiable.

## Where things plug in

- **A new input** (face, MIDI, a game controller): an adapter that
  calls `recorder.record(...)`. It should not need to touch `Recorder`
  at all. If it does, say why in the PR — that usually means the
  performance shape is missing a channel worth discussing.
- **A new exporter** (Lottie, your plotter): a function from
  performance to a string. Two asks, from
  `docs/exporters.md`: keep the take's timing (the hesitation is the
  performance — no silent keyframe reduction), and say plainly what
  your format drops.
- **A mapping example**: `examples/` is for showing what a take can
  _mean_ — type, camera, sound. A good example explains the ranges it
  chose and why, not just the code.

## Tests

Core changes come with tests. A take is deterministic data — feed
samples in, assert on keyframes out — so there's rarely an excuse.
Exporter changes should include a small fixture take and assert on the
exact output string; if the output changes, the diff should make a
human nod, not shrug.

Run `npm test` and `npm run typecheck` before pushing; CI runs both
plus the build on Node 22.

## Pull requests

- One idea per PR. A hand-tracking adapter _and_ a demo redesign is two
  PRs wearing a trench coat.
- Describe the take it enables. "Adds pinch-to-scale" is fine; "now you
  can swell a headline by opening your hand" is better, because that's
  the thing being judged.
- If you changed how a take feels — conductor tuning, spring
  stiffness, anything a hand would notice — say so up front. Feel is a
  feature here, and regressions in feel don't show up in tests.

## Issues

Bug reports with a take attached are gold: export the JSON, paste it in,
say what you expected the keyframes to do. Feature ideas are welcome,
especially inputs — if you can perform with it, I want to hear about it.

# Changelog

Notable changes, newest first. Versions follow semver once this is on
npm; until then, dates are the honest version numbers.

## Unreleased

The rebuild. Gesture started as one dependency-free JavaScript file and
a demo page, which was the right size for proving the idea and the
wrong size for everything I want next — hand tracking, real exporters,
other people's inputs. So:

- Core rewritten in TypeScript: `Recorder` collects samples,
  `Timeline` and `Player` sample and play the take back, `Conductor`
  phrases letters after a baton, exporters read the performance and
  nothing else.
- Inputs: `PointerInput` for mouse/finger/pen, and a hand-tracking
  adapter (`createHandTracking`) that loads MediaPipe lazily as an
  optional peer.
- Exporters: JSON (`gesture/1`, with `parseJSON` back), CSS
  `@keyframes`, Web Animations, After Effects ExtendScript, and
  Blender Python.
- Demo rebuilt with Vite — layers, curve editor, export menu — wired
  through the public API instead of reaching into internals.
- CI on every push, demo deployed to GitHub Pages from `main`.
- Docs: concepts, exporters, and the conducting-type example rewritten
  against the new API.

Still not on npm. Clone it, `npm run dev`, conduct something.

## 0.1.0 — 2026-12-23

First version. Mouse and touch recording over a stage, exponential
smoothing, playback, keyframes resampled to 30fps and exported as JSON.
One page, no build step, `python3 -m http.server` and you're conducting.

It proved the thing I needed proved: a performed phrase, hesitation and
all, survives being turned into keyframes — and still feels performed
on playback. Everything since is about better inputs and better exits.

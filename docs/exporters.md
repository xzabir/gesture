# Exporters

An exporter turns a performance into something another tool can edit.
It only reads the performance — layers, tracks, keyframes, time in
seconds — so every exporter below is a translation, never a
re-recording. What differs is what each format can hold, and what it
quietly throws away. All five ship today:

```ts
import {
  exportAfterEffects,
  exportBlender,
  exportCSS,
  exportJSON,
  exportWAAPI,
  parseJSON,
} from './src/index';
```

Each takes the performance and returns a string. Save it with
`downloadText(filename, text)` in a browser, or write it to disk
yourself in Node.

## JSON — the canonical format

`exportJSON(performance)` writes the performance itself, pretty-printed,
with a schema tag: `"schema": "gesture/1"`. `parseJSON(text)` reads it
back. This is the format to archive, email, diff, and build on:

```json
{
  "schema": "gesture/1",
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
            { "time": 1, "value": 900, "easing": "ease-out" }
          ]
        }
      ]
    }
  ]
}
```

Nothing is lost in JSON, which is why every other exporter is really
"JSON, translated". If you're building a tool that consumes takes,
consume this.

## CSS `@keyframes`

`exportCSS(performance)` writes one `@keyframes` rule and one class per
layer — add the class to the element that should move:

```css
@keyframes gesture-headline {
  0% {
    transform: translateX(20cqw) translateY(85cqh) scale(1);
  }
  50% {
    transform: translateX(80cqw) translateY(20cqh) scale(1.08);
  }
  100% {
    transform: translateX(20cqw) translateY(85cqh) scale(1);
  }
}
.gesture-headline {
  animation: gesture-headline 2s linear both;
}
```

The mapping: `x`/`y` become translate in `cqw`/`cqh` — fractions of the
stage, so give the stage `container-type: size` (without a container
they fall back to the viewport, right for a full-screen stage).
`rotation` is radians, `scale` around 1, `opacity` 0–1, `weight`
becomes `font-weight`, `tracking` letter-spacing in em. Anything else
becomes a CSS custom property, so the data survives even if CSS has no
built-in name for it. Percentages are `time / duration`, so the take's
own timing survives at any `animation-duration` you choose. Record
slow, play fast.

## Web Animations

`exportWAAPI(performance)` writes a JS snippet that plays the take with
`element.animate()`. Tag each element with the layer it should follow —
`<div data-gesture-layer="Headline">` — paste the snippet into a page,
and it runs. The `gestureAnimations` array it leaves behind collects
the `Animation` objects, so callers can pause, scrub, or cancel them.
Property mapping matches the CSS exporter.

## After Effects

`exportAfterEffects(performance)` writes an ExtendScript (`.jsx`) file.
Run it in AE via File > Scripts > Run Script File… and it builds a
1920×1080 comp with one null layer per gesture layer, keyframed on the
transform: `x`/`y` to Position (scaled into the comp), `scale` to
Scale in percent, `rotation` to Rotation in degrees, `opacity` to
Opacity. Properties with no transform equivalent are listed in a
comment at the top of the script instead of being dropped silently.
Easing becomes temporal ease — a first pass to edit, not a replica.
Importing a refined take back from AE is still on the roadmap.

## Blender

`exportBlender(performance)` writes a Python script for Blender's
Scripting workspace (or `blender --background --python take.py`). It
creates one Empty per layer — reusing an existing object with the same
name, so re-running updates the take instead of piling up copies — and
keyframes it: `x`/`y`/`z` to location, `rotation` to Z rotation,
`scale` to scale, `opacity` and anything else as keyframed custom
properties under their own names, so the data is in the file even if
Blender has no built-in slot. Parent or constrain your real objects to
the empties — performed camera moves included, handheld wobble and all.
Times land on frames at the performance's `fps`.

## Writing your own

An exporter is a function from performance to string. That's the whole
contract. If you write one — Lottie, a game engine, a plotter, a
lighting desk — the two things I'd ask:

1. **Keep the timing.** The hesitation is the performance. An exporter
   that "optimizes" keyframes down to a few eased segments has deleted
   the reason the take exists. If you must reduce, make it an option,
   off by default.
2. **Say what you dropped.** If your format has no rotation, say so in
   the output or the docs. Silent loss is how a take comes back wrong
   and nobody knows which step ate it.

Open a PR or just publish it — exporters don't need permission from the
core, and that's by design.

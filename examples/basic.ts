// A take with no browser involved: a synthetic hand conducts a phrase,
// the recorder turns it into keyframes, and we print the CSS.
//
// Run it with:  npx vite-node examples/basic.ts
// (vite-node comes with the dev dependencies; nothing to install.)

import { Recorder, Timeline, exportCSS } from '../src/index';

// One layer, declared up front so it keeps its name and kind. Layers
// you only ever record join in first-seen order instead.
const recorder = new Recorder({
  layers: [{ id: 'headline', name: 'Headline', kind: 'type' }],
});

// Two seconds of conducting, a sample every frame like a pointer
// would report. Times are seconds from the start of the take; x/y
// are normalized 0-1 against the stage, scale hovers around 1. The
// hand starts low and quiet, sweeps up and out into the swell, then
// settles back where it began.
recorder.start(0);

for (let frame = 0; frame <= 120; frame += 1) {
  const t = frame / 60;
  const swell = Math.sin((t / 2) * Math.PI); // rise, hold, settle

  recorder.record('headline', 'x', 0.2 + 0.6 * swell, t);
  recorder.record('headline', 'y', 0.85 - 0.65 * swell, t);
  recorder.record('headline', 'scale', 1 + 0.08 * swell, t);
}

recorder.stop(2);

// Thin the frame stream down to the keyframes that carry the phrase.
// The tolerance is in value units — dropped samples stay within it
// of the line replacing them, and the endpoints always survive, so
// the take still starts and ends where the hand did.
recorder.simplify(0.002);

const performance = recorder.toPerformance(2, 30);
const timeline = new Timeline(performance);
const x = timeline.track('headline', 'x');

console.log(
  `take: ${timeline.duration.toFixed(2)}s, ` +
    `${x?.keyframes.length ?? 0} x keyframes after simplifying 121 samples`,
);
console.log('x at 1s:', timeline.valueAt('headline', 'x', 1));
console.log();
console.log(exportCSS(performance));

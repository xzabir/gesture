# Conducting type

The example I built Gesture for: a headline treated like an orchestra,
your hand the baton. Not position — _phrasing_. Weight and tracking,
swelling and settling.

## The mapping

| Channel           | Drives         | Range                           |
| ----------------- | -------------- | ------------------------------- |
| `y` (hand height) | font weight    | hand low → 300, hand high → 900 |
| `x` (hand spread) | letter-spacing | left → −0.02em, right → 0.28em  |

Ranges, not absolutes. Below 300 this typeface gets apologetic and
above 900 it shouts; the take moves inside what the design can bear.
Your typeface will have its own quiet and loud — find those first.

## Recording the take

```ts
import { Player, PointerInput, Recorder } from '../src/index';

const stage = document.querySelector('#stage') as HTMLElement;
const headline = document.querySelector('#headline') as HTMLElement;

const recorder = new Recorder({
  layers: [{ id: 'headline', name: 'Headline', kind: 'type' }],
});

function conduct(x: number, y: number) {
  const weight = 300 + (1 - y) * 600;
  const tracking = -0.02 + x * 0.3;
  headline.style.fontVariationSettings = `"wght" ${weight}`;
  headline.style.letterSpacing = `${tracking}em`;
  return { weight, tracking };
}

// PointerInput hands you x/y normalized 0-1 across the stage, with
// velocity smoothed a little. The mapping is decided here, where the
// design lives — the recorder just takes numbers.
const pointer = new PointerInput({ clamp: true });
pointer.attach(stage, (s) => {
  const { weight, tracking } = conduct(s.x, s.y); // hear it as you play it
  if (recorder.recording) {
    recorder.record('headline', 'weight', weight);
    recorder.record('headline', 'tracking', tracking);
  }
});

recorder.start();
// ... perform the phrase ...
recorder.stop();
const performance = recorder.toPerformance(undefined, 30);
```

Live feedback is not a nicety here, it's the instrument. Conducting
silently and checking afterwards is like playing piano with the sound
off — technically possible, nobody's idea of music.

Want the letters to answer individually, near ones first and loudest,
each channel springing after the baton? That's the `Conductor` — the
demo uses it. `conductTypography(pointer, letters)` is the stateless
one-frame version if you want the pose without the springs.

## Playing it back

Hand the performance to a `Player` and apply each frame's values
through the same mapping, backwards:

```ts
const player = new Player(
  performance,
  (values) => {
    const weight = values.get('headline.weight') ?? 300;
    const tracking = values.get('headline.tracking') ?? 0;
    headline.style.fontVariationSettings = `"wght" ${weight}`;
    headline.style.letterSpacing = `${tracking}em`;
  },
  { loop: true },
);

player.play();
```

Or skip playback entirely and ship the export: `exportCSS(performance)`
turns `weight` into `font-weight` and `tracking` into letter-spacing
keyframes you can paste into a stylesheet. The take doesn't care.

## Notes from doing this badly a few times

- **Record slower than feels natural.** Playback can be sped up;
  hesitation can't be added back. A four-second phrase played at
  two seconds still breathes. A two-second scramble never will.
- **Thin, don't smooth.** If the take is denser than you can edit,
  `recorder.simplify(tolerance)` drops samples the movement doesn't
  need — tolerance in value units, so mind which channel you're
  thinking in. Smoothing a take after the fact mostly deletes the
  intention along with the nerves.
- **Use the rests.** The moment before the swell, hand held low and
  still, is what makes the swell land. If your take is all movement,
  it's all climax, which is the same as none.
- **Do five takes.** The one where you nearly lost it halfway is
  usually the one with life in it. Delete the tidy ones without
  sentimentality.
- **End lower than you started** if the headline has to sit still
  afterwards and be read. Landing is part of the phrase.

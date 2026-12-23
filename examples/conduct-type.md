# Conducting type

One way to use a Gesture take: treat your hand like a conductor's
baton and the headline like the orchestra.

Record a take, export the keyframes, then map them onto type
properties instead of position:

| Keyframe | Maps to                              |
| -------- | ------------------------------------ |
| `x`      | letter-spacing / tracking            |
| `y`      | font weight (or scale, or baseline)  |
| speed    | how hard the change lands            |

Rough sketch, playing a take back against a variable font:

```js
const take = JSON.parse(exportedJson);

function apply(kf) {
  headline.style.letterSpacing = `${(kf.x - 0.5) * 0.3}em`;
  headline.style.fontVariationSettings = `"wght" ${300 + (1 - kf.y) * 600}`;
}
```

Hand low and still: light, tight, quiet. Sweep up and out: the type
swells and opens up. Drop your hand and it settles. You are not
choosing easing curves, you are phrasing — which is the point.

Tips from doing this badly a few times:

- Record slower than feels natural. Playback can be sped up;
  hesitation can't be added back.
- Smooth lightly (alpha around 0.3–0.4). Conducting is mostly
  intention; jitter reads as nerves.
- Do five takes. The one where you nearly lost it halfway is
  usually the one with life in it.

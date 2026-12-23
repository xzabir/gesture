import { describe, expect, it } from 'vitest';

import { exportCSS } from '../src/exporters/css';
import { exportJSON, parseJSON } from '../src/exporters/json';
import { exportAfterEffects } from '../src/exporters/after-effects';
import { exportBlender } from '../src/exporters/blender';
import type { Performance } from '../src/core/types';

// One layer, two seconds, three poses, in core units: x/y
// normalized 0..1, rotation in radians, scale around 1, opacity 0..1.
function take(): Performance {
  const track = (property: string, values: [number, number, number]) => ({
    id: `title.${property}`,
    property,
    keyframes: values.map((value, i) => ({
      time: i,
      value,
      ...(i === 0 && property === 'x' ? { easing: 'ease-out' as const } : {}),
    })),
  });
  return {
    name: 'title intro',
    duration: 2,
    fps: 30,
    layers: [
      {
        id: 'title',
        name: 'Title',
        kind: 'type',
        tracks: [
          track('x', [0.1, 0.5, 0.9]),
          track('y', [0.8, 0.4, 0]),
          track('scale', [1, 1.5, 2]),
          track('rotation', [0, Math.PI / 6, Math.PI / 3]),
          track('opacity', [0, 0.5, 1]),
          track('weight', [300, 600, 900]),
        ],
      },
    ],
  };
}

const EMPTY: Performance = { duration: 0, fps: 30, layers: [] };

function cssFrames(css: string): Map<number, string> {
  const frames = new Map<number, string>();
  for (const match of css.matchAll(/(\d+(?:\.\d+)?)% \{([^}]*)\}/g)) {
    frames.set(Number(match[1]), match[2] ?? '');
  }
  return frames;
}

describe('exportCSS', () => {
  it('emits a named @keyframes rule and a class that runs it', () => {
    const css = exportCSS(take());
    expect(css).toContain('@keyframes gesture-title');
    expect(css).toContain('.gesture-title { animation: gesture-title 2s');
  });

  it('places keyframes at their percentage of the duration', () => {
    const frames = cssFrames(exportCSS(take()));
    expect([...frames.keys()]).toEqual([0, 50, 100]);
  });

  it('writes the performed values into each frame', () => {
    const frames = cssFrames(exportCSS(take()));
    expect(frames.get(0)).toContain('translateX(10cqw)');
    expect(frames.get(0)).toContain('translateY(80cqh)');
    expect(frames.get(0)).toContain('rotate(0rad)');
    expect(frames.get(0)).toContain('scale(1)');
    expect(frames.get(0)).toContain('opacity: 0;');

    expect(frames.get(50)).toContain('translateX(50cqw)');
    expect(frames.get(50)).toContain('translateY(40cqh)');
    expect(frames.get(50)).toContain('rotate(0.523599rad)');
    expect(frames.get(50)).toContain('scale(1.5)');
    expect(frames.get(50)).toContain('opacity: 0.5;');
    expect(frames.get(50)).toContain('font-weight: 600;');

    expect(frames.get(100)).toContain('translateX(90cqw)');
    expect(frames.get(100)).toContain('translateY(0cqh)');
    expect(frames.get(100)).toContain('rotate(1.047198rad)');
    expect(frames.get(100)).toContain('scale(2)');
    expect(frames.get(100)).toContain('opacity: 1;');
  });

  it('carries the segment easing as a timing function', () => {
    const frames = cssFrames(exportCSS(take()));
    expect(frames.get(0)).toContain('animation-timing-function: ease-out;');
  });

  it('percentages follow the duration, not the last keyframe', () => {
    const perf = take();
    perf.duration = 4; // same poses, twice the stage time
    const frames = cssFrames(exportCSS(perf));
    expect([...frames.keys()]).toEqual([0, 25, 50, 100]);
    expect(frames.get(25)).toContain('translateX(50cqw)');
    // The final pose holds to the end of the longer take.
    expect(frames.get(100)).toContain('translateX(90cqw)');
  });

  it('exports nothing but a note for an empty take', () => {
    const css = exportCSS(EMPTY);
    expect(css).not.toContain('@keyframes');
  });
});

describe('exportJSON / parseJSON', () => {
  it('writes a versioned document with the performed keyframes', () => {
    const doc = JSON.parse(exportJSON(take()));
    expect(doc.schema).toBe('gesture/1');
    expect(doc.duration).toBe(2);
    expect(doc.fps).toBe(30);
    expect(doc.layers).toHaveLength(1);
    const x = doc.layers[0].tracks.find(
      (t: { property: string }) => t.property === 'x',
    );
    // Linear is the default, so only the authored easing is written.
    expect(x.keyframes).toEqual([
      { time: 0, value: 0.1, easing: 'ease-out' },
      { time: 1, value: 0.5 },
      { time: 2, value: 0.9 },
    ]);
  });

  it('round-trips a take without losing layers, tracks, or values', () => {
    const original = take();
    const restored = parseJSON(exportJSON(original));
    expect(restored.duration).toBe(original.duration);
    expect(restored.fps).toBe(original.fps);
    expect(restored.layers).toHaveLength(1);
    const layer = restored.layers[0];
    expect(layer?.id).toBe('title');
    expect(layer?.name).toBe('Title');
    for (const track of original.layers[0]?.tracks ?? []) {
      const back = layer?.tracks.find((t) => t.property === track.property);
      expect(back, track.property).toBeDefined();
      expect(back?.keyframes).toHaveLength(track.keyframes.length);
      back?.keyframes.forEach((keyframe, i) => {
        expect(keyframe.time).toBeCloseTo(track.keyframes[i]?.time ?? NaN, 6);
        // Values are written to six decimals, so pi/6 comes back rounded.
        expect(keyframe.value).toBeCloseTo(track.keyframes[i]?.value ?? NaN, 5);
      });
    }
    // The one authored easing survives the trip.
    const x = layer?.tracks.find((t) => t.property === 'x');
    expect(x?.keyframes[0]?.easing).toBe('ease-out');
  });

  it('re-exporting a parsed take is byte-for-byte stable', () => {
    const once = exportJSON(take());
    expect(exportJSON(parseJSON(once))).toBe(once);
  });

  it('sorts keyframes that were recorded out of order', () => {
    const perf = take();
    perf.layers[0]?.tracks[0]?.keyframes.reverse();
    const doc = JSON.parse(exportJSON(perf));
    const frames = doc.layers[0].tracks[0].keyframes as { time: number }[];
    const times = frames.map((k) => k.time);
    expect(times).toEqual([0, 1, 2]);
  });

  it('rejects files that are not gesture documents', () => {
    expect(() => parseJSON('not json')).toThrow();
    expect(() => parseJSON('{"schema":"other/9","layers":[]}')).toThrow();
    expect(() =>
      parseJSON(
        '{"schema":"gesture/1","duration":1,"fps":30,"layers":[' +
          '{"id":"a","name":"A","kind":"shape","tracks":[' +
          '{"id":"a.x","property":"x","keyframes":[{"time":-1,"value":0}]}]}]}',
      ),
    ).toThrow();
  });
});

describe('exportAfterEffects', () => {
  it('builds a comp at the take’s duration and frame rate', () => {
    const jsx = exportAfterEffects(take());
    expect(jsx).toContain('addComp("title intro", 1920, 1080, 1, 2, 30)');
    expect(jsx).toContain('layer.name = "Title"');
  });

  it('keys position scaled into the comp at the performed times', () => {
    const jsx = exportAfterEffects(take());
    expect(jsx).toContain('position.setValueAtTime(0, [192, 864]);');
    expect(jsx).toContain('position.setValueAtTime(1, [960, 432]);');
    expect(jsx).toContain('position.setValueAtTime(2, [1728, 0]);');
  });

  it('converts scale and opacity to AE percent', () => {
    const jsx = exportAfterEffects(take());
    expect(jsx).toContain('scale.setValueAtTime(0, [100, 100]);');
    expect(jsx).toContain('scale.setValueAtTime(1, [150, 150]);');
    expect(jsx).toContain('scale.setValueAtTime(2, [200, 200]);');
    expect(jsx).toContain('opacity.setValueAtTime(1, 50);');
    expect(jsx).toContain('opacity.setValueAtTime(2, 100);');
  });

  it('converts rotation to degrees and eases the ease-out segment', () => {
    const jsx = exportAfterEffects(take());
    expect(jsx).toContain('rotation.setValueAtTime(1, 30);');
    expect(jsx).toContain('rotation.setValueAtTime(2, 60);');
    expect(jsx).toContain('KeyframeInterpolationType.BEZIER');
  });

  it('names tracks with no AE equivalent instead of dropping them silently', () => {
    const jsx = exportAfterEffects(take());
    expect(jsx).toContain('Title: weight');
  });

  it('still produces a valid script shell for an empty take', () => {
    const jsx = exportAfterEffects(EMPTY);
    expect(jsx).toContain('addComp');
    expect(jsx).not.toContain('setValueAtTime');
  });
});

describe('exportBlender', () => {
  it('writes a bpy script at the take’s frame rate and length', () => {
    const py = exportBlender(take());
    expect(py).toContain('import bpy');
    expect(py).toContain('scene.render.fps = 30');
    // 2s at 30fps, frames counted from 1: the take ends on frame 61.
    expect(py).toContain('scene.frame_end = 61');
    expect(py).toContain('gesture_empty("Title")');
  });

  it('keys location at frame 1 + time * fps', () => {
    const py = exportBlender(take());
    expect(py).toContain('obj.location[0] = 0.1');
    expect(py).toContain('obj.location[0] = 0.5');
    expect(py).toContain('obj.location[0] = 0.9');
    expect(py).toContain('obj.location[1] = 0.4');
    expect(py).toContain('obj.keyframe_insert(data_path="location", index=0, frame=1)');
    expect(py).toContain(
      'obj.keyframe_insert(data_path="location", index=0, frame=31)',
    );
    expect(py).toContain(
      'obj.keyframe_insert(data_path="location", index=0, frame=61)',
    );
  });

  it('keys rotation in radians on the Z euler', () => {
    const py = exportBlender(take());
    expect(py).toContain('obj.rotation_euler[2] = 0.523599'); // 30°
    expect(py).toContain('obj.rotation_euler[2] = 1.047198'); // 60°
  });

  it('keys scale on every axis and opacity as a custom property', () => {
    const py = exportBlender(take());
    expect(py).toContain('obj.scale[0] = 1.5');
    expect(py).toContain('obj.scale[1] = 1.5');
    expect(py).toContain('obj.scale[2] = 2');
    expect(py).toContain('obj["opacity"] = 0.5');
    expect(py).toContain('obj["weight"] = 600');
  });

  it('maps ease-out to a bezier f-curve easing', () => {
    const py = exportBlender(take());
    expect(py).toContain('("BEZIER", "EASE_OUT")');
    expect(py).toContain('("LINEAR", "AUTO")');
  });

  it('exports no keyframes for an empty take', () => {
    const py = exportBlender(EMPTY);
    expect(py).toContain('import bpy');
    expect(py).not.toContain('keyframe_insert(data_path="location"');
  });
});

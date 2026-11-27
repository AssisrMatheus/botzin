// spec: docs/specs/game/scenes/match.md#the-hud
import { expect, test } from 'bun:test';

import { nameBatchGeometry } from './nameplate.ts';

test('one quad per shaped name and shadow maps each sheet pixel to one display pixel', () => {
  const row = { bottom: 10, left: -26, right: 27, slot: 1, top: -14, y: 12 };
  const scale = 1.75;
  const geometry = nameBatchGeometry([row], 64, 64, scale, -4, [
    undefined,
    { team: 1 }
  ]);
  const offset = geometry.getAttribute('offset');
  const uv = geometry.getAttribute('uv');

  expect(geometry.getIndex()?.count).toBe(12);
  expect(Array.from(geometry.getAttribute('shade').array)).toEqual([
    0, 0, 0, 0, 1, 1, 1, 1
  ]);
  expect(offset.getX(0) - offset.getX(4)).toBeCloseTo(1);
  expect(offset.getY(0) - offset.getY(4)).toBeCloseTo(1);
  expect((offset.getX(6) - offset.getX(4)) * scale).toBeCloseTo(
    (uv.getX(6) - uv.getX(4)) * 64
  );
  expect((offset.getY(5) - offset.getY(4)) * scale).toBeCloseTo(
    (uv.getY(4) - uv.getY(5)) * 64
  );
  expect(offset.getY(1)).toBeCloseTo(0); // The padded shadow ends at the bar's top edge.
  geometry.dispose();
});

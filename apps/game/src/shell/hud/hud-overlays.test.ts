// T-176: the lag icon, crosshair and broadcast line rules (`script:base/client/ui/playGui.gui`, `default.bind.cs`,
// `serverConnection.cs`, stock `guiCrossHairHud.cc` and `gameConnection.cc`).
import { expect, test } from 'bun:test';

import {
  BROADCAST,
  broadcastText,
  CROSSHAIR,
  crosshairBar,
  crosshairBitmap,
  crosshairShown,
  LAG_ICON_RECT,
  lagIconVisible,
  nextTrajectoryMode
} from './hud-overlays.ts';

test('lag icon: 572,3 32x32; shows past 400 ms without a packet, never on a local connection', () => {
  expect(LAG_ICON_RECT).toEqual({ height: 32, left: 572, top: 3, width: 32 });
  expect(lagIconVisible(false, 401)).toBe(true);
  expect(lagIconVisible(false, 400)).toBe(false);
  expect(lagIconVisible(true, 5000)).toBe(false);
  expect(lagIconVisible(false, null)).toBe(false);
});

test('crosshair: centred 32x32 at 384,284; the T key cycles 0 > 1 > 2 > 0 and mode 2 hides it', () => {
  expect(CROSSHAIR.rect).toEqual({
    height: 32,
    left: 384,
    top: 284,
    width: 32
  });
  expect(nextTrajectoryMode(0)).toBe(1);
  expect(nextTrajectoryMode(1)).toBe(2);
  expect(nextTrajectoryMode(2)).toBe(0);

  const held = { botControlled: true, firstPerson: true };

  expect(crosshairShown({ ...held, mode: 0 })).toBe(true);
  expect(crosshairShown({ ...held, mode: 1 })).toBe(true);
  expect(crosshairShown({ ...held, mode: 2 })).toBe(false);
  // Third person (the start, the original's frames) and a camera control object draw none.
  expect(crosshairShown({ ...held, firstPerson: false, mode: 0 })).toBe(false);
  expect(crosshairShown({ ...held, botControlled: false, mode: 0 })).toBe(
    false
  );
});

test('crosshair bitmap follows the mounted weapon, lowercased, with the authored default before one', () => {
  expect(crosshairBitmap('SingleCannon')).toBe('weapons/singlecannon_ch.png');
  expect(crosshairBitmap(null)).toBe('weapons/grenadelauncher_ch.png');
});

test('crosshair bar: 50 x 4 frame 32 px under the centre; fill (width - 1) * share, 1 becomes 2', () => {
  const full = crosshairBar(1);

  expect(full.frame).toEqual({ height: 4, left: 375, top: 332, width: 50 });
  expect(full.fill).toEqual({ height: 3, left: 376, top: 333, width: 49 });
  expect(crosshairBar(0.5).fill?.width).toBe(24);
  expect(crosshairBar(0.0205).fill?.width).toBe(2);
  expect(crosshairBar(0).fill).toBeNull();
  expect(crosshairBar(2).fill?.width).toBe(49);
});

test('broadcast line: the scroll box at 326,4 351x30, messages one per line', () => {
  expect(BROADCAST.scroll).toEqual({
    height: 30,
    left: 326,
    top: 4,
    width: 351
  });
  expect(broadcastText(['a', 'b'])).toBe('a\nb');
  expect(broadcastText([])).toBe('');
});

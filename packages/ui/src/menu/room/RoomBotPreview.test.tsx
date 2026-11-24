// spec: docs/specs/ui/testing.md#server-rendering
import { checkAccessibility } from '@botzin/ui-testing/axe';
import { checkServerRendering } from '@botzin/ui-testing/server';
import { expect, test } from 'bun:test';

import { renderGame } from '../../test-support.tsx';
import { roomBotArt } from './room-fixtures.ts';
import { RoomBotPreview } from './RoomBotPreview.tsx';
test('RoomBotPreview renders its original room state', async () => {
  let canvasEl: HTMLCanvasElement | undefined;
  const view = renderGame(() => (
    <RoomBotPreview
      alt="G1 BABYBOY"
      canvasRef={(el) => {
        canvasEl = el;
      }}
      ready={false}
      src={roomBotArt}
    />
  ));
  const canvas = view.container.querySelector<HTMLCanvasElement>(
    '.classic-room-bot-canvas'
  );
  expect(canvas).toBe(canvasEl ?? null);
  expect(canvas?.style.visibility).toBe('hidden');
  expect(canvas?.className).toContain('pointer-events-auto');
  expect(canvas?.className).toContain('cursor-grab');
  const img = view.container.querySelector<HTMLImageElement>(
    'img.classic-room-bot-image'
  );
  expect(img?.getAttribute('alt')).toBe('G1 BABYBOY');

  await checkAccessibility(view.container);
  expect(
    await checkServerRendering(
      new URL('RoomBotPreview.cases.tsx', import.meta.url)
    )
  ).toEqual(['initial']);
});

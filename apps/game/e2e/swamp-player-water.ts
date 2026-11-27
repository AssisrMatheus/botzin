import type { Browser } from './browser.ts';

import { waitFor } from './audio.ts';

/** One drawn frame of the controlled player on Swamp. */
type WaterFrame = {
  readonly entry: boolean;
  readonly fan: boolean;
  readonly wake: boolean;
  readonly y: number;
  readonly z: number;
};

/** Swamp's OceanWater placement in swamp.mis:1156, position Z plus scale Z. */
const SURFACE = -59.6687 + 100;

/** Wades on level ground, then jumps through the waterline while the second bot stays dry. */
// spec: docs/specs/game/engine/effects.md#kits-and-triggers
export const swampPlayerWaterChecks = async (browser: Browser, url: string) => {
  const scenario = {
    bots: [
      { client: 0, position: [-76, -440, 40.01], yaw: 0 },
      { client: 1, position: [-111, -386], yaw: 0 }
    ],
    seed: [1, 2]
  };
  await browser.run([
    'open',
    url +
      '?match&debug&map=swamp&clock=manual&scenario=' +
      encodeURIComponent(JSON.stringify(scenario))
  ]);
  await waitFor(
    browser,
    "window.botzin?.match?.effects !== undefined && document.querySelector('[data-testid=hud-status]')?.textContent === 'ready'",
    'the Swamp match'
  );
  const quality = await browser.evaluate<string>(`(() => {
    const g = window.botzin.graphics;
    g.setMany({particleQuality: 'classic'});
    return g.get('particleQuality');
  })()`);
  if (quality !== 'classic')
    throw new Error('Classic particle quality was not applied');

  const frames: WaterFrame[] = [];
  // Batch ticks behind one CDP call, allowing a render between each pair of simulation samples.
  for (let start = 0; start < 80; start += 10) {
    const batch = await browser.evaluate<WaterFrame[]>(`(async () => {
      const match = window.botzin.match;
      const key = (code, down) => window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', {code, bubbles: true}));
      const batch = [];
      for (let step = ${String(start)}; step < ${String(start + 10)}; step++) {
        if (step === 0) key('KeyW', true);
        if (step === 30) key('Space', true);
        if (step === 31) key('Space', false);
        match.advance(32);
        await new Promise(resolve => requestAnimationFrame(resolve));
        const s = match.snapshot();
        const bot = s.entities.find(e => e.id === s.camera.follow && e.kind === 'bot');
        const fx = match.effects();
        const layers = fx.particleDraws;
        batch.push({y: bot.curr.position[1], z: bot.curr.position[2],
          wake: layers.PlayerFoamEmitter > 0 && layers.PlayerFoamDropletsEmitter > 0,
          entry: fx.splashes > 0 && layers.PlayerBubbleEmitter > 0,
          fan: layers.PlayerSplashEmitter > 0 || layers.PlayerSplashMistEmitter > 0});
        if (step === 79) key('KeyW', false);
      }
      return batch;
    })()`);
    if (batch === undefined) throw new Error('Missing Swamp match frames');
    frames.push(...batch);
  }
  const walk = frames.slice(15, 30);
  const firstY = frames[0]?.y ?? Infinity;
  const airborne = frames.findIndex((f, i) => i >= 30 && f.z > SURFACE + 0.2);
  const landing = frames.findIndex(
    (f, i) => airborne >= 0 && i > airborne && f.z <= SURFACE
  );
  return [
    {
      detail: JSON.stringify(walk.at(-1)),
      name: 'wading bot moves through Swamp with continuous Classic foam and droplets',
      ok:
        walk.every((f) => f.wake && !f.entry && f.z <= SURFACE) &&
        (walk.at(-1)?.y ?? -Infinity) > firstY + 1
    },
    {
      detail: JSON.stringify({ airborne, frame: frames[landing], landing }),
      name: 'jumping bot re-enters Swamp with Classic rings and bubbles, with the separate spray and mist slots empty',
      ok:
        landing > airborne &&
        airborne >= 0 &&
        frames.slice(landing, landing + 2).some((f) => f.entry) &&
        frames.every((f) => !f.fan)
    }
  ];
};

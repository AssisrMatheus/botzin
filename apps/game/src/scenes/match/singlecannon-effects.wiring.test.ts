// The cannon assembly's hand-offs to the triggers (T-386 rule 3): the assembly loads WASM and cannot be built in a unit
// test, so each hand-off is pinned on its source.
// spec: docs/specs/game/scenes/match.md
import { describe, expect, test } from 'bun:test';

/** The assembly's source text with every run of whitespace squeezed to one space. */
const source = async () =>
  (
    await Bun.file(new URL('./singlecannon-effects.ts', import.meta.url)).text()
  ).replaceAll(/\s+/gu, ' ');

describe("the cannon assembly's use of the triggers", () => {
  test('the triggers share the assembly view and the assembly hands their tick on', async () => {
    const text = await source();

    expect(text).toContain('view: triggerView,');
    expect(text).toContain('onTick: triggers.onTick,');
  });

  test('a restart resets the triggers after the pools it clears', async () => {
    expect(await source()).toContain(
      'shakes.clear(); triggers.reset(); for (const layer of layers.values()) {'
    );
  });

  test('the projectile light takes the water colour when a shot is in water', async () => {
    expect(await source()).toContain(
      'PROJECTILE.hasWaterLight && triggerView.anyInWater ? PROJECTILE.waterLightColor : PROJECTILE.lightColor'
    );
  });

  test('a shake needs the control object', async () => {
    expect(await source()).toContain(
      'shake: (block, position) => { if (triggerView.control === undefined) { return; }'
    );
  });

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  test("the effect starts are the one path of a bot's splash, a debris' explosion, an emitter begin and the queue", async () => {
    const text = await source();

    expect(text).toContain(
      'splash: (point) => { starts.queuePlayerSplash(point); }'
    );
    expect(text).toContain(
      'explode: (name, position) => { starts.explodeDebris(name, position); }'
    );
    expect(text).toContain('begin: starts.queueBegin,');
    expect(text).toContain('playerSplash: PLAYER_SPLASH,');
    expect(text).toContain('starts.bind(queue);');
    expect(text).toContain('startTrigger: starts.startTrigger,');
  });

  // spec: docs/specs/game/engine/effects.md#the-trigger-queue-drained-once-per-frame
  test('T-400: the frame time reaches the pools through the clock field, and advance only fills it', async () => {
    const text = await source();

    expect(text).toContain(
      'const ms = Math.max(0, Math.trunc(clock.deltaMs));'
    );
    expect(text).toContain(
      'const advance = (deltaMs: number, snapshot?: RenderSnapshot) => { pace.deltaMs = deltaMs; advanceFrom(pace, snapshot); };'
    );
    expect(text).toContain('advanceFrom, applyShake,');
  });
});

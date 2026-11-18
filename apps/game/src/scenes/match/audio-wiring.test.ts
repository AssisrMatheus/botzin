// The calls the match's body makes into `scenes/match/audio.ts`, pinned by reading its source until the body is deleted
// (T-393): a call the body loses leaves the match silent, and no unit test of the module can see that.
// spec: docs/specs/game/scenes/match.md#audio
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const BODY = readFileSync(
  join(import.meta.dir, '../../renderer/match-engine.ts'),
  'utf8'
);

/** Where a snippet first appears in the body, failing the test when it is absent. */
const at = (snippet: string) => {
  const index = BODY.indexOf(snippet);

  expect(index).toBeGreaterThanOrEqual(0);

  return index;
};

describe('the body calls the match audio', () => {
  test('it makes the player on the engine context with the content, the map and the blimp loop', () => {
    const made = at('const sound = createMatchAudio({');
    const call = BODY.slice(made, made + 900);

    expect(call).toContain('audio: context.audio,');
    expect(call).toContain('content,');
    expect(call).toContain('map,');
    expect(call).toContain('delayMs: sceneObjects.engineSoundDelayMs,');
    expect(call).toContain('position: () => sceneObjects.blimpPosition()');
    expect(call).toContain('water:');
    expect(BODY).toContain(
      "import { createMatchAudio } from '../scenes/match/audio.ts';"
    );
  });

  test("the thunder goes through the player's one-shot at the strike's place", () => {
    const lightning = at('createMatchLightning({');
    const thunder = BODY.indexOf(
      'sound.playOneShot(cue.profile, cue.delaySeconds, cue.position);',
      lightning
    );

    expect(thunder).toBeGreaterThan(lightning);
    expect(BODY.slice(lightning, thunder)).toContain('onThunder:');
  });

  test("a tick's report reaches the audio before the effects", () => {
    const tick = at('const onTick = (report: TickReport) => {');
    const audio = BODY.indexOf('sound.handleTick(report);', tick);
    const effects = BODY.indexOf('matchEffects.onTick(report);', tick);

    expect(audio).toBeGreaterThan(tick);
    expect(effects).toBeGreaterThan(audio);
  });

  test('the player is disposed with the scope and again by the body, and its counts reach the seam', () => {
    expect(BODY.split('sound.dispose();')).toHaveLength(3);

    const built = at('const built');
    const first = BODY.indexOf('sound.dispose();', built);

    expect(first).toBeGreaterThan(built);
    expect(BODY).toContain('audio: sound.stats(),');
  });
});

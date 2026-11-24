import { expect, test } from 'bun:test';
import { AnimationClip } from 'three/webgpu';

import { BOT01_SEQUENCES } from '../../../render-kit/animation/body-animation.ts';
import {
  botFootTriggers,
  canonicalActions,
  playerHeights
} from './bot-presentation.ts';

// T-486: base/data/shapes/player/botg2_02/player.cs:19-27.
test('constructor indices name the G2 gesture clips even where G1 has a launcher action', () => {
  const clips = BOT01_SEQUENCES.map((name) =>
    name === 'gr02' ? { index: 16 } : name === 'gr01' ? { index: 18 } : null
  );
  const actions = canonicalActions({
    generation: 2,
    rig: { clips },
    shapePath: 'player/botg2_02/'
  });
  expect(BOT01_SEQUENCES[actions[16] ?? -1]).toBe('gr02');
  expect(BOT01_SEQUENCES[actions[18] ?? -1]).toBe('gr01');
});

// T-486: DSQ TSShape::Trigger words are read from each loaded clip.
test('foot triggers come from the selected model at its constructor index', () => {
  const clip = new AnimationClip('run', 1, []);
  clip.userData = {
    dts: {
      triggers: [
        { pos: 0.1, state: -1073741823 },
        { pos: 0.5, state: 1073741825 }
      ]
    }
  };
  expect(
    botFootTriggers([2, 3], (name) => (name === 'run' ? clip : undefined))
  ).toEqual([
    [
      { on: true, pos: 0.1, state: 1 },
      { on: false, pos: 0.5, state: 1 }
    ],
    []
  ]);
});

// spec: docs/research/bot-roster.md#registration-and-match-models
test('water and footstep ray lengths follow the loaded PlayerData', () => {
  expect(
    playerHeights({
      bots: {
        Bot01Shape: { armor: { boundingBox: [1, 2, 4] } },
        CustomShape: { armor: { boundingBox: [3, 2, 7] } }
      }
    })
  ).toEqual({ Bot01Shape: 4, CustomShape: 7 });
});

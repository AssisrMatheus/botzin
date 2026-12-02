import { describe, expect, test } from 'bun:test';

import {
  getLocale,
  setLocale
} from '../../../../__generated__/paraglide/runtime.js';
import { combatFeedbackLabel } from './combat-feedback-rules.ts';

// spec: docs/research/damage-counters.md#profiles-and-motion
describe('world-space combat feedback', () => {
  test('uses the original signed format and numeric profiles', () => {
    expect(combatFeedbackLabel('damage', 32)).toEqual({
      delay: 4000,
      face: 0,
      offset: -20,
      shadow: false,
      text: '- 32',
      travel: 50
    });
    expect(combatFeedbackLabel('heal', 25)).toEqual({
      delay: 4000,
      face: 1,
      offset: -20,
      shadow: false,
      text: '+ 25',
      travel: 50
    });
  });

  test('uses the Portuguese descriptions on the Portuguese page', async () => {
    const previous = getLocale();
    try {
      await setLocale('pt-BR', { reload: false });
      expect(combatFeedbackLabel('boobyTrap', 0).text).toBe('SURPRESA!!!');
      expect(combatFeedbackLabel('doubleDamage', 0).text).toBe('DANO DUPLO');
      expect(combatFeedbackLabel('healthPack', 0).text).toBe('VIDA');
    } finally {
      await setLocale(previous, { reload: false });
    }
  });

  test('shows the three original pickup descriptions with the item profile', () => {
    for (const [kind, text] of [
      ['boobyTrap', 'SURPRISE!!!'],
      ['doubleDamage', 'DOUBLE DAMAGE'],
      ['healthPack', 'HEALTH']
    ] as const) {
      expect(combatFeedbackLabel(kind, 0)).toEqual({
        delay: 3000,
        face: 2,
        offset: 10,
        shadow: true,
        text,
        travel: 60
      });
    }
  });
});

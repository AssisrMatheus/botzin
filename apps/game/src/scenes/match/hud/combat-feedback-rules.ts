import type { CombatFeedback } from '@botzin/snapshot/types';

/** The numeric and item profiles of ShapeNameHud, in authored GUI pixels and milliseconds. */
// spec: docs/research/damage-counters.md#profiles-and-motion
const NUMBER = { delay: 4000, offset: -20, shadow: false, travel: 50 } as const;

/** Original profile and text per event delivered by the confirmed sim. */
// spec: docs/research/damage-counters.md#the-server-command
export const combatFeedbackLabel = (
  feedback: CombatFeedback,
  amount: number
) => {
  switch (feedback) {
    case 'damage':
      return { ...NUMBER, face: 0 as const, text: `- ${String(amount)}` };
    case 'heal':
      return { ...NUMBER, face: 1 as const, text: `+ ${String(amount)}` };
    default: {
      const text = {
        boobyTrap: 'SURPRISE!!!',
        doubleDamage: 'DOUBLE DAMAGE',
        healthPack: 'HEALTH'
      }[feedback];

      return {
        delay: 3000,
        face: 2 as const,
        offset: 10,
        shadow: true,
        text,
        travel: 60
      };
    }
  }
};

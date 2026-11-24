// Player shape and animation assignments from base/server/player.cs:755-790,842-870 and
// base/data/shapes/player/*/player.cs. Content supplies the constructor index of each canonical action.
import type { AnimationClip } from 'three/webgpu';

import { BOT01_SEQUENCES } from '../../../render-kit/animation/body-animation.ts';
import { type FootTrigger, STATE_MASK, STATE_ON } from '../audio/footsteps.ts';

/** The renderer's fields of one imported player definition. */
export type BotPresentationData = {
  readonly armor?: { readonly boundingBox: readonly number[] };
  readonly generation: number;
  readonly rig?: {
    readonly clips: readonly (null | { readonly index: number })[];
  };
  readonly shapePath: string;
};

/** The loaded definitions used by the simulation and each presentation owner. */
export const playerDefinitions = (content: unknown) =>
  (content as null | { bots?: Record<string, BotPresentationData> })?.bots ??
  {};

/** Collision ray heights from the loaded PlayerData boxes (base/server/player.cs:755-869). */
export const playerHeights = (
  content: unknown
): Readonly<Record<string, number>> =>
  Object.fromEntries(
    Object.entries(playerDefinitions(content)).map(([id, def]) => [
      id,
      def.armor?.boundingBox[2] ?? 0
    ])
  );

/** Constructor index to canonical action. Older packs send the canonical index directly. */
// spec: docs/specs/game/scenes/match.md#the-driver
export const canonicalActions = (bot: BotPresentationData) => {
  const actions: number[] = [];
  BOT01_SEQUENCES.forEach((_, canonical) => {
    const index =
      bot.rig === undefined ? canonical : bot.rig.clips[canonical]?.index;
    if (index !== undefined) actions[index] = canonical;
  });
  return actions;
};

/** Decode the shape's own DSQ trigger words once, when loading its template (stock TSShape::Trigger). */
export const botFootTriggers = (
  actions: readonly number[],
  clip: (name: string) => AnimationClip | undefined
) =>
  actions.map((canonical) => {
    const name = BOT01_SEQUENCES[canonical];
    const animation = name === undefined ? undefined : clip(name);
    const extras = animation?.userData as
      undefined | { dts?: { triggers?: { pos: number; state: number }[] } };
    const decoded: FootTrigger[] = [];
    for (const trigger of extras?.dts?.triggers ?? []) {
      const state = trigger.state & STATE_MASK;
      if (state === 1 || state === 2)
        decoded.push({
          on: (trigger.state & STATE_ON) !== 0,
          pos: trigger.pos,
          state
        });
    }
    return decoded;
  });

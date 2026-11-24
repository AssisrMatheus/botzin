import content from '../../../packages/game-schema/fixtures/content.mvp.json';

/** Generations supported by the match rooms. */
export type BotGeneration = 1 | 2;

const generations = new Map<string, BotGeneration>();
for (const { generation, shapePath } of Object.values(content.bots)) {
  const model = shapePath.split('/').filter(Boolean).at(-1);
  if (model && (generation === 1 || generation === 2))
    generations.set(model, generation);
}

/** Resolves the lobby model ID to its generation in the simulation content. */
export const botGeneration = (model: string) => generations.get(model);

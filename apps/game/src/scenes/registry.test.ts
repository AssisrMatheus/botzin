import { describe, expect, test } from 'bun:test';

import { UnknownSceneError } from '../engine/scenes/scene-definition.ts';
import { scene as matchScene } from './match/scene.ts';
import { loadSceneDefinition, sceneModules } from './registry.ts';

// spec: docs/specs/game/engine/scene-management.md#the-registry
describe('the scene registry', () => {
  test('the match loads its own definition: the scene module, with every hook', async () => {
    const definition = await loadSceneDefinition('match');

    expect(definition).toBe(matchScene);
    expect(definition).not.toBeInstanceOf(Error);
    expect(matchScene.exclusive).toBe(true);
    expect(typeof matchScene.resolve).toBe('function');
    expect(typeof matchScene.planAssets).toBe('function');
    expect(typeof matchScene.create).toBe('function');
  });

  test('a name it does not know is an UnknownSceneError naming it, never a throw', async () => {
    for (const name of ['menu', '', 'constructor', 'toString', '__proto__']) {
      const refused = await loadSceneDefinition(name);

      expect(refused).toBeInstanceOf(UnknownSceneError);
      expect((refused as Error).message).toContain(JSON.stringify(name));
    }
  });

  test('the registry lists exactly the scenes that exist', () => {
    expect(Object.keys(sceneModules)).toEqual(['match']);
  });
});

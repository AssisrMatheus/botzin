import { SkinnedMesh } from 'three/webgpu';

import type { GpuContentCache } from '../../engine/assets/gpu-cache.ts';
import type { WorldTextures } from '../../engine/textures/world-textures.ts';
import type { SceneLighting } from '../../render-kit/stack/scene-lighting.ts';
import type { LobbyPack } from './assets.ts';
import type { LobbyChoices, LobbyMember } from './catalog.ts';

import { requireWorldAsset } from '../../engine/assets/world-asset-url.ts';
import { createDisposer } from '../../engine/disposer.ts';
import { createClipSampler } from '../../render-kit/animation/clip-sampler.ts';
import {
  loadBotModel,
  loadWeaponModel
} from '../../render-kit/shapes/shape-template.ts';

/** Loads one privately posed player clone and an optional mounted weapon. */
export const loadLobbyActor = async (
  member: LobbyMember,
  choices: LobbyChoices,
  textures: WorldTextures,
  lighting: SceneLighting,
  gpu: GpuContentCache,
  signal: AbortSignal,
  pack?: LobbyPack
) => {
  if (
    !choices.bots.includes(member.bot) ||
    !choices.poses.includes(member.pose) ||
    (member.gun !== null && !choices.guns.includes(member.gun))
  )
    throw new Error('Unknown lobby appearance for ' + member.id);
  /** Resolves a model from the staged bundle or the equivalent dev route. */
  const modelUrl = (path: string) =>
    pack === undefined
      ? `/__dev/${path}`
      : requireWorldAsset(textures.assetUrl(pack.url), `data/shapes/${path}`);
  const scope = createDisposer();
  try {
    const template = await loadBotModel(
      modelUrl(`player/${member.bot}/player.ktx2.glb`),
      textures,
      lighting,
      gpu,
      undefined,
      undefined,
      pack?.hashOf
    );
    scope.add(template.dispose);
    signal.throwIfAborted();
    const bot = template.create();
    scope.add(() => {
      bot.holder.removeFromParent();
      bot.holder.traverse((node) => {
        if (node instanceof SkinnedMesh) node.skeleton.dispose();
      });
    });
    bot.view.setDetail(0);
    const clip = bot.clip(member.pose);
    const idle = clip && createClipSampler(bot.model, clip);
    if (!idle) throw new Error('Missing lobby pose ' + member.pose);
    if (member.gun !== null) {
      const weapon = await loadWeaponModel(
        modelUrl(`weapons/${member.gun}/weapon.ktx2.glb`),
        textures,
        lighting,
        gpu,
        undefined,
        undefined,
        pack?.hashOf
      );
      scope.add(weapon.dispose);
      signal.throwIfAborted();
      if (!bot.mount)
        throw new Error('Player has no mount for the selected gun');
      const image = weapon.create();
      image.view.setDetail(0);
      bot.mount.add(image.root);
    }
    lighting.register(bot.holder, { cast: true, receive: true });
    scope.add(() => {
      lighting.unregister(bot.holder);
    });
    return { animate: idle.apply, dispose: scope.dispose, holder: bot.holder };
  } catch (error) {
    scope.dispose();
    throw error;
  }
};

/** A loaded party member owned by one lineup. */
export type LobbyActor = Awaited<ReturnType<typeof loadLobbyActor>>;

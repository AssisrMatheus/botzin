import type { GraphicsSettings } from '../../render-kit/stack/graphics-settings.ts';
import type { LobbyActor } from './actor.ts';

import { createDisposer } from '../../engine/disposer.ts';
import {
  ASSETS_BASE,
  assetsFolderUrl,
  baseValue,
  BUILD_RELEASE,
  DEV_ASSETS_BASE
} from '../../engine/versions/build-versions.ts';
import { type LobbyRelease, readLobbyAssets, readLobbyJson } from './assets.ts';
import {
  lobbyChoices,
  type LobbyChoices,
  lobbyLocation,
  type LobbyMember
} from './catalog.ts';
import { loadLobbyWorld } from './world.ts';

export type { LobbyChoices, LobbyMember } from './catalog.ts';

/** A container supplies the full party and can connect menu controls as their backing resources become ready. */
export type LobbySceneOptions = Readonly<{
  map?: string;
  onChoices?: (
    choices: LobbyChoices,
    preview: (map: string) => string | undefined
  ) => void;
  onError?: (error: Error) => void;
  onGraphics?: (graphics: GraphicsSettings) => void;
  onReady?: (map: string) => void;
  roster: readonly LobbyMember[];
}>;

/** Mounts immediately and reveals the canvas after the first complete frame. Roster changes can arrive during any load. */
// spec: docs/specs/game/scenes/lobby.md#lifetime
export const mountLobbyScene = (
  canvas: HTMLCanvasElement,
  options: LobbySceneOptions,
  parts: {
    cancelFrame: typeof cancelAnimationFrame;
    loadLobbyWorld: typeof loadLobbyWorld;
    read: typeof readLobbyJson;
    release?: LobbyRelease | undefined;
    requestFrame: typeof requestAnimationFrame;
  } = {
    cancelFrame: cancelAnimationFrame.bind(window),
    loadLobbyWorld,
    read: readLobbyJson,
    release:
      DEV_ASSETS_BASE === undefined
        ? {
            base: assetsFolderUrl(
              baseValue(
                import.meta.env.PUBLIC_BOTZIN_LOBBY_ASSETS_BASE,
                ASSETS_BASE
              ),
              document.baseURI
            ),
            version: BUILD_RELEASE.assets
          }
        : undefined,
    requestFrame: requestAnimationFrame.bind(window)
  }
) => {
  const scope = createDisposer();
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let roster = options.roster;
  let loads = 0;
  let pending: AbortController | undefined;
  let active: { actor: LobbyActor; member: LobbyMember }[] = [];
  let world: Awaited<ReturnType<typeof loadLobbyWorld>> | undefined;
  let map = '';
  let drawing = false;
  let frame = 0;
  let loading = true;
  canvas.style.visibility = 'hidden';
  /** Releases resources shared by still-decoding assets once the final load returns. */
  const release = () => {
    if (signal.aborted && !loading && loads === 0) scope.dispose();
  };
  /** Reports failures to the container while leaving controls available. */
  const report = (error: unknown) =>
    options.onError?.(
      error instanceof Error ? error : new Error(String(error))
    );
  /** Stops the presentation immediately. A non-abortable three.js decode keeps its owner until it returns. */
  const dispose = () => {
    if (signal.aborted) return;
    lifetime.abort();
    pending?.abort();
    parts.cancelFrame(frame);
    canvas.style.visibility = 'hidden';
    for (const entry of active) entry.actor.dispose();
    active = [];
    release();
  };
  /** Delivers frames only while the mount owns the canvas. */
  const draw = (ms: number) => {
    if (signal.aborted || !world) return;
    try {
      world.draw(ms);
      frame = parts.requestFrame(draw);
      if (!drawing) {
        drawing = true;
        canvas.style.visibility = 'visible';
        options.onReady?.(map);
      }
    } catch (error) {
      dispose();
      report(error);
    }
  };
  /** Stages changed appearances. Unchanged members retain their skeletons, materials and pose players. */
  const reconcile = async () => {
    if (!world || signal.aborted) return;
    pending?.abort();
    if (!drawing) parts.cancelFrame(frame);
    const request = new AbortController();
    pending = request;
    loads++;
    const created: LobbyActor[] = [];
    try {
      const next: typeof active = [];
      for (const member of roster) {
        const existing = active.find(
          (entry) =>
            entry.member.id === member.id &&
            entry.member.bot === member.bot &&
            entry.member.gun === member.gun &&
            entry.member.pose === member.pose
        );
        if (existing) next.push(existing);
        else {
          const actor = await world.load(member, request.signal);
          created.push(actor);
          request.signal.throwIfAborted();
          next.push({ actor, member });
        }
      }
      world.arrange(next.map((entry) => entry.actor));
      for (const entry of active)
        if (!next.includes(entry)) entry.actor.dispose();
      active = next;
      created.length = 0;
      if (!drawing) {
        parts.cancelFrame(frame);
        frame = parts.requestFrame(draw);
      }
    } catch (error) {
      if (!request.signal.aborted) report(error);
    } finally {
      for (const actor of created) actor.dispose();
      if (pending === request) pending = undefined;
      loads--;
      release();
    }
  };
  /** Loads each mission and manifest once per mount. */
  const boot = async () => {
    try {
      const { content, manifest, pack } = await readLobbyAssets(
        parts.read,
        signal,
        parts.release
      );
      signal.throwIfAborted();
      const choices = lobbyChoices(manifest, pack?.paths);
      options.onChoices?.(choices, (id) => {
        const name = id.toLowerCase();
        return pack
          ? pack.url(`data/missions/${name}.png`)
          : `/__dev/mission-preview/${encodeURIComponent(name)}.png`;
      });
      signal.throwIfAborted();
      const location = lobbyLocation(content, options.map);
      map = location.map;
      const loaded = await parts.loadLobbyWorld(
        canvas,
        content,
        location,
        choices,
        scope,
        signal,
        pack
      );
      signal.throwIfAborted();
      options.onGraphics?.(loaded.graphics);
      world = loaded;
      await reconcile();
    } catch (error) {
      if (!signal.aborted) {
        dispose();
        report(error);
      }
    } finally {
      loading = false;
      release();
    }
  };
  void boot();
  return {
    dispose,
    /** Replaces the party snapshot and supersedes any pending appearance loads. */
    update: (next: readonly LobbyMember[]) => {
      if (signal.aborted) return;
      roster = next;
      void reconcile();
    }
  };
};

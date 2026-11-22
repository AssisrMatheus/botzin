import { expect, test } from 'bun:test';
import { Group } from 'three/webgpu';

import type { GraphicsSettings } from '../../render-kit/stack/graphics-settings.ts';
import type { LobbyActor } from './actor.ts';

import { lobbyChoices, lobbyLocation } from './catalog.ts';
import { type LobbyMember, mountLobbyScene } from './scene.ts';

const content = {
  maps: {
    ice: { spawns: [{ position: [1, 2, 3] }] },
    swamp: { spawns: [{ position: [4, 5, 6] }] }
  }
};
const routes = [
  '/__dev/player/bot01/player.ktx2.glb',
  '/__dev/player/bot01/player_view.ktx2.glb',
  '/__dev/weapons/pistol/weapon.ktx2.glb',
  '/__dev/weapons/pistol/projectile.ktx2.glb'
];
const manifest = {
  bundle: 'dev/shapes',
  dependencies: [],
  files: Object.fromEntries(
    routes.map((path) => [
      path,
      { bytes: 9, kind: 'gltf', sha256: 'a'.repeat(64) }
    ])
  ),
  roles: { shapes: routes }
};

// spec: docs/specs/game/scenes/lobby.md#appearance
test('only full player and mounted weapon models are offered', () => {
  expect(lobbyChoices(manifest)).toMatchObject({
    bots: ['bot01'],
    guns: ['pistol']
  });
});

// spec: docs/specs/game/scenes/lobby.md#map-and-camera
test('a random or repeated mission uses its own authored spawn', () => {
  expect(lobbyLocation(content, undefined, () => 0.8)).toEqual(
    lobbyLocation(content, 'swamp')
  );
  expect(lobbyLocation(content, 'ice').spawn).toEqual([1, 2, 3]);
});

// spec: docs/specs/game/scenes/lobby.md#lifetime
test('a late appearance cannot replace the new row or outlive its owner', async () => {
  const self: LobbyMember = {
    bot: 'bot01',
    gun: null,
    id: 'self',
    pose: 'root'
  };
  const guest = { ...self, id: 'guest' };
  const canvas = { style: { visibility: 'visible' } } as HTMLCanvasElement;
  const started = Promise.withResolvers<undefined>();
  const first = Promise.withResolvers<LobbyActor>();
  const ready = Promise.withResolvers<undefined>();
  const freed = Promise.withResolvers<undefined>();
  const actorDrops: string[] = [];
  const rows: number[] = [];
  /** An independently disposable clone, as returned by the shape loader. */
  const actor = (id: string): LobbyActor => ({
    /** Accepts the scene clock. */
    animate: () => undefined,
    /** Records release of this specific clone. */
    dispose: () => {
      actorDrops.push(id);
    },
    holder: new Group()
  });
  let calls = 0;
  let released = false;
  let draw: FrameRequestCallback | undefined;
  const lobby = mountLobbyScene(
    canvas,
    { roster: [self] },
    {
      /** The test drives each frame explicitly. */
      cancelFrame: () => undefined,

      /** Makes a world with an intentionally delayed initial player. */
      loadLobbyWorld: (_canvas, _content, _location, _choices, scope) => {
        scope.add(() => {
          released = true;
          freed.resolve(undefined);
        });
        return Promise.resolve({
          /** Records complete rows in publication order. */
          arrange: (members) => {
            rows.push(members.length);
          },
          /** Finishes a synthetic frame. */
          draw: () => undefined,
          graphics: {} as GraphicsSettings,

          /** Holds the stale request open while the replacement succeeds. */
          load: (member) => {
            if (++calls === 1) {
              started.resolve(undefined);
              return first.promise;
            }
            return Promise.resolve(actor(member.id));
          }
        });
      },

      /** Serves the two lobby documents. */
      read: (url) =>
        Promise.resolve(url.endsWith('content.json') ? content : manifest),

      /** Captures the frame that the test drives. */
      requestFrame: (callback) => {
        draw = callback;
        ready.resolve(undefined);
        return 1;
      }
    }
  );
  await started.promise;
  expect(canvas.style.visibility).toBe('hidden');
  lobby.update([self, guest]);
  await ready.promise;
  draw?.(16);
  expect(rows).toEqual([2]);
  expect(canvas.style.visibility).toBe('visible');
  lobby.dispose();
  expect(canvas.style.visibility).toBe('hidden');
  expect(actorDrops).toEqual(['self', 'guest']);
  expect(released).toBe(false);
  first.resolve(actor('stale'));
  await freed.promise;
  expect(actorDrops).toEqual(['self', 'guest', 'stale']);
  expect(rows).toEqual([2]);
});

// spec: docs/specs/game/scenes/lobby.md#lifetime
test('asset failure leaves the canvas hidden and reports the error to the menu', async () => {
  const failure = new Error('missing converted assets');
  const reported = Promise.withResolvers<Error>();
  const canvas = { style: { visibility: 'visible' } } as HTMLCanvasElement;
  const lobby = mountLobbyScene(
    canvas,
    { onError: reported.resolve, roster: [] },
    {
      /** No frame is pending during manifest loading. */
      cancelFrame: () => undefined,
      /** A missing manifest ends the load before device creation. */
      loadLobbyWorld: () =>
        Promise.reject(new Error('unexpected renderer initialization')),
      /** Models a failed dev asset request. */
      read: () => Promise.reject(failure),
      /** Loading errors never draw. */
      requestFrame: () => {
        throw new Error('unexpected frame');
      }
    }
  );
  expect(await reported.promise).toBe(failure);
  expect(canvas.style.visibility).toBe('hidden');
  lobby.dispose();
});

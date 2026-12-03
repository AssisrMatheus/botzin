import { describe, expect, test } from 'bun:test';

import type { FrameFunction } from '../loop.ts';
import type { ManagerEffect } from './state.ts';

import { VersionMismatchError, type Versions } from '../versions/versions.ts';
import { runNavigateCommand } from './navigation.ts';
import {
  type AnySceneDefinition,
  type Navigate,
  type Scene,
  type SceneLifecycleAction,
  UnknownSceneError
} from './scene-definition.ts';
import { createSceneManager, fillVersions } from './scene-manager.ts';

const ENGINE_VERSIONS = { assets: 'a1', client: 'c1' } as const;

/** A promise the test settles by hand. */
const deferred = <Value>() => {
  /** Settles the promise; replaced once the promise exists. */
  let settle: (value: Value) => void = () => undefined;
  const promise = new Promise<Value>((resolve) => {
    settle = resolve;
  });

  return { promise, settle };
};

/** Manager options a test overrides. */
type BedOptions = {
  readonly writeUrl?: () => void;
};

/** Options for one fake scene definition. */
type FakeOptions = {
  readonly create?: () => Promise<Error | undefined>;
  readonly exclusive?: boolean;
  /** Runs inside `activate`, given the scene's `navigate`. */
  readonly onActivate?: (navigate: Navigate) => void;
  readonly onDispose?: () => void;
  readonly resolve?: (input: unknown, signal: AbortSignal) => Promise<unknown>;
};

/** A test bed: a manager over fake definitions that log every hook to one shared list. */
const bed = (
  fakes: Readonly<Record<string, FakeOptions>>,
  bedOptions: BedOptions = {}
) => {
  const log: string[] = [];
  const reported: string[] = [];
  const statuses: ManagerEffect[] = [];
  const reloads: VersionMismatchError[] = [];
  const navigates = new Map<string, Navigate>();
  const errorsSeen: string[] = [];
  let frame: FrameFunction | null = null;

  /** Builds the fake definition `name`. */
  const definition = (
    name: string,
    fake: FakeOptions
  ): AnySceneDefinition<object> => ({
    /** Fake `create`: logs, keeps `navigate`, listens for lifecycle events, maybe fails. */
    create: async (context) => {
      log.push(`${name}.create`);
      navigates.set(name, context.navigate);
      context.events.on('scene:error', (event) =>
        errorsSeen.push(`${name}:${event.cause.message}`)
      );
      context.events.on('scene:ready', () => log.push(`${name}.event:ready`));
      context.disposer.add(() => log.push(`${name}.scope.disposer`));

      const failure = await fake.create?.();

      if (failure !== undefined) {
        return failure;
      }

      const scene: Scene = {
        /** Logs the activation. */
        activate: () => {
          log.push(`${name}.activate`);
          fake.onActivate?.(context.navigate);
        },
        /** Logs the disposal. */
        dispose: () => {
          log.push(`${name}.dispose`);
          fake.onDispose?.();
        },
        /** Logs a drawn frame, or returns the frame the loop holds. */
        frame: () => log.push(`${name}.frame`)
      };

      return scene;
    },
    exclusive: fake.exclusive,
    /** Fake plan: one blocking bundle named after the scene. */
    planAssets: () => {
      log.push(`${name}.planAssets`);

      return { blocking: [`${name}/blocking`], prefetch: [] };
    },
    /** Fake `resolve`: logs, then returns the input or what the test supplies. */
    resolve: (context, input) => {
      log.push(`${name}.resolve`);

      return fake.resolve === undefined
        ? Promise.resolve(input)
        : fake.resolve(input, context.signal);
    }
  });

  const manager = createSceneManager({
    /** A fake asset scope that loads at once. */
    createAssets: () => ({
      /** Logs the disposal. */
      dispose: () => log.push('assets.dispose'),
      /** Logs the plan and resolves ready. */
      load: (plan) => {
        log.push(`assets.load:${plan.blocking.join(',')}`);

        return Promise.resolve(undefined);
      }
    }),
    engine: {},
    fallback: 'menu',
    /** Returns the fake definition, or `UnknownSceneError`. */
    loadDefinition: (name) => {
      const fake = fakes[name];

      return Promise.resolve(
        fake === undefined
          ? new UnknownSceneError(name)
          : definition(name, fake)
      );
    },
    /** Records the status the shell would show. */
    publishStatus: (effect) => {
      log.push(`status:${effect.status}:${effect.name}`);
      statuses.push(effect);
    },
    /** Records the status the shell would show. */
    /** Records an error thrown after activation. */
    reportError: (error) => reported.push(error.message),
    /** Records the reload request. */
    requestReload: (error) => reloads.push(error),
    /** Holds the frame the loop would call. */
    setFrame: (next) => {
      frame = next;
    },
    versions: ENGINE_VERSIONS,
    /** Logs the warm-up. */
    warmUp: () => {
      log.push('warmUp');

      return Promise.resolve();
    },
    writeUrl: bedOptions.writeUrl
  });

  return {
    errorsSeen,
    /** Logs a drawn frame, or returns the frame the loop holds. */
    frame: () => frame,
    log,
    manager,
    navigates,
    reloads,
    reported,
    statuses
  };
};

// spec: docs/specs/game/engine/scene-management.md#the-scene-lifecycle
describe('createSceneManager', () => {
  test('runs the hooks in the fixed order', async () => {
    const { frame, log, manager } = bed({ menu: {} });

    expect(await manager.loadScene('menu', {})).toEqual({ kind: 'ready' });
    expect(log).toEqual([
      'status:loading:menu',
      'menu.resolve',
      'menu.planAssets',
      'assets.load:menu/blocking',
      'menu.create',
      'warmUp',
      'menu.activate',
      'status:ready:menu',
      'menu.event:ready'
    ]);
    const drawn = frame();

    if (drawn !== null) {
      drawn({ deltaS: 0, elapsedS: 0, frame: 1, time: new Float64Array(2) });
    }

    expect(log.at(-1)).toBe('menu.frame');
    expect(manager.state().active?.name).toBe('menu');
  });

  // spec: docs/specs/game/engine/scene-management.md#transitions
  test('a newer loadScene aborts the older one with no scene:error and no error status', async () => {
    const gate = deferred<unknown>();
    const { errorsSeen, log, manager, statuses } = bed({
      menu: {},
      slow: {
        /** Fake `resolve`: logs, then returns the input or what the test supplies. */
        resolve: () => gate.promise
      }
    });

    await manager.loadScene('menu', {});

    const older = manager.loadScene('slow', {});
    const newer = manager.loadScene('menu', {});

    gate.settle({});

    expect(await older).toEqual({ kind: 'aborted' });
    expect(await newer).toEqual({ kind: 'ready' });
    expect(statuses.some((effect) => effect.status === 'error')).toBe(false);
    expect(errorsSeen).toEqual([]);
    expect(log).not.toContain('slow.create');
    expect(manager.state().pending).toBe(null);
  });

  test('a scene superseded after create is disposed with its scope', async () => {
    const gate = deferred<Error | undefined>();
    const reached = deferred<undefined>();
    const { log, manager } = bed({
      menu: {},
      slow: {
        /** Fake `create`: logs, keeps `navigate`, listens for lifecycle events, maybe fails. */
        create: () => {
          reached.settle(undefined);

          return gate.promise;
        }
      }
    });
    const older = manager.loadScene('slow', {});

    await reached.promise;

    const newer = manager.loadScene('menu', {});

    gate.settle(undefined);

    expect(await older).toEqual({ kind: 'aborted' });
    expect(await newer).toEqual({ kind: 'ready' });
    expect(log).toContain('slow.dispose');
    expect(log).toContain('slow.scope.disposer');
    expect(log).not.toContain('slow.activate');
  });

  test('a newer loadScene aborts the older transition signal at once', async () => {
    const gate = deferred<unknown>();
    const signals: AbortSignal[] = [];
    const { manager } = bed({
      menu: {},
      slow: {
        /** Fake `resolve`: logs, then returns the input or what the test supplies. */
        resolve: (input, signal) => {
          signals.push(signal);

          return gate.promise.then(() => input);
        }
      }
    });
    const older = manager.loadScene('slow', {});

    await Promise.resolve();
    await Promise.resolve();
    expect(signals[0]?.aborted).toBe(false);

    const newer = manager.loadScene('menu', {});

    expect(signals[0]?.aborted).toBe(true);
    gate.settle({});
    expect(await older).toEqual({ kind: 'aborted' });
    expect(await newer).toEqual({ kind: 'ready' });
  });

  test('a superseded transition that fails or throws reports nothing', async () => {
    const returned = deferred<unknown>();
    const thrown = deferred<unknown>();
    const reachedReturns = deferred<undefined>();
    const reachedThrows = deferred<undefined>();
    const { errorsSeen, log, manager, statuses } = bed({
      menu: {},
      returns: {
        /** Reaches `resolve`, then returns an error once the gate opens. */
        resolve: () => {
          reachedReturns.settle(undefined);

          return returned.promise.then(() => new Error('late return'));
        }
      },
      throws: {
        /** Reaches `resolve`, then throws once the gate opens. */
        resolve: () => {
          reachedThrows.settle(undefined);

          return thrown.promise.then(() => {
            throw new Error('late throw');
          });
        }
      }
    });

    await manager.loadScene('menu', {});

    const first = manager.loadScene('returns', {});

    await reachedReturns.promise;

    const second = manager.loadScene('throws', {});

    await reachedThrows.promise;

    const third = manager.loadScene('menu', {});

    returned.settle(undefined);
    thrown.settle(undefined);

    expect(await first).toEqual({ kind: 'aborted' });
    expect(await second).toEqual({ kind: 'aborted' });
    expect(await third).toEqual({ kind: 'ready' });
    expect(log).toContain('returns.resolve');
    expect(log).toContain('throws.resolve');
    expect(statuses.some((effect) => effect.status === 'error')).toBe(false);
    expect(errorsSeen).toEqual([]);
  });

  test('an error after activation is reported and never disposes the live scene', async () => {
    const { log, manager, reported } = bed(
      { a: {}, b: {} },
      {
        /** Throws as a rate-limited history API would. */
        writeUrl: () => {
          throw new Error('history rate-limited');
        }
      }
    );

    expect(await manager.loadScene('a', {})).toEqual({ kind: 'ready' });
    expect(await manager.loadScene('b', {})).toEqual({ kind: 'ready' });
    expect(reported).toEqual(['history rate-limited', 'history rate-limited']);
    expect(log).not.toContain('b.scope.disposer');
    expect(log).toContain('a.scope.disposer');
    expect(log).toContain('b.event:ready');
    expect(manager.state().active?.name).toBe('b');
  });

  test('a navigation started inside activate is still superseded by a later loadScene', async () => {
    const gate = deferred<unknown>();
    const signals: AbortSignal[] = [];
    const { manager } = bed({
      a: {
        /** Navigates from inside `activate`. */
        onActivate: (navigate) => void navigate('slow', {})
      },
      b: {},
      slow: {
        /** Fake `resolve`: logs, then returns the input or what the test supplies. */
        resolve: (input, signal) => {
          signals.push(signal);

          return gate.promise.then(() => input);
        }
      }
    });

    await manager.loadScene('a', {});
    await Promise.resolve();
    await Promise.resolve();

    const later = manager.loadScene('b', {});

    expect(signals[0]?.aborted).toBe(true);
    gate.settle({});
    expect(await later).toEqual({ kind: 'ready' });
  });

  test('the new scene activates before the previous one is disposed', async () => {
    const { log, manager } = bed({ a: {}, b: {} });

    await manager.loadScene('a', {});
    log.length = 0;
    await manager.loadScene('b', {});

    expect(log.indexOf('b.activate')).toBeLessThan(log.indexOf('a.dispose'));
    expect(log.indexOf('a.dispose')).toBeLessThan(
      log.indexOf('a.scope.disposer')
    );
  });

  test('an exclusive scene disposes the previous one before loading its assets', async () => {
    const { frame, log, manager } = bed({ a: {}, heavy: { exclusive: true } });

    await manager.loadScene('a', {});
    log.length = 0;
    await manager.loadScene('heavy', {});

    expect(log.indexOf('a.dispose')).toBeLessThan(
      log.indexOf('assets.load:heavy/blocking')
    );
    expect(frame()).not.toBe(null);
  });

  test('a failure disposes the pending scope, then reports to the shell and the live scene', async () => {
    const { errorsSeen, frame, log, manager } = bed({
      a: {},
      broken: {
        /** Fake `create`: logs, keeps `navigate`, listens for lifecycle events, maybe fails. */
        create: () => Promise.resolve(new Error('no luck'))
      }
    });

    await manager.loadScene('a', {});

    const liveFrame = frame();

    log.length = 0;

    const outcome = await manager.loadScene('broken', {});

    expect(outcome.kind).toBe('failed');
    expect(log).toContain('broken.scope.disposer');
    expect(log).toContain('assets.dispose');
    expect(log.indexOf('broken.scope.disposer')).toBeLessThan(
      log.indexOf('status:error:broken')
    );
    expect(errorsSeen).toEqual(['a:no luck']);
    expect(frame()).toBe(liveFrame);
    expect(manager.state().active?.name).toBe('a');
  });

  test('a hook that throws is a failure like a returned error', async () => {
    const { manager, statuses } = bed({
      boom: {
        /** Fake `resolve`: logs, then returns the input or what the test supplies. */
        resolve: () => Promise.reject(new Error('thrown'))
      }
    });
    const outcome = await manager.loadScene('boom', {});

    expect(outcome.kind).toBe('failed');
    expect(statuses.at(-1)?.message).toBe('thrown');
  });

  test('an unknown scene name fails with UnknownSceneError', async () => {
    const { manager } = bed({});
    const outcome = await manager.loadScene('nowhere', {});

    expect(outcome.kind === 'failed' && outcome.error).toBeInstanceOf(
      UnknownSceneError
    );
  });

  test('a failed exclusive load falls back with the same versions', async () => {
    const fallbackInputs: unknown[] = [];
    const { manager } = bed({
      heavy: {
        /** Fake `create`: logs, keeps `navigate`, listens for lifecycle events, maybe fails. */
        create: () => Promise.resolve(new Error('gpu')),
        exclusive: true
      },
      menu: {
        /** Fake `resolve`: logs, then returns the input or what the test supplies. */
        resolve: (input) => {
          fallbackInputs.push(input);

          return Promise.resolve(input);
        }
      }
    });
    const versions: Versions = { assets: 'a1', client: 'c1', sim: 's9' };

    await manager.loadScene('menu', { versions });
    fallbackInputs.length = 0;

    expect((await manager.loadScene('heavy', { versions })).kind).toBe(
      'failed'
    );
    await Promise.resolve();
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(fallbackInputs).toEqual([{ versions }]);
    expect(manager.state().active?.name).toBe('menu');
  });

  // spec: docs/specs/game/engine/scene-management.md#versions-on-every-transition
  test('a VersionMismatchError from resolve becomes a reload request, not an error', async () => {
    const required: Versions = { assets: 'a2', client: 'c2', sim: null };
    const { manager, reloads, statuses } = bed({
      match: {
        /** Fake `resolve`: logs, then returns the input or what the test supplies. */
        resolve: () =>
          Promise.resolve(new VersionMismatchError(required, ENGINE_VERSIONS))
      }
    });
    const outcome = await manager.loadScene('match', { versions: required });

    expect(outcome).toEqual({ kind: 'reloading' });
    expect(reloads.map((error) => error.required)).toEqual([required]);
    expect(statuses.some((effect) => effect.status === 'error')).toBe(false);
    expect(manager.state().pending).toBe(null);
  });

  // spec: docs/specs/game/engine/scene-management.md#navigation
  test('navigate is a command whose failure dispatches scene/navigationFailed', async () => {
    const { manager, navigates } = bed({
      a: {},
      b: {},
      broken: {
        /** Fake `create`: logs, keeps `navigate`, listens for lifecycle events, maybe fails. */
        create: () => Promise.resolve(new Error('nope'))
      }
    });

    await manager.loadScene('a', {});

    const navigate = navigates.get('a');
    const actions: SceneLifecycleAction[] = [];

    if (navigate === undefined) throw new Error('scene a has no navigate');

    await runNavigateCommand(
      { name: 'broken', params: {}, type: 'navigate' },
      navigate,
      (action) => actions.push(action)
    );

    expect(actions).toEqual([
      { cause: 'nope', scene: 'broken', type: 'scene/navigationFailed' }
    ]);
    expect(manager.state().active?.name).toBe('a');

    await runNavigateCommand(
      { name: 'b', params: {}, type: 'navigate' },
      navigate,
      (action) => actions.push(action)
    );

    expect(actions).toHaveLength(1);
    expect(manager.state().active?.name).toBe('b');
  });

  test('dispose disposes the active scene and makes the manager inert', async () => {
    const { frame, log, manager } = bed({ a: {} });

    await manager.loadScene('a', {});
    manager.dispose();

    expect(log).toContain('a.dispose');
    expect(frame()).toBe(null);
    expect(await manager.loadScene('a', {})).toEqual({ kind: 'aborted' });
  });
});

// spec: docs/specs/game/engine/scene-management.md#versions-on-every-transition
describe('fillVersions', () => {
  test('fills the engine versions only where the input has none', () => {
    expect(fillVersions({ map: 'x' }, ENGINE_VERSIONS)).toEqual({
      map: 'x',
      versions: { assets: 'a1', client: 'c1', sim: null }
    });
    expect(
      fillVersions(
        { versions: { assets: 'a9', client: 'c9', sim: 's' } },
        ENGINE_VERSIONS
      )
    ).toEqual({ versions: { assets: 'a9', client: 'c9', sim: 's' } });
    expect(fillVersions('not an object', ENGINE_VERSIONS)).toBe(
      'not an object'
    );
  });
});

/** A scene disposer failure for exercising every ownership path. */
const throwOnDispose = () => {
  throw new Error('scene disposal failed');
};

test('exclusive replacement releases the previous scope after its scene throws', async () => {
  const { log, manager } = bed({
    next: { exclusive: true },
    old: { onDispose: throwOnDispose }
  });
  await manager.loadScene('old', {});
  expect((await manager.loadScene('next', {})).kind).toBe('failed');
  expect(log).toContain('old.scope.disposer');
});

test('aborted creation disposes the scene and its scope exactly once on failure', async () => {
  const started = deferred<undefined>();
  const resume = deferred<undefined>();
  const { log, manager } = bed({
    next: {},
    old: {
      /** Holds creation until this transition has been superseded. */
      create: () => {
        started.settle(undefined);
        return resume.promise;
      },
      onDispose: throwOnDispose
    }
  });
  const pending = manager.loadScene('old', {});
  await started.promise;
  await manager.loadScene('next', {});
  resume.settle(undefined);
  expect((await pending).kind).toBe('failed');
  expect(log.filter((line) => line === 'old.dispose')).toHaveLength(1);
  expect(log).toContain('old.scope.disposer');
});

test('manager disposal releases the scope even when the scene throws', async () => {
  const { log, manager } = bed({ old: { onDispose: throwOnDispose } });
  await manager.loadScene('old', {});
  expect(manager.dispose).toThrow();
  expect(log).toContain('old.scope.disposer');
  expect(manager.dispose).not.toThrow();
});

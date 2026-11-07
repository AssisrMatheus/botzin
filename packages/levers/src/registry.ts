// The lever registry (ADR 0019 Decisions 2-3): validation, `list/get/set/setMany/toJSON/diff/reset`, subscriptions and
// the `?levers=` URL. DEBUG ONLY: app code reaches this file only through `await import()` behind the debug-build gate,
// and `REGISTRY_MARKER` below is the string the production-bundle grep looks for (Decision 4.3). The registry holds no
// value of its own: every lever's current value is read from its binding, and the defaults are the schema's.
import {
  checkValue,
  type GroupSpec,
  type Lever,
  type LeverGroup,
  type LeverValue,
  type Scope,
  type SpecValue
} from './schema.ts';
import { parseLeversParam } from './url.ts';

/** A string only this module holds; a production bundle containing it has pulled the registry in. */
export const REGISTRY_MARKER = 'botzin-levers-registry';

/** What a module supplies for one lever: the read and the write. A readout has only a read. */
export type Binding<T> = {
  readonly read: () => T;
  readonly write: (value: T) => Promise<void> | void;
};

/** The bindings a group needs: one per lever, a read alone for a readout. */
export type Bindings<S extends GroupSpec> = {
  readonly [K in keyof S]: S[K] extends { readonly readout: LeverValue }
    ? Pick<Binding<SpecValue<S[K]>>, 'read'>
    : Binding<SpecValue<S[K]>>;
};

/** One `list()` row. */
export type LeverInfo = {
  readonly apply: Lever['apply'];
  readonly cite: string | undefined;
  readonly default: LeverValue;
  readonly kind: Lever['kind'];
  readonly max: number | undefined;
  readonly min: number | undefined;
  readonly options: readonly string[] | undefined;
  readonly path: string;
  readonly scope: Scope;
  readonly source: string;
  readonly step: number | undefined;
  readonly value: LeverValue;
};

/** Called after a lever's value changed through the registry. */
export type Listener = (path: string, value: LeverValue) => void;

/** What `set` and `setMany` resolve with; they never throw across `eval`. */
export type SetResult =
  | { readonly error: string }
  | {
      readonly ok: true;
      readonly values: Readonly<Record<string, LeverValue>>;
    };

type Entry = {
  readonly binding: {
    readonly read: () => LeverValue;
    readonly write?: (value: never) => Promise<void> | void;
  };
  readonly group: LeverGroup;
  readonly lever: Lever;
};

/** How long a `set` waits for the frame that shows its value before it resolves anyway. */
const FRAME_WAIT_MS = 250;

/** Creates a registry. Every option has a safe default so Bun tests need no browser. */
export const createRegistry = ({
  afterFrame = () => Promise.resolve(),
  contentAllowed = () => false,
  warn = () => undefined
}: {
  /** Resolves after the frame that shows a written value (the app passes a requestAnimationFrame wait). */
  readonly afterFrame?: () => Promise<void>;
  /** True only in a local debug match: content-scope levers are hidden and refused otherwise (Decision 5). */
  readonly contentAllowed?: () => boolean;
  /** Receives the one warning a bad `?levers=` produces. */
  readonly warn?: (message: string) => void;
} = {}) => {
  const entries = new Map<string, Entry>();
  const listeners = new Set<Listener>();
  // Writes run one at a time so a transaction's rollback never interleaves with another set. `Promise.resolve` seeds
  // the chain; nothing else here manufactures asynchrony.
  let tail: Promise<unknown> = Promise.resolve();

  /** Waits for the frame that shows the value, or `FRAME_WAIT_MS` when the page draws none (a hidden tab). */
  const frameOrTimeout = async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
      await Promise.race([
        afterFrame(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, FRAME_WAIT_MS);
        })
      ]);
    } finally {
      clearTimeout(timer);
    }
  };

  /** The entry for a path, hidden when its scope is not offered right now. */
  const visible = (path: string) => {
    const entry = entries.get(path);

    return entry !== undefined &&
      (entry.group.scope !== 'content' || contentAllowed())
      ? entry
      : undefined;
  };

  /** Every visible entry, in slot order. */
  const slots = () =>
    [...entries.values()].filter(
      (entry) => visible(entry.lever.path) !== undefined
    );

  /** The current value of an entry. */
  const read = (entry: Entry) => entry.binding.read();

  /** Validates a record against the schema: the accepted entries (slot order is applied later) and the reasons for the rest. */
  const validate = (record: Readonly<Record<string, unknown>>) => {
    const accepted: { entry: Entry; value: LeverValue }[] = [];
    const problems: string[] = [];

    for (const [path, value] of Object.entries(record)) {
      const entry = visible(path);

      if (entry === undefined) {
        problems.push(`${path}: unknown lever`);
        continue;
      }

      const checked = checkValue(entry.lever, value);

      if ('ok' in checked) {
        accepted.push({ entry, value: checked.value });
      } else {
        problems.push(checked.message);
      }
    }

    const order = [...entries.keys()];

    accepted.sort(
      (a, b) =>
        order.indexOf(a.entry.lever.path) - order.indexOf(b.entry.lever.path)
    );

    return { accepted, problems };
  };

  /** Writes accepted values in slot order as one transaction: a failing write restores the ones already written. */
  const apply = async (
    accepted: readonly { entry: Entry; value: LeverValue }[]
  ) => {
    const written: { before: LeverValue; entry: Entry }[] = [];

    try {
      for (const { entry, value } of accepted) {
        const before = read(entry);

        if (before === value) {
          continue;
        }

        await (
          entry.binding.write as (value: LeverValue) => Promise<void> | void
        )(value);
        // Only a completed write is rolled back; the one that threw is the module's to leave consistent.
        written.push({ before, entry });
      }
    } catch (error: unknown) {
      for (const { before, entry } of written.reverse()) {
        await (
          entry.binding.write as (value: LeverValue) => Promise<void> | void
        )(before);
      }

      return {
        error: `write failed, nothing changed: ${error instanceof Error ? error.message : String(error)}`
      };
    }

    for (const { entry, value } of accepted) {
      for (const listener of listeners) {
        listener(entry.lever.path, value);
      }
    }

    await frameOrTimeout();

    return {
      ok: true as const,
      values: Object.fromEntries(
        accepted.map(({ entry, value }) => [entry.lever.path, value])
      )
    };
  };

  /** Queues a transaction behind the earlier ones. */
  const queued = <T>(run: () => Promise<T>) => {
    const next = tail.then(run);

    tail = next.catch(() => undefined);

    return next;
  };

  /** All or nothing: validate every entry, then apply in slot order. */
  const setMany = (
    record: Readonly<Record<string, unknown>>
  ): Promise<SetResult> =>
    queued(async () => {
      const { accepted, problems } = validate(record);

      if (problems.length > 0) {
        return { error: problems.join('; ') };
      }

      return apply(accepted);
    });

  /** Sets one lever; the same checks and transaction as `setMany`. */
  const set = (path: string, value: unknown) => setMany({ [path]: value });

  /** Back to the source defaults: one lever, or every visible one. */
  const reset = (path?: string): Promise<SetResult> =>
    queued(async () => {
      const targets =
        path === undefined
          ? slots()
          : [visible(path)].filter((entry) => entry !== undefined);

      if (path !== undefined && targets.length === 0) {
        return { error: `${path}: unknown lever` };
      }

      return apply(
        targets
          .filter((entry) => entry.lever.kind !== 'readout')
          .map((entry) => ({ entry, value: entry.lever.default }))
      );
    });

  /** The current value, or `undefined` for an unknown path. */
  const get = (path: string) => {
    const entry = visible(path);

    return entry === undefined ? undefined : read(entry);
  };

  /** One row per visible lever, optionally one group's. */
  const list = (group?: string) =>
    slots()
      .filter((entry) => group === undefined || entry.group.name === group)
      .map(({ group: owner, lever }): LeverInfo => ({
        apply: lever.apply,
        cite: lever.cite,
        default: lever.default,
        kind: lever.kind,
        max: lever.kind === 'number' ? lever.max : undefined,
        min: lever.kind === 'number' ? lever.min : undefined,
        options: lever.kind === 'select' ? lever.options : undefined,
        path: lever.path,
        scope: owner.scope,
        source: owner.source,
        step: lever.kind === 'number' ? lever.step : undefined,
        value: get(lever.path) ?? lever.default
      }));

  /** `{ group: { lever: value } }` for every visible lever. */
  const toJSON = () => {
    const out: Record<string, Record<string, LeverValue>> = {};

    for (const entry of slots()) {
      (out[entry.group.name] ??= {})[entry.lever.name] = read(entry);
    }

    return out;
  };

  /** `{ 'group.lever': value }` for the values that differ from source: the copy-to-source payload. */
  const diff = () =>
    Object.fromEntries(
      slots()
        .filter(
          (entry) =>
            entry.lever.kind !== 'readout' &&
            read(entry) !== entry.lever.default
        )
        .map((entry) => [entry.lever.path, read(entry)])
    );

  /** Registers a group's bindings; the returned function unregisters them (the binder owns that call). */
  const bind = <S extends GroupSpec>(
    group: LeverGroup<S>,
    bindings: Bindings<S>
  ) => {
    const missing = group.levers
      .filter((lever) => !Object.hasOwn(bindings, lever.name))
      .map((lever) => lever.name);

    if (
      missing.length > 0 ||
      [...entries.values()].some((entry) => entry.group.name === group.name)
    ) {
      throw new Error(
        `${group.name}: ${missing.length > 0 ? `no binding for ${missing.join(', ')}` : 'group already bound'}`
      );
    }

    const paths = group.levers.map((lever) => {
      entries.set(lever.path, {
        binding: bindings[lever.name as keyof S],
        group,
        lever
      });

      return lever.path;
    });

    return () => {
      for (const path of paths) {
        entries.delete(path);
      }
    };
  };

  /** Applies `?levers=` once: valid entries go in as one transaction, the rest are named in one warning. */
  const applyUrl = async (search: string) => {
    const { entries: requested, problem } = parseLeversParam(search);

    if (problem !== undefined) {
      warn(problem);

      return { applied: [] as string[], ignored: [] as string[] };
    }

    const ignored: string[] = [];
    const accepted: Record<string, unknown> = {};

    for (const [path, value] of Object.entries(requested)) {
      const entry = visible(path);

      if (entry !== undefined && 'ok' in checkValue(entry.lever, value)) {
        accepted[path] = value;
      } else {
        ignored.push(path);
      }
    }

    if (ignored.length > 0) {
      warn(`levers= ignored ${ignored.join(', ')} (unknown path or bad value)`);
    }

    const result = await setMany(accepted);

    return {
      applied: 'ok' in result ? Object.keys(result.values) : [],
      ignored
    };
  };

  /** The console commands (`window.botzin.levers`). */
  const commands = { diff, get, list, reset, set, setMany, toJSON };

  return {
    applyUrl,
    bind,
    commands,
    /** Drops every binding and listener: the owner calls this on teardown. */
    dispose: () => {
      entries.clear();
      listeners.clear();
    },
    marker: REGISTRY_MARKER,
    /** Subscribes to changes; the returned function unsubscribes. */
    subscribe: (listener: Listener) => {
      listeners.add(listener);

      return () => listeners.delete(listener);
    }
  };
};

/** The command object the page exposes. */
export type LeverCommands = ReturnType<typeof createRegistry>['commands'];

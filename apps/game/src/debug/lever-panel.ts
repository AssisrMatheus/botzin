// The lever panel (ADR 0019 Decision 2.4): the one adapter between the lever registry and the three.js r186 Inspector.
// Each registered group becomes an Inspector Parameters group, each lever a control over a proxy whose setter calls the
// registry, and the registry's change events push values back into the controls, so a console `set` shows in the panel.
// The panel is a view: it stores nothing and writes no file (INV-LEVERS-001). Agents never click it (INV-LEVERS-002).
// Reached only by `await import()` behind the debug-build gate, so a production bundle holds none of it.
import type { createRegistry, LeverInfo } from '@botzin/levers/registry';
import type { ParametersGroup } from 'three/addons/inspector/tabs/Parameters.js';

import { Inspector } from 'three/addons/inspector/Inspector.js';

/** The part of the Inspector the panel needs: somewhere to create a Parameters group. */
export type PanelHost = Pick<Inspector, 'createParameters'>;

/** What every Parameters control has at run time; the Inspector's declarations leave `setValue` and `domElement` out. */
type Editor = {
  readonly domElement: HTMLElement;
  readonly name: (label: string) => unknown;
  readonly setValue: (value: boolean | number | string) => unknown;
};

/** The registry this panel views. */
type Registry = ReturnType<typeof createRegistry>;

/** The tree item behind a group, which the Inspector offers no way to remove. */
type Removable = {
  readonly parent: null | { readonly remove: (item: unknown) => unknown };
};

/** How long to wait for the match to draw its first frame before giving up on the panel. */
const CAPTURE_TIMEOUT_MS = 15_000;

const COLOUR_DIGITS = 6;

/** Does nothing, until `captureInspector` installs its restore. */
const noop = () => undefined;

/** A colour as `#rrggbb`: the picker reports a number, the registry holds text. */
const toHex = (value: unknown) =>
  typeof value === 'number'
    ? `#${value.toString(16).padStart(COLOUR_DIGITS, '0')}`
    : value;

/** Writes `text` to the clipboard; a page without the permission just does nothing. */
const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Copy is a convenience; agents read `levers.diff()` instead.
  }
};

/** Disables a read-only control's inputs: the value is shown and cannot be typed over. */
const lock = (editor: Editor) => {
  for (const input of editor.domElement.querySelectorAll(
    'input, select, button'
  )) {
    input.setAttribute('disabled', '');
  }
};

/**
 * Draws every registered group into the host and keeps the controls in step with the registry. Returns the disposer:
 * it unsubscribes and removes the groups, so nothing outlives the panel's owner.
 */
export const populate = (host: PanelHost, registry: Registry) => {
  const rows = Object.entries(
    Object.groupBy(
      registry.commands.list(),
      (info) => info.path.split('.')[0] ?? ''
    )
  );
  const editors = new Map<string, Editor>();
  const groups: ParametersGroup[] = [];
  // True while the panel pushes a registry value into a control, so the control's change event is not echoed back.
  let pushing = false;

  /** The proxy a control edits: reads the registry, and a user edit goes through `set` like a console call does. */
  const proxyOf = (info: LeverInfo) => {
    const initial = registry.commands.get(info.path) ?? info.default;
    const proxy = {
      /** The registry's current value. */
      get value() {
        return registry.commands.get(info.path) ?? initial;
      },
      /** A user edit, sent through `set` like a console call. */
      set value(next: boolean | number | string) {
        if (pushing || info.kind === 'readout') {
          return;
        }

        void registry.commands.set(info.path, toHex(next)).then((result) => {
          // A refused edit leaves the control showing a value the registry does not hold: put it back.
          if ('error' in result) {
            push(info.path);
          }
        });
      }
    };

    return proxy;
  };

  /** Draws one lever as the control its kind calls for. */
  const addControl = (group: ParametersGroup, info: LeverInfo): Editor => {
    const proxy = proxyOf(info);

    switch (info.kind) {
      case 'colour':
        return group.addColor(proxy, 'value') as unknown as Editor;
      case 'number':
        return group.add(
          proxy as { value: number },
          'value',
          info.min ?? 0,
          info.max ?? 1,
          info.step
        ) as unknown as Editor;
      case 'select':
        return group.add(
          proxy as { value: string },
          'value',
          info.options ?? []
        ) as unknown as Editor;
      default:
        return group.add(
          proxy as { value: boolean },
          'value'
        ) as unknown as Editor;
    }
  };

  /** Pushes the registry's value for a path into its control. */
  const push = (path: string) => {
    const editor = editors.get(path);
    const value = registry.commands.get(path);

    if (editor === undefined || value === undefined) {
      return;
    }

    pushing = true;

    try {
      editor.setValue(value);
    } finally {
      pushing = false;
    }
  };

  for (const [name, infos] of rows) {
    const group = host.createParameters(`Levers: ${name}`);

    groups.push(group);

    for (const info of infos ?? []) {
      const editor = addControl(group, info);

      Reflect.get(editor, 'name').call(
        editor,
        info.path.slice(name.length + 1)
      );

      if (info.kind === 'readout') {
        lock(editor);
      }

      editors.set(info.path, editor);
    }

    // The group's copy-to-source payload: its diff, as JSON (ADR 0019 Decision 2.4).
    const prefix = `${name}.`;
    const copy = {
      /** Copies this group's diff to the clipboard. */
      'copy JSON': () => {
        const entries = Object.entries(registry.commands.diff()).filter(
          ([path]) => path.startsWith(prefix)
        );

        void copyText(
          JSON.stringify(Object.fromEntries(entries), undefined, 2)
        );
      }
    };

    group.add(copy, 'copy JSON');
  }

  const unsubscribe = registry.subscribe(push);

  return () => {
    unsubscribe();

    for (const group of groups) {
      const item = group.paramList as unknown as Removable;

      item.parent?.remove(item);
    }

    editors.clear();
    groups.length = 0;
  };
};

/**
 * Finds the match's Inspector. `scenes/match/scene.ts` creates it and keeps it private, so the panel waits for the first
 * frame the renderer reports to it, as the T-124 spike did. Resolves with `undefined` after the timeout. Cancelling or
 * resolving restores the prototype.
 */
const captureInspector = (timeoutMs: number) => {
  const prototype = Inspector.prototype as {
    beginRender: (...args: unknown[]) => unknown;
  };
  const original = prototype.beginRender;
  const owned = Object.hasOwn(prototype, 'beginRender');
  /** Ends the wait and restores the Inspector's own `beginRender`. */
  let restore: () => void = noop;

  const found = new Promise<Inspector | undefined>((resolve) => {
    const timer = setTimeout(() => {
      restore();
      resolve(undefined);
    }, timeoutMs);

    /** Restores the Inspector's own `beginRender` and ends the wait. */
    restore = () => {
      clearTimeout(timer);

      if (owned) {
        prototype.beginRender = original;
      } else {
        Reflect.deleteProperty(prototype, 'beginRender');
      }

      resolve(undefined);
    };

    /** Catches the first frame and hands over the Inspector that reports it. */
    prototype.beginRender = function (this: Inspector, ...args: unknown[]) {
      // Resolve first: `restore` resolves with `undefined`, and the first resolution wins.
      resolve(this);
      restore();

      return original.apply(this, args);
    };
  });

  return {
    /** Stops the wait. */
    cancel: () => {
      restore();
    },
    found
  };
};

/**
 * Mounts the registry's groups into the match's Inspector once it draws its first frame. Returns the disposer, which
 * is safe to call at any time, including before the Inspector appears.
 */
export const mountLeverPanel = (
  registry: Registry,
  {
    onMissing,
    timeoutMs = CAPTURE_TIMEOUT_MS
  }: { onMissing: (message: string) => void; timeoutMs?: number }
) => {
  const capture = captureInspector(timeoutMs);
  let teardown: (() => void) | undefined;
  let disposed = false;

  void capture.found.then((inspector) => {
    if (disposed) {
      return;
    }

    if (inspector === undefined) {
      onMissing('no Inspector drew a frame: open ?match&debug&inspector');

      return;
    }

    teardown = populate(inspector, registry);
  });

  return () => {
    disposed = true;
    capture.cancel();
    teardown?.();
    teardown = undefined;
  };
};

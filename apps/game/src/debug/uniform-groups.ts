// T-220: which uniform buffers the renderer holds, by group name and byte size, for the restart check (MVP step 7). three.js
// counts them in `renderer.info.memory.uniformBuffers` but keeps no list (its `memoryMap` is a WeakMap), so this wraps the two
// calls that count them, `Info#createUniformBuffer` and `Info#destroyUniformBuffer`, and keeps the live bindings. A binding
// carries a `name` and a `byteLength`, so a count that grows or steps names the group that made it. Debug and dev only.

/** The part of three's `Info` that is wrapped. */
type InfoLike = {
  createUniformBuffer: (binding: never) => void;
  destroyUniformBuffer: (binding: never) => void;
};

/**
 * Starts tracking the live uniform buffers of `info`; `counts` reads them as `name:byteLength` to how many exist.
 * `dispose` puts `info`'s own methods back and forgets the buffers: the renderer outlives the scene that tracks it, so a
 * tracker left in place would stack one wrapper per scene load.
 */
export const trackUniformGroups = (info: object) => {
  const target = info as InfoLike;
  const live = new Set<object>();
  const originalCreate = target.createUniformBuffer;
  const originalDestroy = target.destroyUniformBuffer;
  const create = originalCreate.bind(target);
  const destroy = originalDestroy.bind(target);

  /** Records the binding, then lets three count it. */
  target.createUniformBuffer = (binding) => {
    live.add(binding);
    create(binding);
  };
  /** Forgets the binding, then lets three uncount it. */
  target.destroyUniformBuffer = (binding) => {
    live.delete(binding);
    destroy(binding);
  };

  return {
    /** The live uniform buffers counted by `name:byteLength`. */
    counts: () => {
      const counts: Record<string, number> = {};

      for (const binding of live) {
        const { byteLength, name } = binding as {
          byteLength?: number;
          name?: string;
        };
        // A generated group name ends in a node id that changes whenever its program is rebuilt: `UniformBuffer_36` is `UniformBuffer`.
        const key = `${(name ?? 'unnamed').replace(/_\d+$/u, '')}:${String(byteLength ?? 0)}`;

        counts[key] = (counts[key] ?? 0) + 1;
      }

      return counts;
    },
    /** Stops tracking: `info` gets its methods back, and the tracked buffers are forgotten. */
    dispose: () => {
      target.createUniformBuffer = originalCreate;
      target.destroyUniformBuffer = originalDestroy;
      live.clear();
    }
  };
};

/** The part of a three.js render object this reads. */
type RenderObjectLike = {
  readonly material?: { readonly name?: string; readonly type?: string };
  readonly object?: {
    readonly name?: string;
    readonly parent?: null | { readonly name?: string; readonly type?: string };
    readonly type?: string;
  };
};

/** The name when it is set, else the type, else a dash. */
const labelOf = (name?: string, type?: string) =>
  name === undefined || name === '' ? (type ?? '-') : name;

/**
 * The live render objects counted by `parent/object:material`, read from the renderer's own set (`renderer._objects`,
 * `RenderObjects#_renderObjects`), so a step in the object group's buffers names the mesh that made it.
 */
export const renderObjectCounts = (renderer: object) => {
  const objects = Reflect.get(renderer, '_objects') as
    undefined | { readonly _renderObjects?: ReadonlySet<RenderObjectLike> };
  const counts: Record<string, number> = {};

  for (const { material, object } of objects?._renderObjects ?? []) {
    const key = `${labelOf(object?.parent?.name, object?.parent?.type)}/${labelOf(object?.name, object?.type)}:${labelOf(material?.name, material?.type)}`;

    counts[key] = (counts[key] ?? 0) + 1;
  }

  return counts;
};

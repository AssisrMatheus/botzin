/**
 * The anchor tree derived from placements: parents, descendants, the cycle check and the DOM order native anchor
 * positioning needs (odinlite `hudLayout/anchorTree.ts`, T-407). Nothing here is stored: the tree is a fold over the
 * placements, so it cannot drift from them.
 */

import { type Placement } from './model.ts';

/** Anything placed, keyed by id. Partial, because ids arrive from saved documents and the DOM. */
export type PlacedRecord = Readonly<
  Partial<Record<string, { readonly placement: Placement }>>
>;

/** The id a placement is anchored to, or null when it is anchored to the layer. */
export const parentIdOf = (placement: Placement): null | string =>
  placement.target.kind === 'element' ? placement.target.id : null;

/** The ids anchored directly to `id`, in key order. */
export const childIdsOf = (
  placed: PlacedRecord,
  id: string
): readonly string[] =>
  Object.entries(placed).flatMap(([childId, entry]) =>
    entry !== undefined && parentIdOf(entry.placement) === id ? [childId] : []
  );

// spec: docs/specs/ui/behaviours.md#cycle-prevention
/** Every id transitively anchored to `id`, without `id` itself. */
export const descendantIdsOf = (
  placed: PlacedRecord,
  id: string
): ReadonlySet<string> => {
  const descendants = new Set<string>();
  const pending = [id];

  for (
    let current = pending.pop();
    current !== undefined;
    current = pending.pop()
  ) {
    for (const childId of childIdsOf(placed, current)) {
      if (!descendants.has(childId)) {
        descendants.add(childId);
        pending.push(childId);
      }
    }
  }

  return descendants;
};

// spec: docs/specs/ui/behaviours.md#cycle-prevention
/** Whether anchoring `id` to `targetId` keeps the tree acyclic. A cycle deadlocks layout. */
export const isAcyclicTarget = (
  placed: PlacedRecord,
  id: string,
  targetId: string
): boolean => targetId !== id && !descendantIdsOf(placed, id).has(targetId);

// spec: docs/specs/ui/behaviours.md#dom-order
/**
 * Orders the open ids so every anchor precedes what it anchors, which is the order native anchor positioning
 * accepts. The seed is the ids sorted, never the stacking order, so raising an element never moves its node (a move
 * discards the pointer capture of the drag that raised it). A cyclic record still yields every id once.
 */
export const topologicalOrder = (
  placed: PlacedRecord,
  openIds: readonly string[]
): readonly string[] => {
  const open = new Set(openIds);
  const ordered: string[] = [];
  const emitted = new Set<string>();

  /** Emits the open ancestors of one id, then the id. */
  const emit = (id: string, seen: ReadonlySet<string>): void => {
    if (emitted.has(id) || seen.has(id)) {
      return;
    }

    const entry = placed[id];
    const parentId = entry === undefined ? null : parentIdOf(entry.placement);

    if (parentId !== null && open.has(parentId)) {
      emit(parentId, new Set([...seen, id]));
    }

    if (!emitted.has(id)) {
      emitted.add(id);
      ordered.push(id);
    }
  };

  for (const id of [...open].sort()) {
    emit(id, new Set());
  }

  return ordered;
};

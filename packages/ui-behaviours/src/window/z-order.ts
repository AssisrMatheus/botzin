/**
 * Stacking: the open ids bottom to top, and the `z-index` each one gets (odinlite `hudLayout/layoutReducer.ts`
 * `FOCUS`, windows-and-anchors section 9, T-407). Stacking is `z-index` only; the DOM order belongs to the anchor
 * tree (`../anchor/tree.ts` `topologicalOrder`).
 */

// spec: docs/specs/ui/behaviours.md#z-order-and-focus
/** Moves `id` to the top of the stack. The same array comes back when `id` is already on top or not open. */
export const raise = (
  stack: readonly string[],
  id: string
): readonly string[] =>
  !stack.includes(id) || stack.at(-1) === id
    ? stack
    : [...stack.filter((open) => open !== id), id];

// spec: docs/specs/ui/behaviours.md#z-order-and-focus
/** Puts `id` on top, opening it when absent. */
export const pushTop = (
  stack: readonly string[],
  id: string
): readonly string[] =>
  stack.at(-1) === id ? stack : [...stack.filter((open) => open !== id), id];

// spec: docs/specs/ui/behaviours.md#z-order-and-focus
/** Removes `id` from the stack. The same array comes back when it was not open. */
export const removeFromStack = (
  stack: readonly string[],
  id: string
): readonly string[] =>
  stack.includes(id) ? stack.filter((open) => open !== id) : stack;

// spec: docs/specs/ui/behaviours.md#z-order-and-focus
/** The `z-index` of `id`: `base` plus its stack position, or undefined when it is not open. */
export const zIndexOf = (
  stack: readonly string[],
  id: string,
  base = 1
): number | undefined => {
  const index = stack.indexOf(id);

  return index === -1 ? undefined : base + index;
};

/** Whether `id` is the top of the stack (the focused window). */
export const isTop = (stack: readonly string[], id: string): boolean =>
  stack.at(-1) === id;

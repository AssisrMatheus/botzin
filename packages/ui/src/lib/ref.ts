// spec: docs/specs/ui/components.md#anatomy-of-a-component
// A part rendered through ui-sdk's `render` prop receives the part's ref with its other props; a block that also needs
// the element passes both through this one callback.

/**
 * Hands an element to a ref received from ui-sdk (a callback, or an array of callbacks) and to the block's own setter.
 * @param received the `ref` from the part's props, if any
 * @param own the block's setter
 * @returns one ref callback
 */
export const forwardRef =
  <T extends Element>(received: unknown, own: (element: T) => void) =>
  (element: T): void => {
    own(element);
    const refs: readonly unknown[] = Array.isArray(received)
      ? received
      : [received];
    for (const ref of refs) {
      if (typeof ref === 'function') (ref as (element: T) => void)(element);
    }
  };

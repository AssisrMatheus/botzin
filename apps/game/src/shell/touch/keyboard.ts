// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
// The on-screen keyboard on a touch-only menu (design `work/mobile-touch/design.md` section 4 row 6). The visual
// viewport shrinks when the keyboard opens; the part of the layout viewport it hides is written as `--touch-keyboard`
// on the stage (the width-fit scroller ends above it, `touch.css`), and a focused text field is scrolled to the
// centre of what stays visible. Listeners only: nothing runs between viewport changes, and a value is written only
// when it changes.

/** Input types that open no keyboard: buttons, toggles, pickers and the range slider. */
const NO_KEYBOARD_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit'
]);

/** The height, in whole CSS pixels, of the layout viewport's bottom that the visual viewport no longer shows. */
export const keyboardInset = (
  layoutHeight: number,
  visualHeight: number,
  visualOffsetTop: number
) => Math.max(0, Math.round(layoutHeight - visualHeight - visualOffsetTop));

/** Whether an element takes typed text, so focusing it opens the on-screen keyboard. */
export const isTextEntry = (
  element: EventTarget | null
): element is HTMLElement => {
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLInputElement)
    return !element.readOnly && !NO_KEYBOARD_INPUTS.has(element.type);
  if (!(element instanceof HTMLElement)) return false;
  const editable = element.getAttribute('contenteditable');
  return editable !== null && editable !== 'false';
};

/**
 * Watches the visual viewport for the on-screen keyboard while a stage is mounted: keeps `--touch-keyboard` on the
 * stage current and scrolls a focused text field inside the stage to the centre of the visible area once the
 * keyboard has opened. Returns the function that removes every listener and the property.
 */
export const watchKeyboard = (stage: HTMLElement): (() => void) => {
  const view = stage.ownerDocument.defaultView;
  const viewport = view?.visualViewport;
  if (!view || !viewport) return () => undefined;
  let inset = 0;
  /** The focused text field waiting for the keyboard to open, or null. */
  let pending: HTMLElement | null = null;

  /** Centres the pending field in what the keyboard leaves visible. */
  const reveal = () => {
    if (!pending || inset === 0) return;
    pending.scrollIntoView({ behavior: 'auto', block: 'center' });
    pending = null;
  };

  /** Rewrites the inset when the visual viewport changes, then reveals a field waiting for it. */
  const onViewport = () => {
    const next = keyboardInset(
      view.innerHeight,
      viewport.height,
      viewport.offsetTop
    );
    if (next !== inset) {
      inset = next;
      stage.style.setProperty('--touch-keyboard', `${String(next)}px`);
    }
    reveal();
  };

  /** Remembers a focused text field; reveals it at once if the keyboard is already up. */
  const onFocusIn = (event: FocusEvent) => {
    const target = event.target;
    if (!isTextEntry(target)) return;
    pending = target;
    reveal();
  };

  /** Forgets the field when focus leaves it. */
  const onFocusOut = () => {
    pending = null;
  };

  viewport.addEventListener('resize', onViewport);
  viewport.addEventListener('scroll', onViewport);
  stage.addEventListener('focusin', onFocusIn);
  stage.addEventListener('focusout', onFocusOut);
  onViewport();

  return () => {
    viewport.removeEventListener('resize', onViewport);
    viewport.removeEventListener('scroll', onViewport);
    stage.removeEventListener('focusin', onFocusIn);
    stage.removeEventListener('focusout', onFocusOut);
    stage.style.removeProperty('--touch-keyboard');
    pending = null;
  };
};

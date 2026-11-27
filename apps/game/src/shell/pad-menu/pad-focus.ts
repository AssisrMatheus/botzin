// spec: docs/specs/ui/gamepad.md#spatial-navigation
// Gamepad focus navigation over the DOM the Classic menu already renders (design `work/mobile-touch/gamepad-design.md`
// section 4). It moves real DOM focus, so Enter, screen readers and ui-sdk keep working, and it acts only on a pad
// edge: candidates and their rects are collected on a navigation press, never per frame. The scope is the last open
// dialog (`[aria-modal]`, `[role=dialog]`, `[data-pad-scope]`, an open select list); focus cannot leave it, and each
// scope remembers its last focus so closing a child scope returns there.
import { flush } from 'solid-js';

import {
  NAV_DOWN,
  NAV_UP,
  type NavDirection,
  pickFocus,
  topLeft
} from './pad-nav.ts';

/** The elements that open a focus scope; the last one open in document order is the scope. */
export const PAD_SCOPES =
  '[aria-modal="true"], [role="dialog"], [role="alertdialog"], dialog[open], [data-pad-scope], [data-slot="select-content"][data-open]';

/** What a pad can focus inside a scope. */
const CANDIDATES =
  'button, [role="button"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="slider"], [role="listbox"], a[href], input:not([type="hidden"]), textarea, select, [tabindex]:not([tabindex="-1"])';

/** Inside an open select list, its options are the candidates. */
const OPTIONS = '[role="option"]';

/** A control that is there but cannot act. */
const DISABLED = ':disabled, [aria-disabled="true"], [data-pad-skip]';

/** The focus manager's actions, one per pad intent. */
export type PadFocus = {
  /** A: clicks the focused control, or opens the keyboard on a text field. Returns the control. */
  readonly activate: () => HTMLElement | null;
  /** B: clicks the scope's Back control, else sends Escape to a modal scope. Returns the control it acted on. */
  readonly back: () => Element | null;
  /** The focused control inside the scope, or null. */
  readonly focused: () => HTMLElement | null;
  /**
   * D-pad or left stick: a slider or a list takes the arrow key when it changes something; otherwise focus moves.
   * @param direction where to
   * @returns whether anything changed
   */
  readonly move: (direction: NavDirection) => boolean;
  /**
   * LT / RT: PageDown / PageUp to a slider, else scrolls the focused control's list by a page.
   * @param delta -1 (LT) or 1 (RT)
   * @returns whether anything changed
   */
  readonly page: (delta: -1 | 1) => boolean;
  /** The current scope: the last open dialog, else the stage. */
  readonly scope: () => Element | null;
  /**
   * The list the right stick scrolls: the focused control's nearest scrollable ancestor, else the scope's first one.
   * Resolve it on a focus change and keep it; the stick then writes only its `scrollTop`.
   * @returns the scroller, or null
   */
  readonly scroller: () => HTMLElement | null;
  /**
   * Gives the scope its first focus, or repairs a stale one. Call on a screen, overlay or mode change.
   * @param fresh true on a new screen: its stamp or pressed tab wins over a focus that stayed (the top bar)
   * @returns the focused control
   */
  readonly sync: (fresh?: boolean) => HTMLElement | null;
  /**
   * LB / RB: clicks the previous or next tab of the scope.
   * @param delta -1 or 1
   * @returns the tab clicked, or null
   */
  readonly tab: (delta: -1 | 1) => HTMLElement | null;
};

/** What the focus manager needs from its page. */
export type PadFocusOptions = {
  /** The document (a test passes its own). */
  readonly document?: Document;
  /**
   * The first focus of a scope with no remembered focus: a stamp the shell knows (the menu's first card, the room's
   * Ready). Return null to fall back to `[data-pad-initial]`, a pressed tab, then the top-left control.
   */
  readonly initial?: (scope: Element) => Element | null;
  /** Called when a pad presses A on a text field: the on-screen keyboard opens for it. */
  readonly openKeyboard: (
    field: HTMLInputElement | HTMLTextAreaElement
  ) => void;
  /** Measures an element (a test injects rects; the DOM has none without layout). */
  readonly rect?: (element: Element) => PadRect;
  /** The menu stage: the scope when no dialog is open. */
  readonly root: () => HTMLElement | null;
};

/** A rectangle in CSS pixels. */
export type PadRect = {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
};

/**
 * Whether an element is a text field the on-screen keyboard types into.
 * @param element the element
 * @returns true for editable text inputs and text areas
 */
export const isTextField = (
  element: Element | null
): element is HTMLInputElement | HTMLTextAreaElement => {
  if (element === null) return false;
  if (element.tagName === 'TEXTAREA')
    return !(element as HTMLTextAreaElement).readOnly;
  if (element.tagName !== 'INPUT') return false;
  const input = element as HTMLInputElement;
  return (
    !input.readOnly &&
    [
      '',
      'email',
      'number',
      'password',
      'search',
      'tel',
      'text',
      'url'
    ].includes(input.type)
  );
};

/**
 * Sends one synthetic key press (down and up) to an element; the input mode ignores it (untrusted).
 * @param target the element
 * @param key the key
 * @returns whether a handler took the key down (`preventDefault`)
 */
export const sendKey = (target: Element, key: string): boolean => {
  const down = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    key
  });
  target.dispatchEvent(down);
  target.dispatchEvent(
    new KeyboardEvent('keyup', { bubbles: true, cancelable: true, key })
  );
  return down.defaultPrevented;
};

/** The arrow key of each direction. */
const ARROWS = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] as const;

/**
 * Makes the focus manager of one menu stage.
 * @param options the page hooks
 * @returns the pad actions
 */
export function createPadFocus(options: PadFocusOptions): PadFocus {
  const doc = options.document ?? document;
  const measure =
    options.rect ??
    ((element: Element): PadRect => element.getBoundingClientRect());
  /** Each scope's last focus, restored when a child scope closes. */
  const remembered = new WeakMap<Element, HTMLElement>();
  /** The rects of one navigation step, grown on demand and reused. */
  let rects = new Float32Array(64 * 4);
  /** A control focus was sent to while it could not take it; the next sync lands there. */
  let pending: HTMLElement | null = null;
  /** The candidates of one navigation step, reused. */
  const candidates: HTMLElement[] = [];

  /**
   * Whether an element can be seen and acted on.
   * @param element the element
   * @returns false for disabled, inert, hidden and empty controls
   */
  const usable = (element: Element): element is HTMLElement => {
    if (!(element instanceof HTMLElement) || !element.isConnected) return false;
    if (element.matches(DISABLED)) return false;
    if (element.closest('[inert], [aria-hidden="true"]')) return false;
    if (
      typeof element.checkVisibility === 'function' &&
      options.rect === undefined &&
      !element.checkVisibility({ visibilityProperty: true })
    )
      return false;
    const box = measure(element);
    return box.right - box.left > 0 && box.bottom - box.top > 0;
  };

  /**
   * The current scope: the last usable open dialog in document order, else the stage.
   * @returns the scope element
   */
  const scope = (): Element | null => {
    const open = doc.querySelectorAll(PAD_SCOPES);
    for (let index = open.length - 1; index >= 0; index -= 1) {
      const element = open[index];
      if (
        element &&
        element.isConnected &&
        !element.closest('[inert]') &&
        (() => {
          const box = measure(element);
          return box.right - box.left > 0 && box.bottom - box.top > 0;
        })()
      )
        return element;
    }
    return options.root();
  };

  /**
   * Fills `candidates` and `rects` with the usable controls of a scope.
   * @param within the scope
   * @returns how many there are
   */
  const collect = (within: Element): number => {
    candidates.length = 0;
    const selector = within.matches('[data-slot="select-content"]')
      ? OPTIONS
      : CANDIDATES;
    for (const element of within.querySelectorAll(selector)) {
      // A control inside a nested scope belongs to that scope, not this one.
      const owner = element.parentElement?.closest(PAD_SCOPES);
      if (owner && owner !== within && within.contains(owner)) continue;
      if (usable(element)) candidates.push(element);
    }
    if (rects.length < candidates.length * 4)
      rects = new Float32Array(candidates.length * 8);
    for (const [index, element] of candidates.entries()) {
      const box = measure(element);
      rects[index * 4] = box.left;
      rects[index * 4 + 1] = box.top;
      rects[index * 4 + 2] = box.right;
      rects[index * 4 + 3] = box.bottom;
    }
    return candidates.length;
  };

  /**
   * Whether an element is a usable candidate of a scope.
   * @param element the element
   * @param within the scope
   * @returns true when focus may stay or land there
   */
  const valid = (
    element: Element | null,
    within: Element
  ): element is HTMLElement =>
    element !== null &&
    within.contains(element) &&
    element !== within &&
    usable(element) &&
    element.matches(
      within.matches('[data-slot="select-content"]') ? OPTIONS : CANDIDATES
    );

  /**
   * Scrolls the nearest scrollable ancestor (inside the scope) so the element is in view; the frame never scrolls.
   * @param element the element
   * @param within the scope
   */
  const reveal = (element: HTMLElement, within: Element) => {
    const scroller = scrollerOf(element, within);
    if (!scroller) return;
    const box = measure(element);
    const view = measure(scroller);
    if (box.top < view.top) scroller.scrollTop -= view.top - box.top;
    else if (box.bottom > view.bottom)
      scroller.scrollTop += box.bottom - view.bottom;
  };

  /**
   * Focuses an element without scrolling the page, remembering it for its scope.
   * @param element the element
   * @param within its scope
   * @returns the element
   */
  const land = (element: HTMLElement, within: Element) => {
    if (doc.activeElement !== element) element.focus({ preventScroll: true });
    // A control the menu disabled for a moment (a pending room request) refuses focus: take it on the next sync.
    pending = doc.activeElement === element ? null : element;
    remembered.set(within, element);
    reveal(element, within);
    return element;
  };

  /**
   * The first focus of a scope: remembered, current, the shell's stamp, `[data-pad-initial]`, a pressed tab, top-left.
   * On a new screen (`fresh`) the stamps and the pressed tab come before the remembered and current focus, so a control
   * that stays across screens (the top bar) does not keep focus from the new screen's own first control.
   * @param within the scope
   * @param fresh whether the screen just changed
   * @returns the element to focus, or null
   */
  const first = (within: Element, fresh = false): HTMLElement | null => {
    const kept = remembered.get(within) ?? null;
    const active = doc.activeElement;
    if (!fresh) {
      if (valid(kept, within)) return kept;
      if (valid(active, within)) return active;
    }
    const stamped = options.initial?.(within) ?? null;
    if (stamped) {
      const inside = valid(stamped, within)
        ? stamped
        : firstInside(stamped, within);
      if (inside) return inside;
    }
    for (const stamp of within.querySelectorAll('[data-pad-initial]')) {
      const inside = valid(stamp, within) ? stamp : firstInside(stamp, within);
      if (inside) return inside;
    }
    for (const tab of within.querySelectorAll(
      '[data-pad-tab][aria-pressed="true"], [role="tab"][aria-selected="true"]'
    ))
      if (valid(tab, within)) return tab;
    if (valid(active, within)) return active;
    if (valid(kept, within)) return kept;
    const count = collect(within);
    return candidates[topLeft(rects, count)] ?? null;
  };

  /**
   * The first usable candidate inside a stamped wrapper.
   * @param stamp the wrapper
   * @param within the scope
   * @returns the candidate, or null
   */
  const firstInside = (stamp: Element, within: Element): HTMLElement | null => {
    for (const element of stamp.querySelectorAll(CANDIDATES))
      if (valid(element, within)) return element;
    return null;
  };

  /**
   * The focused control of the scope, repaired by the first-focus rule when focus is stale or outside.
   * @param fresh whether the screen just changed: the first-focus rule runs even when focus is valid
   * @returns the control and its scope
   */
  const current = (fresh = false): null | readonly [HTMLElement, Element] => {
    const within = scope();
    if (!within) return null;
    const active = doc.activeElement;
    if (pending && valid(pending, within)) {
      const late = pending;
      pending = null;
      return [land(late, within), within];
    }
    if (fresh) {
      const next = first(within, true);
      return next ? [land(next, within), within] : null;
    }
    if (valid(active, within)) {
      remembered.set(within, active);
      return [active, within];
    }
    const next = first(within);
    return next ? [land(next, within), within] : null;
  };

  /**
   * A comparable reading of what a key changed on a slider or a list.
   * @param element the control
   * @returns its value, active option or selected row
   */
  const reading = (element: Element) =>
    (element instanceof HTMLInputElement ? element.value : '') +
    '|' +
    (element.getAttribute('aria-valuenow') ?? '') +
    '|' +
    (element.getAttribute('aria-valuetext') ?? '') +
    '|' +
    (element.getAttribute('aria-activedescendant') ?? '') +
    '|' +
    String(
      [
        ...element.querySelectorAll(
          '[aria-selected="true"], [data-selected], [data-highlighted]'
        )
      ].map((row) => [...(row.parentElement?.children ?? [])].indexOf(row))
    );

  /**
   * The arrow key a slider or a list takes in a direction, or undefined when the control is not one or the axis is not its.
   * @param element the focused control
   * @param direction the move
   * @returns the key
   */
  const ownKey = (element: Element, direction: NavDirection) => {
    const vertical = direction === NAV_UP || direction === NAV_DOWN;
    const role = element.getAttribute('role');
    if (role === 'slider') {
      const orientation = element.getAttribute('aria-orientation');
      return (orientation === 'vertical') === vertical
        ? ARROWS[direction]
        : undefined;
    }
    if (role === 'listbox' && vertical) return ARROWS[direction];
    return undefined;
  };

  return {
    /**
     * A: clicks the focused control, or opens the keyboard on a text field.
     * @returns the control
     */
    activate() {
      const found = current();
      if (!found) return null;
      const [element] = found;
      if (isTextField(element)) {
        options.openKeyboard(element);
        return element;
      }
      element.click();
      flush();
      return element;
    },
    /**
     * B: the scope's Back control, else Escape to a modal scope.
     * @returns the control acted on
     */
    back() {
      const within = scope();
      if (!within) return null;
      for (const control of within.querySelectorAll('[data-pad-back]')) {
        const target = valid(control, within)
          ? control
          : firstInside(control, within);
        if (target) {
          target.click();
          flush();
          return target;
        }
      }
      if (within === options.root()) return null;
      const target = valid(doc.activeElement, within)
        ? doc.activeElement
        : within;
      sendKey(target, 'Escape');
      flush();
      return target;
    },
    /**
     * The focused control inside the scope.
     * @returns it, or null
     */
    focused() {
      const within = scope();
      const active = doc.activeElement;
      return within && valid(active, within) ? active : null;
    },
    /**
     * A slider or a list takes the arrow key while it changes something; otherwise focus moves.
     * @param direction where to
     * @returns whether anything changed
     */
    move(direction) {
      const found = current();
      if (!found) return false;
      const [element, within] = found;
      const key = ownKey(element, direction);
      if (key) {
        const before = reading(element);
        sendKey(element, key);
        flush();
        if (reading(element) !== before) return true;
      }
      const count = collect(within);
      const origin = candidates.indexOf(element);
      const next = candidates[pickFocus(rects, count, origin, direction)];
      if (!next) return false;
      land(next, within);
      return true;
    },
    /**
     * PageUp / PageDown to a slider, else one page of the focused control's list.
     * @param delta -1 (LT) or 1 (RT)
     * @returns whether anything changed
     */
    page(delta) {
      const found = current();
      if (!found) return false;
      const [element, within] = found;
      if (element.getAttribute('role') === 'slider') {
        const before = reading(element);
        sendKey(element, delta > 0 ? 'PageUp' : 'PageDown');
        flush();
        return reading(element) !== before;
      }
      const scroller = scrollerOf(element, within) ?? firstScroller(within);
      if (!scroller) return false;
      const before = scroller.scrollTop;
      scroller.scrollTop += delta * scroller.clientHeight * 0.9;
      return scroller.scrollTop !== before;
    },
    scope,
    /**
     * The list the right stick scrolls.
     * @returns the scroller, or null
     */
    scroller() {
      const found = current();
      if (!found) return null;
      const [element, within] = found;
      return scrollerOf(element, within) ?? firstScroller(within);
    },
    /**
     * Places the scope's first focus, or repairs a stale one.
     * @param fresh whether the screen just changed
     * @returns the focused control
     */
    sync(fresh) {
      return current(fresh)?.[0] ?? null;
    },
    /**
     * Clicks the previous or next tab of the scope and focuses it.
     * @param delta -1 or 1
     * @returns the tab, or null
     */
    tab(delta) {
      const within = scope();
      if (!within) return null;
      const tabs = [
        ...within.querySelectorAll('[role="tab"], [data-pad-tab]')
      ].filter((tab): tab is HTMLElement => valid(tab, within));
      if (tabs.length === 0) return null;
      let index = tabs.findIndex(
        (tab) =>
          tab.getAttribute('aria-selected') === 'true' ||
          tab.getAttribute('aria-pressed') === 'true'
      );
      if (index < 0) index = delta > 0 ? -1 : tabs.length;
      const next = tabs[Math.max(0, Math.min(tabs.length - 1, index + delta))];
      if (!next || next === tabs[index]) return null;
      const target = tabs.indexOf(next);
      next.click();
      flush();
      // A tab bar may render again on a switch: focus the tab now at the clicked place.
      const after = [
        ...within.querySelectorAll('[role="tab"], [data-pad-tab]')
      ].filter((tab): tab is HTMLElement => valid(tab, within));
      const landed = next.isConnected ? next : after[target];
      if (landed) land(landed, within);
      return landed ?? next;
    }
  };
}

/** Whether an element's own box scrolls vertically and has more to show. */
const scrolls = (element: Element) => {
  if (!(element instanceof HTMLElement)) return false;
  if (element.scrollHeight <= element.clientHeight) return false;
  const { overflowY } = getComputedStyle(element);
  return overflowY === 'auto' || overflowY === 'scroll';
};

/**
 * The nearest scrollable ancestor of an element inside a scope (the element itself included).
 * @param element the element
 * @param within the scope
 * @returns the scroller, or null
 */
const scrollerOf = (element: Element, within: Element): HTMLElement | null => {
  for (
    let node: Element | null = element;
    node && node !== within.parentElement;
    node = node.parentElement
  )
    if (scrolls(node)) return node as HTMLElement;
  return null;
};

/**
 * The first scrollable element of a scope, for a screen whose scrolling text holds no control (Help).
 * @param within the scope
 * @returns the scroller, or null
 */
const firstScroller = (within: Element): HTMLElement | null => {
  for (const element of within.querySelectorAll(
    '.classic-list, .classic-broadcast, .classic-option-levers, [role="log"], [class*="overflow-"]'
  ))
    if (scrolls(element)) return element as HTMLElement;
  return null;
};

// spec: docs/specs/ui/classic-menu.md#touch-only-small-screens
// Hover tooltips for touch (design `work/mobile-touch/design.md` section 4 row 2): a finger cannot hover, so a
// 500 ms long press on a control with a `title` shows that title in a tooltip until the finger lifts. One ui-sdk hold
// (`bindHold`) on the stage serves every control under it; a mouse or pen press is ignored, so desktop keeps its
// native title tooltips. The held press does not click, so reading a tooltip never activates the control.
import { bindHold } from '@ui-sdk/core';

/** Gap, in CSS pixels, between the tooltip and the pressed control, and between the tooltip and the screen edge. */
const GAP = 8;

/** The tooltip's look: the Classic display face of the menu's readouts, from the game tokens. */
const TOOLTIP_CLASS =
  'pointer-events-none fixed z-(--game-z-popup) box-border max-w-[min(320px,calc(100vw-16px))] border border-game-display-rim bg-game-display-face px-6 py-3 font-game-body text-[12px] leading-tight text-game-fg-display shadow-game-display wrap-anywhere';

/** The nearest element with a non-empty `title` from a press target up to the stage, or null. */
export const titledAncestor = (
  target: EventTarget | null,
  stage: HTMLElement
): HTMLElement | null => {
  const titled =
    target instanceof Element ? target.closest<HTMLElement>('[title]') : null;
  return titled && stage.contains(titled) && titled.title.trim()
    ? titled
    : null;
};

/**
 * The tooltip's left and top in CSS pixels: centred above the control, below it when there is no room above, and
 * kept `GAP` pixels inside the viewport.
 */
export const tooltipPosition = (
  control: Readonly<
    Pick<DOMRect, 'bottom' | 'height' | 'left' | 'top' | 'width'>
  >,
  tooltip: Readonly<{ height: number; width: number }>,
  viewport: Readonly<{ height: number; width: number }>
) => {
  const centred = control.left + control.width / 2 - tooltip.width / 2;
  const left = Math.min(
    Math.max(GAP, centred),
    Math.max(GAP, viewport.width - GAP - tooltip.width)
  );
  const above = control.top - GAP - tooltip.height;
  const top =
    above >= GAP
      ? above
      : Math.min(
          control.bottom + GAP,
          Math.max(GAP, viewport.height - GAP - tooltip.height)
        );
  return { left, top };
};

/**
 * Shows a control's `title` in a tooltip while a finger holds it for 500 ms, and hides it when the press ends.
 * Returns the function that removes the hold and the tooltip.
 */
export const watchLongPressTitles = (stage: HTMLElement): (() => void) => {
  const doc = stage.ownerDocument;
  const view = doc.defaultView;
  /** The control under the current press, from its `pointerdown`. */
  let control: HTMLElement | null = null;
  /** The one tooltip element, created on the first hold and reused. */
  let tooltip: HTMLElement | null = null;

  /** Places the tooltip with the control's title beside it. */
  const show = (target: HTMLElement) => {
    if (!tooltip) {
      tooltip = doc.createElement('div');
      tooltip.className = TOOLTIP_CLASS;
      tooltip.setAttribute('role', 'tooltip');
      tooltip.dataset.touchTooltip = '';
    }
    tooltip.textContent = target.title.trim();
    tooltip.style.left = '0px';
    tooltip.style.top = '0px';
    tooltip.hidden = false;
    stage.append(tooltip);
    const { left, top } = tooltipPosition(
      target.getBoundingClientRect(),
      tooltip.getBoundingClientRect(),
      { height: view?.innerHeight ?? 0, width: view?.innerWidth ?? 0 }
    );
    tooltip.style.left = `${String(left)}px`;
    tooltip.style.top = `${String(top)}px`;
  };

  /** Hides the tooltip. */
  const hide = () => {
    control = null;
    if (tooltip) tooltip.hidden = true;
  };

  const unbind = bindHold(stage, {
    delay: 500,
    keys: [],
    /** Hides the tooltip when the press ends, released or cancelled. */
    onEnd: hide,
    /** Shows the pressed control's title once the press is held. */
    onHold: () => {
      if (control) show(control);
    },
    /** Takes only a finger press on a titled control; every other press is left alone. */
    onPress: ({ event, input }) => {
      control = input === 'touch' ? titledAncestor(event.target, stage) : null;
      return control !== null;
    }
  });

  return () => {
    unbind();
    tooltip?.remove();
    tooltip = null;
    control = null;
  };
};

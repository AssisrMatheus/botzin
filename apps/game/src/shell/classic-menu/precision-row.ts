import type { MenuControl } from './layout.ts';

/** The command the Precision arrows send; `auxiliary.tsx` steps `precision` with kind 2, like `OptMiscSetMouse`. */
export const PRECISION_COMMAND = 'OptMiscSetPrecision';
/** Name of the port-only caption control. */
export const PRECISION_LABEL = 'PrecisionLabel';
/** Name of the port-only meter control. */
export const PRECISION_METER = 'precision';

/** Vertical distance between the original Sensitivity row and the port's Precision row. */
const ROW_OFFSET = 40;

/** One port-only control placed inside Miscpanel. `x` and `y` are panel-relative, like the original declarations. */
const control = (
  panel: MenuControl,
  index: number,
  name: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
  fields: Record<string, string>
): MenuControl => ({
  fields: { ...fields, extent: `${String(width)} ${String(height)}` },
  height,
  id: `optionsMenuGui.gui:precision-${name}`,
  left: panel.left + x,
  line: 0,
  name,
  parent: index,
  top: panel.top + y,
  type,
  visible: panel.visible,
  width
});

/**
 * Appends the port-only Precision row below Sensitivity in `Miscpanel`. The geometry mirrors
 * `optionsMenuGui.gui:675-720` (arrows at x 404 and 736, meter at x 429 and 302 wide) shifted down 40 units; the
 * caption occupies the slot of the painted SENSITIVITY label (x 262, 130 wide).
 */
// spec: docs/specs/ui/classic-menu.md#control-layout
export function withPrecisionRow(
  controls: readonly MenuControl[]
): readonly MenuControl[] {
  const index = controls.findIndex((c) => c.name === 'Miscpanel');
  const panel = controls[index];
  if (!panel) return controls;
  /** One dec or inc arrow of the row. */
  const arrow = (name: string, x: number, direction: 0 | 1) =>
    control(
      panel,
      index,
      name,
      'GuiBitmapButtonCtrl',
      x,
      69 + ROW_OFFSET,
      20,
      20,
      {
        bitmap: `./menu/options/${direction === 0 ? 'dec' : 'inc'}`,
        buttonType: 'PushButton',
        command: `${PRECISION_COMMAND}(${String(direction)});`
      }
    );
  return [
    ...controls,
    control(
      panel,
      index,
      PRECISION_LABEL,
      'GuiTextCtrl',
      262,
      69 + ROW_OFFSET,
      130,
      20,
      {}
    ),
    arrow('PrecisionDec', 404, 0),
    control(
      panel,
      index,
      PRECISION_METER,
      'GuiProgressCtrl',
      429,
      71 + ROW_OFFSET,
      302,
      16,
      {
        profile: 'GuiGLProgressProfile'
      }
    ),
    arrow('PrecisionInc', 736, 1)
  ];
}

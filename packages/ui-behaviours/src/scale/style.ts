/**
 * The attributes a scale layer renders with (odinlite `Hud/index.tsx` root style, T-408): `--ui-scale` (the effective
 * scale, which `scale.css` turns into `zoom` and compensated viewport units), `--ui-user-scale` (the multiplier, for
 * any component that wants it) and `data-ui-scaled` once the scale is known, which is what lets the layer stay hidden
 * until then (no layout shift on first paint).
 */

/** The attributes of a scale layer, to spread on it. */
export type ScaleAttrs = {
  readonly 'data-ui-scale-layer': '';
  readonly 'data-ui-scaled': '' | undefined;
  readonly style: {
    readonly '--ui-scale'?: string;
    readonly '--ui-user-scale'?: string;
  };
};

// spec: docs/specs/ui/behaviours.md#output-of-the-scale
/** The attributes of a scale layer. An undefined scale (not measured yet) writes no variables and no `data-ui-scaled`. */
export const scaleAttrs = (
  scale: number | undefined,
  user: number
): ScaleAttrs =>
  scale === undefined
    ? { 'data-ui-scale-layer': '', 'data-ui-scaled': undefined, style: {} }
    : {
        'data-ui-scale-layer': '',
        'data-ui-scaled': '',
        style: { '--ui-scale': String(scale), '--ui-user-scale': String(user) }
      };

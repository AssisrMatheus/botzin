// The resolve and resolution setup as data (T-456): what the resolved Anti-aliasing, Target resolution, Dynamic
// resolution, Resample sharpness, Limit fps and Target fps settings ask the frame for. The scene pass's sample count,
// the anti-aliasing or temporal resolve in the `resolve` slot, the spatial upscale, the RCAS amount, the render-scale
// mode and the frame cap. Pure data: it imports no three.js, so Bun tests run it without a GPU. `features/resolve.ts`
// builds the nodes, `pipeline.ts` applies the setup, `resolution-controller.ts` moves the scale in Auto mode.
// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456

/** The anti-aliasing stage: none (MSAA alone or nothing), a post filter, or a temporal resolve. */
export type AaKind = 'fxaa' | 'none' | 'smaa' | 'taau' | 'traa';

/** The three render-scale modes (dynamic-resolution.md, "Modes"). */
export type RenderScaleMode = 'auto' | 'fixed' | 'off';

/** What one resolved settings mix asks of the resolve and the render size. */
export type ResolveSetup = {
  readonly kind: AaKind;
  /** Whether the frame rate is capped at `targetFps` (`frame.limitFps`). */
  readonly limitFps: boolean;
  /** The scene pass's MSAA sample count (`render.msaaSamples`); 0 for the temporal family. */
  readonly msaaSamples: number;
  /** The scale the scene renders at in `fixed` mode, and the step Auto starts from (`render.scale`, 0.5 to 1). */
  readonly scale: number;
  readonly scaleMode: RenderScaleMode;
  /** RCAS amount, 0 (none) to 1 (strongest): RCAS's own linear constant (`aa.sharpness`). Live. */
  readonly sharpness: number;
  /** The frame rate Auto holds and the cap holds (`frame.targetFps`). */
  readonly targetFps: number;
  /** The spatial upscale after an anti-aliased scene pass (`aa.upscale`). */
  readonly upscale: 'fsr1' | 'none';
};

/** Classic: four samples in the scene pass, no stage, output size, no cap (today's frame). */
export const CLASSIC_RESOLVE: ResolveSetup = {
  kind: 'none',
  limitFps: false,
  msaaSamples: 4,
  scale: 1,
  scaleMode: 'off',
  sharpness: 0,
  targetFps: 60,
  upscale: 'none'
};

/** The lowest render scale: beyond 2x per axis the 32-phase jitter is too short (temporal-aa.md, "Pitfalls"). */
export const MIN_RENDER_SCALE = 0.5;

/** Whether a kind is the temporal family (temporal-aa.md, "Modes"); other features read this, never the kind. */
export const isTemporal = (kind: AaKind) => kind === 'taau' || kind === 'traa';

/** Reads a number parameter, or `fallback`. */
const numberOf = (
  params: Readonly<Record<string, unknown>>,
  key: string,
  fallback: number
) => {
  const value = params[key];

  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
};

/** Reads `aa.kind`. */
const kindOf = (value: unknown): AaKind =>
  value === 'fxaa' || value === 'smaa' || value === 'taau' || value === 'traa'
    ? value
    : 'none';

/**
 * Reads the setup from a resolver's parameters (`ResolvedSettings.params`, after its rules: TRAA below output size is
 * already TAAU there, `traa-with-dynamic-resolution` and `traa-with-render-scale`).
 */
// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
export const resolveSetupOf = (
  params: Readonly<Record<string, unknown>>
): ResolveSetup => {
  const dynamic = params['dynamicResolution.enabled'] === true;
  const scale = Math.min(
    1,
    Math.max(MIN_RENDER_SCALE, numberOf(params, 'render.scale', 1))
  );
  const scaleMode: RenderScaleMode = dynamic
    ? 'auto'
    : scale < 1
      ? 'fixed'
      : 'off';
  const kind = kindOf(params['aa.kind']);
  const temporal = isTemporal(kind);

  return {
    kind,
    limitFps: params['frame.limitFps'] === true,
    // A temporal kind has 0 samples in its level file (quality-tiers.md, the level-file facts); held here too, since
    // TRAA with MSAA draws the raw jittered frame (temporal-aa.md, "Pitfalls").
    msaaSamples: temporal
      ? 0
      : Math.max(0, Math.round(numberOf(params, 'render.msaaSamples', 4))),
    scale: scaleMode === 'off' ? 1 : scale,
    scaleMode,
    sharpness: Math.min(1, Math.max(0, numberOf(params, 'aa.sharpness', 0))),
    targetFps: Math.max(1, numberOf(params, 'frame.targetFps', 60)),
    upscale: params['aa.upscale'] === 'fsr1' && !temporal ? 'fsr1' : 'none'
  };
};

/** The part of a setup that changes the node graph (a `rebuild`); everything else is applied live. */
export const graphKeyOf = (setup: ResolveSetup) =>
  `${setup.kind}|${String(setup.msaaSamples)}|${setup.upscale}`;

/** Whether the setup builds a stage in the `resolve` slot (Classic does not). */
export const hasResolveStage = (setup: ResolveSetup) =>
  setup.kind !== 'none' || setup.upscale !== 'none';

/** RCAS's exponent in stops (three.js r187 `SharpenNode.js:199`, `FSR1Node.js:386`: `con = exp2(-sharpness)`). */
const NO_SHARPEN_STOPS = 64;

/**
 * Converts the RCAS amount (`aa.sharpness`, RCAS's linear constant: 0 none, 1 strongest) to the stops three.js's RCAS
 * nodes take (0 strongest, larger weaker). The reference frame's constant 0.8706 is 0.2 stops
 * (research/capture-water-post-aa.md, p96).
 */
// spec: docs/modern-rendering/temporal-aa.md#as-built-t-456
export const rcasStops = (amount: number) =>
  amount <= 0 ? NO_SHARPEN_STOPS : -Math.log2(Math.min(1, amount));

/** What the user chose for the render scale, and what the renderer and the controller read (dynamic-resolution.md). */
export type RenderScaleParams = {
  /** GPU milliseconds the resolution-bound passes may take; unused while the controller is off. */
  readonly budgetMs: number;
  /** Whether the controller runs (Auto). */
  readonly controller: boolean;
  /** The scale applied while the controller is off. */
  readonly scale: number;
};

/** Share of the frame interval the resolution-bound passes may use (dynamic-resolution.md, "Controller"). */
export const BUDGET_SHARE = 0.85;

/** Resolves the render-scale mode; `refreshHz` is the display's measured refresh rate, which caps the target. */
// spec: docs/modern-rendering/dynamic-resolution.md#modes-owner-2026-11-17
export const resolveRenderScale = (
  choice: Pick<ResolveSetup, 'scale' | 'scaleMode' | 'targetFps'>,
  refreshHz: number
): RenderScaleParams => {
  const fps = Math.min(
    choice.targetFps,
    refreshHz > 0 ? refreshHz : choice.targetFps
  );
  const budgetMs = (BUDGET_SHARE * 1000) / fps;

  if (choice.scaleMode === 'auto')
    return { budgetMs, controller: true, scale: 1 };

  return {
    budgetMs,
    controller: false,
    scale:
      choice.scaleMode === 'off'
        ? 1
        : Math.min(1, Math.max(MIN_RENDER_SCALE, choice.scale))
  };
};

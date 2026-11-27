// spec: docs/specs/ui/classic-menu.md#options-access
import type { SettingValue } from '@botzin/graphics-presets/settings';

import { Button } from '@botzin/ui/button';
import { Display } from '@botzin/ui/display';
import { Panel } from '@botzin/ui/panel';
import { GameRoot } from '@botzin/ui/root';
import { Portal } from '@solidjs/web';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch
} from 'solid-js';

import { m } from '../../../__generated__/paraglide/messages.js';
import { getLocale } from '../../../__generated__/paraglide/runtime.js';
import { HotkeysProvider } from '../shortcuts/HotkeysProvider.tsx';
import { localizedMissionName } from './menu-values.ts';
import { graphicsSettingLabel } from './option-levers.ts';

/** Per-map timing and FPS summary returned by the graphics benchmark. */
export type BenchmarkMapResult = {
  readonly fps: number;
  readonly frames: readonly number[];
  readonly low01: number;
  readonly low1: number;
  readonly map: string;
};

/** Completed benchmark outcome with picked settings and per-map FPS records. */
export type BenchmarkResult = {
  readonly maps: readonly BenchmarkMapResult[];
  readonly settings: Readonly<Record<string, SettingValue>>;
};

/** Overlay lifecycle state driven from user launch to completion or error. */
export type BenchmarkState =
  | {
      readonly map?: string;
      readonly phase: 'running';
      readonly trial: number;
    }
  | { readonly message: string; readonly phase: 'error' }
  | { readonly phase: 'idle' };

/** Runner signature shared with `run-graphics-benchmark.ts` and test doubles. */
export type GraphicsBenchmarkRunner = (
  iframe: HTMLIFrameElement,
  onProgress: (map: string, trial: number) => void,
  signal: AbortSignal
) => Promise<BenchmarkResult>;

const CHART_WIDTH = 480;
const CHART_HEIGHT = 140;
const CHART_PAD_LEFT = 42;
const CHART_PAD_RIGHT = 12;
const CHART_PAD_TOP = 12;
const CHART_PAD_BOTTOM = 20;
const CHART_PLOT_WIDTH = CHART_WIDTH - CHART_PAD_LEFT - CHART_PAD_RIGHT;
const CHART_PLOT_HEIGHT = CHART_HEIGHT - CHART_PAD_TOP - CHART_PAD_BOTTOM;
const MAX_GRAPH_POINTS = 180;
const Y_TICK_STEP = 30;
const MIN_Y_MAX = 60;

const QUALITY_LABELS: Readonly<Partial<Record<string, () => string>>> = {
  classic: m.menu_quality_classic,
  high: m.menu_quality_high,
  low: m.menu_quality_low,
  medium: m.menu_quality_medium,
  ultra: m.menu_quality_ultra
};

/** Formats a numeric FPS reading cleanly for stats and accessible labels. */
const formatFps = (value: number) =>
  Number.isFinite(value) ? value.toFixed(1) : '0.0';

/** Resolves a map stem to its localized display name, falling back to the stem. */
const benchmarkMapLabel = (map: string) =>
  localizedMissionName(map, getLocale() === 'pt-BR' ? 'br' : 'en');

/** Resolves a picked graphics setting value to its localized label. */
export const benchmarkSettingValueLabel = (value: SettingValue) => {
  if (typeof value === 'boolean') {
    return value ? m.menu_benchmark_on() : m.menu_benchmark_off();
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
  return Object.hasOwn(QUALITY_LABELS, value)
    ? (QUALITY_LABELS[value]?.() ?? value)
    : value;
};

/** Formats elapsed wall-clock milliseconds as m:ss. */
const formatElapsed = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60))}:${String(total % 60).padStart(2, '0')}`;
};

/** Centered Classic dialog over the visible match: progress, spinner, elapsed time and notice. */
function RunningDialog(props: {
  readonly map: string | undefined;
  readonly trial: number;
}) {
  const [elapsed, setElapsed] = createSignal('0:00');

  // Wall clock from the moment the run view mounts; the timer ends with it.
  onSettled(() => {
    const start = performance.now();
    const id = setInterval(() => {
      setElapsed(formatElapsed(performance.now() - start));
    }, 1000);
    return () => {
      clearInterval(id);
    };
  });

  return (
    <div class="pointer-events-none fixed inset-0 grid place-items-center p-16">
      <Panel
        role="dialog"
        aria-labelledby="benchmark-running-heading"
        aria-describedby="benchmark-running-notice"
        class="pointer-events-auto flex max-h-full w-[min(94vw,680px)] flex-col gap-12 overflow-auto border-2 border-game-frame-line p-12 shadow-game-display"
      >
        <Display
          face="deep"
          class="flex flex-col items-center gap-14 px-20 py-24 text-center sm:py-32"
        >
          <h1
            id="benchmark-running-heading"
            class="m-0 font-game-menu-value text-[clamp(18px,3.2vw,26px)] font-normal tracking-[0.6px] text-game-fg-inverse uppercase"
          >
            {m.menu_benchmark_running_title()}
          </h1>
          <span
            aria-hidden="true"
            class="block size-32 rounded-full border-4 border-game-display-rim border-t-game-fg-accent motion-safe:animate-spin motion-reduce:animate-none"
          />
          <p
            role="status"
            class="m-0 text-[clamp(15px,2.6vw,18px)] font-bold text-game-fg-accent"
          >
            {props.map
              ? m.menu_benchmark_progress({
                  map: benchmarkMapLabel(props.map),
                  trial: String(props.trial)
                })
              : m.menu_benchmark_preparing()}
          </p>
          <p class="m-0 text-[12px] tabular-nums text-game-fg-display-dim">
            {m.menu_benchmark_elapsed_label()}{' '}
            <time
              role="timer"
              aria-label={m.menu_benchmark_elapsed_label()}
              class="font-bold text-game-fg-inverse"
            >
              {elapsed()}
            </time>
          </p>
          <p
            id="benchmark-running-notice"
            class="m-0 max-w-480 text-[14px] leading-[1.45] font-normal text-game-fg-inverse"
          >
            {m.menu_benchmark_notice()}
          </p>
        </Display>
      </Panel>
    </div>
  );
}

/** Converts raw frame times in milliseconds into downsampled FPS graph coordinates. */
const buildFpsGraph = (
  frames: readonly number[],
  avgFps: number,
  low1Fps: number
) => {
  const fpsSamples: number[] = [];
  for (const ms of frames) {
    if (Number.isFinite(ms) && ms > 0) fpsSamples.push(1000 / ms);
  }
  if (fpsSamples.length === 0) return null;

  let points: number[];
  if (fpsSamples.length <= MAX_GRAPH_POINTS) {
    points = fpsSamples;
  } else {
    points = [];
    const bucketSize = fpsSamples.length / MAX_GRAPH_POINTS;
    for (let index = 0; index < MAX_GRAPH_POINTS; index += 1) {
      const start = Math.floor(index * bucketSize);
      const end = Math.max(start + 1, Math.floor((index + 1) * bucketSize));
      let sum = 0;
      for (let i = start; i < end; i += 1) sum += fpsSamples[i] ?? 0;
      points.push(sum / (end - start));
    }
  }

  let peak = Math.max(avgFps, low1Fps, 1);
  for (const sample of points) {
    if (sample > peak) peak = sample;
  }
  const yMax = Math.max(MIN_Y_MAX, Math.ceil(peak / Y_TICK_STEP) * Y_TICK_STEP);

  /** Projects an FPS reading onto the SVG plot's vertical coordinate. */
  const yOf = (fps: number) => {
    const clamped = Math.max(0, Math.min(yMax, fps));
    return CHART_PAD_TOP + CHART_PLOT_HEIGHT * (1 - clamped / yMax);
  };

  const coords = points.map((fps, index) => {
    const x =
      points.length === 1
        ? CHART_PAD_LEFT + CHART_PLOT_WIDTH / 2
        : CHART_PAD_LEFT + (index / (points.length - 1)) * CHART_PLOT_WIDTH;
    return `${x.toFixed(1)},${yOf(fps).toFixed(1)}`;
  });

  const baselineY = (CHART_PAD_TOP + CHART_PLOT_HEIGHT).toFixed(1);
  const firstX = CHART_PAD_LEFT.toFixed(1);
  const lastX = (CHART_PAD_LEFT + CHART_PLOT_WIDTH).toFixed(1);
  const linePoints =
    points.length === 1
      ? `${firstX},${yOf(points[0] ?? 0).toFixed(1)} ${lastX},${yOf(points[0] ?? 0).toFixed(1)}`
      : coords.join(' ');
  const areaPoints = `${firstX},${baselineY} ${linePoints} ${lastX},${baselineY}`;

  return {
    areaPoints,
    avgY: yOf(avgFps),
    linePoints,
    low1Y: yOf(low1Fps),
    sampleCount: fpsSamples.length,
    ticks: [
      { label: String(yMax), y: yOf(yMax) },
      { label: String(Math.round(yMax / 2)), y: yOf(yMax / 2) },
      { label: '0', y: yOf(0) }
    ]
  };
};

/** Presents the completed run over the restored menu and keeps focus inside until dismissal. */
export function BenchmarkResultsOverlay(props: {
  readonly onBack: () => void;
  readonly result: BenchmarkResult;
}) {
  let dialog: HTMLDialogElement | undefined;
  onSettled(() => {
    if (dialog?.showModal) {
      const modal = dialog;
      modal.showModal();
      return () => {
        modal.close();
      };
    }
    dialog?.setAttribute('open', '');
    return undefined;
  });
  return (
    <Portal>
      <GameRoot>
        <dialog
          ref={(element) => {
            dialog = element;
          }}
          aria-labelledby="benchmark-results-heading"
          onCancel={(event) => {
            event.preventDefault();
            props.onBack();
          }}
          class="fixed inset-0 m-auto max-h-none w-[min(1120px,94vw)] max-w-none overflow-visible border-0 bg-transparent p-0 font-game-heading backdrop:bg-game-bg-scrim"
        >
          <HotkeysProvider exclusive scope="graphics-benchmark">
            <Panel class="flex max-h-[92dvh] flex-col gap-10 overflow-hidden border border-game-frame-line p-10 shadow-game-display sm:p-16">
              <header class="flex shrink-0 flex-wrap items-center justify-between gap-12 px-8 py-6">
                <div>
                  <h1
                    id="benchmark-results-heading"
                    class="m-0 font-game-menu-value text-[24px] font-normal text-game-fg-default uppercase sm:text-[30px]"
                  >
                    {m.menu_benchmark_results_title()}
                  </h1>
                  <p class="mt-6 mb-0 text-[14px] font-normal text-game-fg-default">
                    {m.menu_benchmark_applied()}
                  </p>
                </div>
                <Button onClick={props.onBack}>
                  {m.menu_benchmark_back()}
                </Button>
              </header>

              <Display
                face="lobby"
                class="min-h-0 overflow-y-auto overscroll-contain p-16 sm:p-24"
              >
                <div class="grid items-start gap-16 sm:gap-20 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                  <section aria-labelledby="benchmark-maps-heading">
                    <h2
                      id="benchmark-maps-heading"
                      class="mt-0 mb-10 font-game-menu-value text-[18px] font-normal text-game-fg-display uppercase"
                    >
                      {m.menu_benchmark_maps_heading()}
                    </h2>
                    <div class="grid gap-16">
                      <For
                        each={props.result.maps}
                        keyed={(entry) => entry.map}
                      >
                        {(entry) => (
                          <article class="border-2 border-game-display-rim bg-game-display-face-deep/35 p-14 [border-style:inset] sm:p-16">
                            <div class="mb-12 flex flex-wrap items-baseline justify-between gap-8">
                              <h3 class="m-0 text-[17px] font-bold text-game-fg-display">
                                {benchmarkMapLabel(entry().map)}
                              </h3>
                              <dl class="m-0 flex flex-wrap gap-x-16 gap-y-4 text-[14px] tabular-nums">
                                <div class="flex gap-4">
                                  <dt class="text-game-fg-display-dim">
                                    {m.menu_benchmark_avg()}
                                  </dt>
                                  <dd class="m-0 font-bold text-game-fg-display">
                                    {m.menu_benchmark_fps_unit({
                                      value: formatFps(entry().fps)
                                    })}
                                  </dd>
                                </div>
                                <div class="flex gap-4">
                                  <dt class="text-game-fg-display-dim">
                                    {m.menu_benchmark_low1()}
                                  </dt>
                                  <dd class="m-0 font-bold text-game-fg-display">
                                    {m.menu_benchmark_fps_unit({
                                      value: formatFps(entry().low1)
                                    })}
                                  </dd>
                                </div>
                                <div class="flex gap-4">
                                  <dt class="text-game-fg-display-dim">
                                    {m.menu_benchmark_low01()}
                                  </dt>
                                  <dd class="m-0 font-bold text-game-fg-display">
                                    {m.menu_benchmark_fps_unit({
                                      value: formatFps(entry().low01)
                                    })}
                                  </dd>
                                </div>
                              </dl>
                            </div>
                            <FpsGraph entry={entry()} />
                          </article>
                        )}
                      </For>
                    </div>
                  </section>

                  <section aria-labelledby="benchmark-settings-heading">
                    <h2
                      id="benchmark-settings-heading"
                      class="mt-0 mb-10 font-game-menu-value text-[18px] font-normal text-game-fg-display uppercase"
                    >
                      {m.menu_benchmark_settings_heading()}
                    </h2>
                    <dl class="m-0 grid grid-cols-[repeat(auto-fill,minmax(min(100%,220px),1fr))] gap-x-20 gap-y-8 border-2 border-game-display-rim bg-game-display-face-deep/35 p-14 text-[14px] [border-style:inset] sm:p-16 lg:grid-cols-1">
                      <For
                        each={Object.entries(props.result.settings)}
                        keyed={([id]) => id}
                      >
                        {(entry) => (
                          <div class="flex items-baseline justify-between gap-12 border-b border-game-display-rim/30 pb-4">
                            <dt class="text-game-fg-display-dim">
                              {graphicsSettingLabel(entry()[0])}
                            </dt>
                            <dd class="m-0 font-bold text-game-fg-display tabular-nums">
                              {benchmarkSettingValueLabel(entry()[1])}
                            </dd>
                          </div>
                        )}
                      </For>
                    </dl>
                  </section>
                </div>
              </Display>
            </Panel>
          </HotkeysProvider>
        </dialog>
      </GameRoot>
    </Portal>
  );
}

/** Full-viewport overlay hosting the inert benchmark match iframe and error view. */
export function GraphicsBenchmarkOverlay(props: {
  readonly onBack: () => void;
  readonly onFrameRef: (frame: HTMLIFrameElement) => void;
  readonly state: BenchmarkState;
}) {
  let backButton: HTMLButtonElement | undefined;

  createEffect(
    () => props.state.phase,
    (phase) => {
      if (phase === 'error') {
        backButton?.focus();
      }
    }
  );

  return (
    <Show when={props.state.phase !== 'idle'}>
      <Portal>
        <GameRoot class="fixed inset-0 z-50 flex flex-col overflow-hidden bg-game-bg-backdrop-deep font-game-heading text-game-fg-display">
          <Switch>
            <Match when={props.state.phase === 'running'}>
              <div class="relative size-full">
                <iframe
                  ref={(element) => {
                    props.onFrameRef(element);
                  }}
                  class="pointer-events-none block size-full border-0 bg-game-bg-backdrop-deep"
                  inert
                  tabindex={-1}
                  title={m.menu_benchmark_frame()}
                />
                <RunningDialog
                  map={
                    props.state.phase === 'running'
                      ? props.state.map
                      : undefined
                  }
                  trial={
                    props.state.phase === 'running' ? props.state.trial : 0
                  }
                />
              </div>
            </Match>
            <Match
              when={
                props.state.phase === 'error' ? props.state.message : undefined
              }
            >
              {(errorMessage) => (
                <HotkeysProvider exclusive scope="graphics-benchmark">
                  <div
                    role="alertdialog"
                    aria-modal="true"
                    aria-labelledby="benchmark-error-heading"
                    class="grid size-full place-items-center p-24"
                  >
                    <div class="flex w-full max-w-440 flex-col gap-12 border-2 border-game-display-rim bg-linear-[105deg,var(--game-color-display-face),var(--game-color-display-face-lobby)] p-20 text-center shadow-game-display [border-style:ridge]">
                      <h1
                        id="benchmark-error-heading"
                        class="m-0 font-game-menu-value text-[18px] font-normal text-game-fg-accent uppercase"
                      >
                        {m.menu_benchmark_error_title()}
                      </h1>
                      <p class="m-0 text-[13px] leading-[1.4] wrap-anywhere text-game-fg-display">
                        {errorMessage()}
                      </p>
                      <div class="mt-4 flex justify-center">
                        <Button
                          ref={(element) => {
                            backButton = element;
                          }}
                          size="sm"
                          onClick={props.onBack}
                        >
                          {m.menu_benchmark_back()}
                        </Button>
                      </div>
                    </div>
                  </div>
                </HotkeysProvider>
              )}
            </Match>
          </Switch>
        </GameRoot>
      </Portal>
    </Show>
  );
}

/** Draws an accessible SVG frame-rate chart for one benchmarked map. */
function FpsGraph(props: { readonly entry: BenchmarkMapResult }) {
  /** Resolves the localized display name for this chart's map. */
  const mapName = () => benchmarkMapLabel(props.entry.map);
  const graph = createMemo(() =>
    buildFpsGraph(props.entry.frames, props.entry.fps, props.entry.low1)
  );
  /** Summarizes the map's FPS curve for screen readers and SVG title text. */
  const ariaLabel = () =>
    m.menu_benchmark_chart_label({
      fps: formatFps(props.entry.fps),
      low01: formatFps(props.entry.low01),
      low1: formatFps(props.entry.low1),
      map: mapName(),
      samples: String(graph()?.sampleCount ?? 0)
    });

  return (
    <Show
      when={graph()}
      fallback={
        <p class="m-0 py-8 text-[12px] text-game-fg-display-dim">
          {m.menu_benchmark_no_samples()}
        </p>
      }
    >
      {(data) => (
        <figure class="m-0">
          <svg
            role="img"
            aria-label={ariaLabel()}
            class="block h-auto min-h-140 w-full rounded-[2px] border-2 border-game-display-rim bg-game-bg-backdrop-deep [border-style:inset]"
            viewBox={`0 0 ${String(CHART_WIDTH)} ${String(CHART_HEIGHT)}`}
          >
            <title>{ariaLabel()}</title>
            <For each={data().ticks} keyed={(tick) => tick.label}>
              {(tick) => (
                <g>
                  <line
                    x1={CHART_PAD_LEFT}
                    x2={CHART_WIDTH - CHART_PAD_RIGHT}
                    y1={tick().y}
                    y2={tick().y}
                    stroke="var(--game-color-display-rim)"
                    stroke-opacity="0.45"
                    stroke-width="1"
                  />
                  <text
                    x={CHART_PAD_LEFT - 6}
                    y={tick().y + 3}
                    text-anchor="end"
                    fill="var(--game-color-fg-inverse)"
                    font-size="12"
                  >
                    {tick().label}
                  </text>
                </g>
              )}
            </For>
            <polygon
              points={data().areaPoints}
              fill="var(--game-color-fg-accent)"
              fill-opacity="0.18"
            />
            <line
              x1={CHART_PAD_LEFT}
              x2={CHART_WIDTH - CHART_PAD_RIGHT}
              y1={data().avgY}
              y2={data().avgY}
              stroke="var(--game-color-charge-high)"
              stroke-dasharray="4 3"
              stroke-width="1.25"
            />
            <line
              x1={CHART_PAD_LEFT}
              x2={CHART_WIDTH - CHART_PAD_RIGHT}
              y1={data().low1Y}
              y2={data().low1Y}
              stroke="var(--game-color-charge-low)"
              stroke-dasharray="2 3"
              stroke-width="1.25"
            />
            <polyline
              fill="none"
              points={data().linePoints}
              stroke="var(--game-color-fg-accent)"
              stroke-linejoin="round"
              stroke-width="2.25"
            />
          </svg>
        </figure>
      )}
    </Show>
  );
}

// spec: docs/specs/ui/classic-menu.md#control-layout
import { Button } from '@botzin/ui/button';
import { menuPart, SettingsGroups } from '@botzin/ui/menu';
import { FitLabel } from '@botzin/ui/text';
import { createMemo, createSignal, flush, onCleanup, Show } from 'solid-js';

import type { OptionLeverControl, optionLeverGroups } from './option-levers.ts';

import { m } from '../../../__generated__/paraglide/messages.js';
import { resetClassicVideoSettings } from '../../engine/player-graphics.ts';
import { HotkeysProvider } from '../shortcuts/HotkeysProvider.tsx';
import {
  type BenchmarkResult,
  type BenchmarkState,
  GraphicsBenchmarkOverlay,
  type GraphicsBenchmarkRunner
} from './GraphicsBenchmark.tsx';
import { placeMenuControls } from './layout.ts';
import { MenuControls } from './MenuControls.tsx';
import { runGraphicsBenchmark } from './run-graphics-benchmark.ts';
import { SettingField } from './SettingField.tsx';

type LeverValue = OptionLeverControl['value'];
const VIDEO_TAB = 0;

/** Adds the configured groups to the same Options screen used by the menu and match overlay. */
export function ClassicOptions(props: {
  readonly artRoot: Parameters<typeof MenuControls>[0]['artRoot'];
  readonly bindings: Parameters<typeof MenuControls>[0]['bindings'];
  /** The page renders on the WebGL 2 fallback: the Video tab says so and lists no look setting (ADR 0066). */
  readonly classicOnly?: boolean;
  readonly layouts: Parameters<typeof MenuControls>[0]['layouts'];
  readonly onResults: (result: BenchmarkResult) => void;
  readonly readLevers: typeof optionLeverGroups;
  readonly runBenchmark?: GraphicsBenchmarkRunner;
  readonly tab: number;
  readonly writeLever: (
    id: string,
    value: LeverValue
  ) => boolean | Promise<boolean>;
}) {
  const [showLevers, setShowLevers] = createSignal(false);
  const [revision, setRevision] = createSignal(0);
  const [rejectedTab, setRejectedTab] = createSignal<number>();
  const [benchmark, setBenchmark] = createSignal<BenchmarkState>({
    phase: 'idle'
  });
  let benchmarkFrame: HTMLIFrameElement | undefined;
  let benchmarkAbort: AbortController | undefined;
  let alive = true;
  /** Reads the mounted benchmark iframe after flushing the overlay into the DOM. */
  const readBenchmarkFrame = () => benchmarkFrame;
  onCleanup(() => {
    alive = false;
    benchmarkAbort?.abort(
      new DOMException('Benchmark cancelled', 'AbortError')
    );
    benchmarkAbort = undefined;
  });
  const groups = createMemo(() => {
    revision();
    return props
      .readLevers(props.tab)
      .filter((group) => group.controls.length > 0);
  });
  /** Empty tabs always display their original controls. */
  const expanded = () => showLevers() && groups().length > 0;
  const bindings = createMemo(
    () =>
      ({
        ...props.bindings,
        /** Keeps the tab navigation and footer available while the second view occupies the blue display. */
        shown(control, tree) {
          // The authored header ends at y=228. The display's content starts below its title at y=272.
          return (
            props.bindings.shown(control, tree) &&
            (!expanded() || control.top < 272 || control.top >= 569)
          );
        }
      }) satisfies typeof props.bindings
  );
  /** Reads the whole tab after a write, since a setting can change another setting's value or choices. */
  const apply = async (id: string, value: LeverValue) => {
    const tab = props.tab;
    setRejectedTab(undefined);
    try {
      if (!(await props.writeLever(id, value))) setRejectedTab(tab);
    } catch {
      setRejectedTab(tab);
    } finally {
      setRevision((previous) => previous + 1);
    }
  };
  /** Starts the asynchronous write from a native field event. */
  const write = (id: string, value: LeverValue) => {
    void apply(id, value);
  };
  /** Mounts the isolated benchmark frame and starts the run directly from the user's click. */
  const startBenchmark = () => {
    if (benchmark().phase !== 'idle') return;
    const controller = new AbortController();
    benchmarkAbort = controller;
    benchmarkFrame = undefined;
    setBenchmark({ phase: 'running', trial: 0 });
    flush();
    const frame = readBenchmarkFrame();
    if (!frame) {
      benchmarkAbort = undefined;
      setBenchmark({
        message: m.menu_benchmark_error_unknown(),
        phase: 'error'
      });
      return;
    }
    const runner = props.runBenchmark ?? runGraphicsBenchmark;
    /** Executes the benchmark and transitions to results or error when still mounted. */
    const execute = async () => {
      try {
        const result = await runner(
          frame,
          (map, trial) => {
            if (!alive || controller.signal.aborted) return;
            setBenchmark({ map, phase: 'running', trial });
          },
          controller.signal
        );
        if (!alive || controller.signal.aborted) return;
        benchmarkAbort = undefined;
        exitBenchmark();
        props.onResults(result);
      } catch (error: unknown) {
        if (!alive || controller.signal.aborted) return;
        benchmarkAbort = undefined;
        const message =
          error instanceof Error && error.message === 'WebGPU device lost'
            ? m.menu_benchmark_error_device_lost()
            : m.menu_benchmark_error_unknown();
        setBenchmark({ message, phase: 'error' });
      }
    };
    void execute();
  };
  /** Returns through the same Back action as the original Options screen. */
  const exitBenchmark = () => {
    benchmarkAbort?.abort(
      new DOMException('Benchmark cancelled', 'AbortError')
    );
    benchmarkAbort = undefined;
    setBenchmark({ phase: 'idle' });
    const back = placeMenuControls(props.layouts, 'optionsMenuGui.gui').find(
      (control) => control.fields.command === 'closeOptionsMenu();'
    );
    if (back) props.bindings.activate(back);
  };
  return (
    <>
      <MenuControls
        artRoot={props.artRoot}
        bindings={bindings()}
        file="optionsMenuGui.gui"
        layouts={props.layouts}
      />
      <Show when={groups().length > 0}>
        <div class={menuPart({ part: 'optionSwitch' })}>
          <Button
            class={menuPart({ part: 'button' })}
            aria-pressed={expanded() ? 'true' : 'false'}
            onClick={() => {
              setRevision((previous) => previous + 1);
              setRejectedTab(undefined);
              setShowLevers(!showLevers());
            }}
          >
            <FitLabel text={m.menu_options_additional()} />
          </Button>
        </div>
      </Show>
      <Show when={expanded()}>
        <HotkeysProvider exclusive scope="classic-options">
          <Show when={props.tab + 1} keyed>
            <SettingsGroups
              label={m.menu_options_additional()}
              message={
                rejectedTab() === props.tab
                  ? m.menu_error()
                  : props.tab === VIDEO_TAB && props.classicOnly === true
                    ? m.menu_video_classic_only()
                    : undefined
              }
              groups={groups()}
              Field={(field) => (
                <SettingField control={field.row} write={write} />
              )}
            />
          </Show>
        </HotkeysProvider>
        <Show when={props.tab === VIDEO_TAB}>
          <div class="pointer-events-auto absolute top-569 left-223 grid h-19 w-378 grid-cols-2 gap-6">
            <Button
              class={menuPart({ part: 'button' })}
              disabled={benchmark().phase !== 'idle'}
              onClick={startBenchmark}
            >
              <FitLabel text={m.menu_benchmark_launch()} />
            </Button>
            <Show when={props.classicOnly !== true}>
              <Button
                class={menuPart({ part: 'button' })}
                disabled={benchmark().phase !== 'idle'}
                onClick={() => {
                  setRejectedTab(
                    resetClassicVideoSettings() ? undefined : VIDEO_TAB
                  );
                  setRevision((previous) => previous + 1);
                }}
              >
                <FitLabel text={m.menu_options_classic_settings()} />
              </Button>
            </Show>
          </div>
        </Show>
      </Show>
      <GraphicsBenchmarkOverlay
        state={benchmark()}
        onFrameRef={(frame) => {
          benchmarkFrame = frame;
        }}
        onBack={exitBenchmark}
      />
    </>
  );
}

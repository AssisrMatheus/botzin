// spec: docs/specs/ui/classic-menu.md#options-access
import { flush, render, screen, setupUser } from '@botzin/ui-testing/render';
import { expect, test } from 'bun:test';
import { createSignal, Show } from 'solid-js';

import { setLocale } from '../../../__generated__/paraglide/runtime.js';
import { ClassicOptions } from './ClassicOptions.tsx';
import {
  type BenchmarkResult,
  BenchmarkResultsOverlay,
  type GraphicsBenchmarkRunner
} from './GraphicsBenchmark.tsx';
import { type MenuLayouts } from './layout.ts';
import { type MenuBindings } from './MenuControls.tsx';

const layouts: MenuLayouts = {
  'optionsMenuGui.gui': [
    {
      fields: { extent: '20 20', position: '404 442' },
      line: 1,
      name: 'tickv',
      parent: null,
      type: 'GuiCheckBoxCtrl'
    },
    {
      fields: {
        command: 'closeOptionsMenu();',
        extent: '67 19',
        position: '630 569'
      },
      line: 2,
      name: 'Back',
      parent: null,
      type: 'GuiBitmapButtonCtrl'
    }
  ]
};

const bindings = {
  /** The fixture controls do not dispatch menu actions. */
  activate: () => undefined,
  /** Every fixture control is enabled. */
  active: () => true,
  /** The fixture has no editable text controls. */
  change: () => undefined,
  /** The fixture checkboxes start unchecked. */
  checked: () => false,
  /** The fixture supplies no dynamic content. */
  content: () => null,
  /** Both fixture controls are visible in the default view. */
  shown: () => true,
  /** The fixture controls have no dynamic text. */
  text: () => ''
} satisfies MenuBindings;

/** Builds a minimal video-tab lever list so expanded Video renders. */
const videoLevers: Parameters<typeof ClassicOptions>[0]['readLevers'] = (
  tab
) =>
  tab === 0 || tab === 3
    ? [
        {
          controls: [
            {
              choices: ['low', 'high'],
              id: 'graphics.shadowQuality',
              kind: 'enum',
              label: 'Shadow quality',
              value: 'low'
            }
          ],
          name: tab === 0 ? 'World quality' : 'Camera'
        }
      ]
    : [];

/** Creates a controllable promise for driving benchmark states step by step. */
const deferredResult = () => {
  let resolve!: (value: BenchmarkResult) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<BenchmarkResult>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
};

test('shows the benchmark launch button only in expanded Video, mounts an inert match iframe with guidance, and renders accessible results back to menu', async () => {
  const user = setupUser();
  const [tab, setTab] = createSignal(0);
  const run = deferredResult();
  let receivedFrame: HTMLIFrameElement | undefined;
  let receivedSignal: AbortSignal | undefined;
  let reportProgress: ((map: string, trial: number) => void) | undefined;
  const [result, setResult] = createSignal<BenchmarkResult>();
  let leverReads = 0;
  let returned = false;

  /** Captures the mounted iframe and abort signal for assertions. */
  const runner: GraphicsBenchmarkRunner = (iframe, onProgress, signal) => {
    receivedFrame = iframe;
    reportProgress = onProgress;
    receivedSignal = signal;
    return run.promise;
  };

  const view = render(() => (
    <>
      <Show when={!result()}>
        <ClassicOptions
          artRoot="/menu"
          onResults={setResult}
          bindings={{
            ...bindings,
            /** Records the original Options Back command. */
            activate(control) {
              returned = control.fields.command === 'closeOptionsMenu();';
            }
          }}
          layouts={layouts}
          tab={tab()}
          readLevers={(selected) => {
            leverReads += 1;
            return videoLevers(selected);
          }}
          writeLever={() => true}
          runBenchmark={runner}
        />
      </Show>
      <Show when={result()}>
        {(value) => (
          <BenchmarkResultsOverlay
            result={value()}
            onBack={() => {
              setResult(undefined);
            }}
          />
        )}
      </Show>
    </>
  ));

  try {
    // Hidden before expanding Video.
    expect(screen.queryByRole('button', { name: 'Run benchmark' })).toBeNull();

    await user.click(view.getByRole('button', { name: 'More settings' }));
    const launch = view.getByRole('button', { name: 'Run benchmark' });
    expect(launch).toBeInTheDocument();
    const readsBeforeReset = leverReads;
    await user.click(view.getByRole('button', { name: 'Classic settings' }));
    expect(leverReads).toBeGreaterThan(readsBeforeReset);
    expect(receivedFrame).toBeUndefined();

    // Hidden on non-Video tabs even while expanded.
    setTab(3);
    flush();
    expect(screen.queryByRole('button', { name: 'Run benchmark' })).toBeNull();

    setTab(0);
    flush();
    await user.click(view.getByRole('button', { name: 'Run benchmark' }));

    // Runner was invoked synchronously from the click with the mounted inert iframe.
    expect(receivedFrame).toBeInstanceOf(HTMLIFrameElement);
    expect(receivedSignal?.aborted).toBe(false);
    expect(receivedFrame).toHaveAttribute('inert');
    expect(receivedFrame).toHaveAttribute('tabindex', '-1');
    expect(receivedFrame?.className).toContain('pointer-events-none');

    // Status notice tells user not to minimize, may switch tabs/apps, sampling pauses while hidden.
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Preparing benchmark…');
    const running = screen.getByRole('dialog');
    expect(running).toHaveTextContent('Do not minimize this window');
    const clock = screen.getByRole('timer', { name: 'Elapsed' });
    expect(clock).toHaveTextContent('0:00');
    expect(status.contains(clock)).toBe(false);
    expect(running).toHaveTextContent('Sampling pauses automatically');

    reportProgress?.('world_1', 2);
    flush();
    expect(status).toHaveTextContent('Testing Brave River · Trial 2');

    run.resolve({
      maps: [
        {
          fps: 61.4,
          frames: [16.2, 16.5, 16.1, 17.0, 15.8],
          low01: 49.2,
          low1: 54.8,
          map: 'world_1'
        },
        {
          fps: 58.0,
          frames: [17.2, 17.4, 17.0],
          low01: 44.5,
          low1: 50.1,
          map: 'world_4'
        }
      ],
      settings: {
        dynamicResolution: true,
        shadowQuality: 'high',
        targetFps: 60
      }
    });
    await Promise.resolve();
    await Promise.resolve();
    flush();

    expect(returned).toBe(true);
    expect(receivedFrame?.isConnected).toBe(false);
    const dialog = screen.getByRole('dialog', { name: 'Benchmark results' });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Brave River');
    expect(dialog).toHaveTextContent('61.4 FPS');
    expect(dialog).toHaveTextContent('54.8 FPS');
    expect(dialog).toHaveTextContent('49.2 FPS');
    expect(dialog).toHaveTextContent('Vulcan World');
    expect(dialog).toHaveTextContent('58.0 FPS');

    // Accessible FPS graph per map.
    const charts = screen.getAllByRole('img');
    expect(charts).toHaveLength(2);
    expect(charts[0]).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Brave River')
    );
    expect(charts[0]).toHaveAttribute(
      'aria-label',
      expect.stringContaining('61.4 FPS')
    );

    // Picked settings labels and values.
    expect(dialog).toHaveTextContent('Dynamic resolution');
    expect(dialog).toHaveTextContent('On');
    expect(dialog).toHaveTextContent('Shadow quality');
    expect(dialog).toHaveTextContent('High');
    expect(dialog).toHaveTextContent('Target fps');
    expect(dialog).toHaveTextContent('60');

    // Back exits to menu cleanly.
    const back = screen.getByRole('button', { name: 'Back to menu' });
    await user.click(back);
    expect(returned).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    view.unmount();
  }
});

test('shows a reachable error dialog on failure, exits back to menu, and aborts cleanly on unmount', async () => {
  const user = setupUser();
  const failing = deferredResult();
  const aborting = deferredResult();
  let callCount = 0;
  let secondSignal: AbortSignal | undefined;

  /** Fails the first run and leaves the second pending until unmount aborts it. */
  const runner: GraphicsBenchmarkRunner = (_iframe, _onProgress, signal) => {
    callCount += 1;
    if (callCount === 1) return failing.promise;
    secondSignal = signal;
    return aborting.promise;
  };

  const view = render(() => (
    <ClassicOptions
      artRoot="/menu"
      bindings={bindings}
      layouts={layouts}
      tab={0}
      readLevers={videoLevers}
      writeLever={() => true}
      runBenchmark={runner}
      onResults={() => undefined}
    />
  ));

  try {
    await user.click(view.getByRole('button', { name: 'More settings' }));
    await user.click(view.getByRole('button', { name: 'Run benchmark' }));

    failing.reject(new Error('WebGPU device lost'));
    await Promise.resolve();
    await Promise.resolve();
    flush();

    const alert = screen.getByRole('alertdialog', { name: 'Benchmark failed' });
    expect(alert).toHaveTextContent('WebGPU device lost');
    await user.click(screen.getByRole('button', { name: 'Back to menu' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();

    // Second run aborted cleanly on unmount.
    await user.click(view.getByRole('button', { name: 'Run benchmark' }));
    expect(secondSignal?.aborted).toBe(false);
    view.unmount();
    expect(secondSignal?.aborted).toBe(true);
    expect(screen.queryByRole('status')).toBeNull();
  } finally {
    view.unmount();
  }
});

test('localizes benchmark controls, status, results and picked settings in Brazilian Portuguese', async () => {
  void setLocale('pt-BR', { reload: false });
  const user = setupUser();
  const run = deferredResult();
  const [result, setResult] = createSignal<BenchmarkResult>();

  const view = render(() => (
    <>
      <ClassicOptions
        artRoot="/menu"
        bindings={bindings}
        layouts={layouts}
        tab={0}
        readLevers={videoLevers}
        writeLever={() => true}
        runBenchmark={() => run.promise}
        onResults={setResult}
      />
      <Show when={result()}>
        {(value) => (
          <BenchmarkResultsOverlay
            result={value()}
            onBack={() => {
              setResult(undefined);
            }}
          />
        )}
      </Show>
    </>
  ));

  try {
    await user.click(view.getByRole('button', { name: 'Mais configurações' }));
    await user.click(view.getByRole('button', { name: 'Executar benchmark' }));

    expect(screen.getByRole('dialog')).toHaveTextContent(
      'Não minimize esta janela'
    );

    run.resolve({
      maps: [
        {
          fps: 60,
          frames: [16.67, 16.67],
          low01: 55,
          low1: 58,
          map: 'world_1'
        }
      ],
      settings: {
        dynamicResolution: false,
        shadowQuality: 'medium'
      }
    });
    await Promise.resolve();
    await Promise.resolve();
    flush();

    const dialog = screen.getByRole('dialog', {
      name: 'Resultados do benchmark'
    });
    expect(dialog).toHaveTextContent('Rio Bravo');
    expect(dialog).toHaveTextContent('Resolução dinâmica');
    expect(dialog).toHaveTextContent('Desativado');
    expect(dialog).toHaveTextContent('Sombras');
    expect(dialog).toHaveTextContent('Média');
    expect(
      screen.getByRole('button', { name: 'Voltar ao menu' })
    ).toBeInTheDocument();
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    flush();
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    view.unmount();
    void setLocale('en', { reload: false });
  }
});

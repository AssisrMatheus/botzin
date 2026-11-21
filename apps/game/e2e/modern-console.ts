// The `e2e/modern.ts` harness's console check (T-450 wave-B fix): every page's console and page errors are kept with the
// run (`<scene>/console.json`) and any console error, page error or WebGPU validation message fails the scene. three.js
// reports an uncaptured WebGPU error as a `console.error` (`WebGPURenderer: Uncaptured WebGPU GPUValidationError: ...`,
// r187 `Renderer._onError`); Chrome's own WebGPU warnings arrive as `warning` messages naming WebGPU.
// spec: docs/specs/game/scenes/validation.md#the-harness

/** One console message as `agent-browser console --json` gives it. */
export type ConsoleMessage = Readonly<{ text?: string; type?: string }>;
/** One page error as `agent-browser errors --json` gives it. */
export type PageError = Readonly<{ text?: string; url?: null | string }>;

/** A warning that names the GPU API is a problem too (Chrome's own WebGPU warnings, lost devices). */
const GPU_WARNING =
  /webgpu|gpuvalidationerror|gpuoutofmemoryerror|device (?:was )?lost/iu;

/** The prefix of the harness's step markers in the page console. */
export const MARKER = 'modern-harness:';

/** Reads the messages out of `agent-browser console --json` (an empty list on anything else). */
export const parseConsole = (json: string): ConsoleMessage[] => {
  try {
    const parsed = JSON.parse(json) as {
      data?: { messages?: ConsoleMessage[] };
    };

    return parsed.data?.messages ?? [];
  } catch {
    return [];
  }
};

/** Reads the errors out of `agent-browser errors --json` (an empty list on anything else). */
export const parseErrors = (json: string): PageError[] => {
  try {
    const parsed = JSON.parse(json) as { data?: { errors?: PageError[] } };

    return parsed.data?.errors ?? [];
  } catch {
    return [];
  }
};

/**
 * The lines that fail a run: every console `error`, every `warning` naming WebGPU or a GPU error, every page error.
 * Logs, infos and other warnings pass (they are kept in the run's `console.json`). Each problem names the last harness
 * marker before it (`[mix r+traa] error: ...`).
 */
// spec: docs/specs/game/scenes/validation.md#the-harness
export const consoleProblems = (
  messages: readonly ConsoleMessage[],
  errors: readonly PageError[]
): string[] => {
  const problems: string[] = [];
  let step = '';

  for (const message of messages) {
    const text = message.text ?? '';

    // The harness's own markers (`modern-harness: mix <name>`) name the step a later problem came after.
    if (text.startsWith(MARKER)) {
      step = `[${text.slice(MARKER.length).trim()}] `;
      continue;
    }

    if (
      message.type === 'error' ||
      (message.type === 'warning' && GPU_WARNING.test(text))
    ) {
      problems.push(`${step}${message.type}: ${text}`);
    }
  }

  return [
    ...problems,
    ...errors.map((error) => `page error: ${error.text ?? ''}`)
  ];
};

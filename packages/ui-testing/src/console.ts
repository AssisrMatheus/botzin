// spec: docs/specs/ui/testing.md#story-tests
// Console capture: Solid's development build and ui-sdk report mistakes as console warnings and errors, which a test
// turns into failures by capturing them around a render.

/** Captured console output and the function that puts the console back. */
export type ConsoleCapture = {
  /** Each warning or error, as `level: text`. */
  readonly logs: readonly string[];
  /** Restores `console.warn` and `console.error`. */
  readonly restore: () => void;
};

/**
 * Captures `console.warn` and `console.error` until `restore` is called.
 * @returns the capture
 */
export const captureConsole = (): ConsoleCapture => {
  const logs: string[] = [];
  const original = { error: console.error, warn: console.warn };
  for (const level of ['error', 'warn'] as const) {
    /**
     * Records one warning or error instead of printing it.
     * @param args what was logged
     */
    console[level] = (...args: unknown[]) => {
      logs.push(`${level}: ${args.map(String).join(' ')}`);
    };
  }
  return {
    logs,
    /** Puts the original functions back. */
    restore: () => {
      console.error = original.error;
      console.warn = original.warn;
    }
  };
};

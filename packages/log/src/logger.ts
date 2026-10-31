/** The `@botzin/log` logger: levels, scopes, timestamps, redaction, and ANSI or CSS colour per environment. */

import { isEnabled, parseFilter } from './filter.ts';
import { type ColorMode, type Level, render, type Rendered } from './format.ts';

export type { ColorMode, Level, Rendered };

/** The logging surface. */
export type Logger = {
  readonly configure: (spec: string) => void;
  readonly debug: (title: string, ...data: unknown[]) => void;
  readonly error: (title: string, ...data: unknown[]) => void;
  readonly info: (title: string, ...data: unknown[]) => void;
  readonly isEnabled: (level: Level) => boolean;
  /** A child logger whose scope is `<this scope>.<name>`; it shares configuration with its parent. */
  readonly scope: (name: string) => Logger;
  readonly warn: (title: string, ...data: unknown[]) => void;
};

/** Construction options; every field has an environment-derived default. */
export type LoggerOptions = {
  readonly colorMode?: ColorMode;
  /** Clock in milliseconds since the epoch; defaults to `Date.now`. */
  readonly now?: () => number;
  readonly sink?: Sink;
  /** Filter spec; defaults to `?log=`, `localStorage['botzin.log']` or `BOTZIN_LOG`, else `error`. */
  readonly spec?: string;
};

/** Where a rendered line goes. */
export type Sink = (level: Level, rendered: Rendered, mode: ColorMode) => void;

/** The environment pieces the defaults read, typed narrowly. */
type Environment = {
  readonly localStorage?: { getItem: (key: string) => null | string };
  readonly location?: { search: string };
  readonly process?: {
    env: Record<string, string | undefined>;
    stderr?: { isTTY?: boolean; write: (text: string) => unknown };
  };
};

const environment = globalThis as unknown as Environment;
const isBrowser = 'window' in globalThis && 'document' in globalThis;

/** Reads the filter spec from the environment, or `error`. */
export const defaultSpec = () => {
  if (isBrowser) {
    try {
      return (
        new URLSearchParams(environment.location?.search ?? '').get('log') ??
        environment.localStorage?.getItem('botzin.log') ??
        'error'
      );
    } catch {
      return 'error';
    }
  }

  return environment.process?.env.BOTZIN_LOG ?? 'error';
};

/** Picks `css` in a browser, `ansi` on a colour-capable terminal, else `none`. */
export const defaultColorMode = (): ColorMode => {
  if (isBrowser) return 'css';
  const noColor = environment.process?.env.NO_COLOR;

  return environment.process?.stderr?.isTTY === true &&
    (noColor === undefined || noColor === '')
    ? 'ansi'
    : 'none';
};

/** Writes through `console[level]` in a browser and to stderr elsewhere. */
export const defaultSink: Sink = (level, rendered) => {
  const stderr = environment.process?.stderr;

  if (isBrowser || stderr === undefined)
    console[level](rendered.format, ...rendered.args);
  else stderr.write(`${rendered.format}\n`);
};

/** Creates a logger; children made by `scope` share its filter, clock, colour mode and sink. */
export const createLogger = (options: LoggerOptions = {}): Logger => {
  const state = {
    colorMode: options.colorMode ?? defaultColorMode(),
    filter: parseFilter(options.spec ?? defaultSpec()),
    now: options.now ?? Date.now,
    sink: options.sink ?? defaultSink
  };

  /** Builds a logger for one scope over the shared state. */
  const create = (scope?: string): Logger => {
    /** Emits one record when the filter lets it through. */
    const emit = (level: Level, title: string, data: unknown[]) => {
      if (!isEnabled(state.filter, level, scope)) return;
      const record = { data, level, scope, timestamp: state.now(), title };

      state.sink(level, render(record, state.colorMode), state.colorMode);
    };

    /** Builds one level method that forwards its title and data to `emit`. */
    const method =
      (level: Level) =>
      (title: string, ...data: unknown[]) => {
        emit(level, title, data);
      };

    return {
      /** Replaces the shared filter. */
      configure: (spec) => {
        state.filter = parseFilter(spec);
      },
      debug: method('debug'),
      error: method('error'),
      info: method('info'),
      /** Reports whether a record of this level would be written. */
      isEnabled: (level) => isEnabled(state.filter, level, scope),
      /** Creates the child logger. */
      scope: (name) => create(scope === undefined ? name : `${scope}.${name}`),
      warn: method('warn')
    };
  };

  return create();
};

/** The default logger for the current environment. */
export const logger = createLogger();

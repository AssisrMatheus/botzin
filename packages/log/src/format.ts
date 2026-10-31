/** Line rendering for `@botzin/log`; the rules live in `docs/architecture/logging.md` and are shared with `botzin-log-rs`. */

export type ColorMode = 'ansi' | 'css' | 'none';
export type Level = 'debug' | 'error' | 'info' | 'warn';

/** One log record: what a call site passes, plus the time. */
export type LogRecord = {
  readonly data: readonly unknown[];
  readonly level: Level;
  readonly scope?: string;
  /** Milliseconds since the Unix epoch, UTC. */
  readonly timestamp: number;
  readonly title: string;
};

/**
 * What to hand to `console[level](format, ...args)`. In `none` and `ansi` mode `format` is the whole line and
 * `args` is empty; in `css` mode `format` carries `%c` markers and `args` the styles, then the text.
 */
export type Rendered = {
  readonly args: readonly string[];
  readonly format: string;
};

/** Severity of each level, lowest first. */
export const SEVERITY = {
  debug: 0,
  error: 3,
  info: 1,
  warn: 2
} as const satisfies Record<Level, number>;

const ESC = '\u001B';
const ANSI_RESET = `${ESC}[0m`;
const ANSI_DIM = `${ESC}[2m`;
const CSS_DIM = 'color: #6b7280';
const MAX_DEPTH = 4;
const REDACTED = '[redacted]';
const SENSITIVE_KEYS = [
  'password',
  'passwd',
  'passphrase',
  'secret',
  'token',
  'apikey',
  'authorization',
  'cookie',
  'credential',
  'privatekey'
] as const;
const SPACE_LIKE = new Set([' ', '\t', '\r', '\n']);
const VALUE_END = new Set([
  ' ',
  '\t',
  '\r',
  '\n',
  '"',
  '#',
  '&',
  "'",
  ',',
  ';'
]);
const BARE_KEY = /^[A-Za-z_][A-Za-z0-9_.-]*$/u;

const LEVEL_ANSI = {
  debug: `${ESC}[1;97;48;5;93m`,
  error: `${ESC}[1;97;41m`,
  info: `${ESC}[1;97;44m`,
  warn: `${ESC}[1;30;43m`
} as const satisfies Record<Level, string>;

const LEVEL_CSS = {
  debug:
    'background-color: #8e4ec6; color: white; padding: 2px 4px; border-radius: 2px',
  error:
    'background-color: #e5484d; color: white; padding: 2px 4px; border-radius: 2px',
  info: 'background-color: #3b82f6; color: white; padding: 2px 4px; border-radius: 2px',
  warn: 'background-color: #e0a530; color: #111827; padding: 2px 4px; border-radius: 2px'
} as const satisfies Record<Level, string>;

/** Scope palette: ANSI 256-colour foreground number and CSS colour, indexed by the scope hash. */
const SCOPE_PALETTE = [
  { ansi: 45, css: '#3fb0d8' },
  { ansi: 41, css: '#30a46c' },
  { ansi: 169, css: '#d6409f' },
  { ansi: 208, css: '#f76b15' },
  { ansi: 205, css: '#ec4899' },
  { ansi: 37, css: '#12a594' },
  { ansi: 154, css: '#bdee63' }
] as const;

/** Reports whether a key (map key or text key) names a secret. */
const isSensitiveKey = (key: string) => {
  const normalised = key.toLowerCase().replaceAll(/[_.-]/gu, '');

  return SENSITIVE_KEYS.some((word) => normalised.includes(word));
};

/** Reports whether a character can be part of a text key (`[A-Za-z0-9_-]`). */
const isKeyCharacter = (character: string) =>
  /^[A-Za-z0-9_-]$/u.test(character);

/** Replaces room-URL fragments (`#r=...&s=...`) in a list of code points. */
const redactFragments = (characters: readonly string[]) => {
  const output: string[] = [];
  let index = 0;

  while (index < characters.length) {
    const character = characters[index] ?? '';
    let end = index + 1;

    if (character === '#') {
      while (
        end < characters.length &&
        !SPACE_LIKE.has(characters[end] ?? '') &&
        characters[end] !== '#'
      )
        end += 1;
      if (characters.slice(index + 1, end).includes('=')) {
        output.push(...Array.from('#[redacted]'));
        index = end;
        continue;
      }
    }
    output.push(character);
    index += 1;
  }

  return output;
};

/** Replaces the value of each `sensitive=value` pair in a list of code points. */
const redactPairs = (characters: readonly string[]) => {
  const output: string[] = [];
  let index = 0;

  while (index < characters.length) {
    const character = characters[index] ?? '';

    output.push(character);
    index += 1;
    if (character === '=') {
      const equals = output.length - 1;
      let start = equals;

      while (start > 0 && isKeyCharacter(output[start - 1] ?? '')) start -= 1;
      if (
        start < equals &&
        isSensitiveKey(output.slice(start, equals).join(''))
      ) {
        let end = index;

        while (end < characters.length && !VALUE_END.has(characters[end] ?? ''))
          end += 1;
        if (end > index) {
          output.push(...Array.from(REDACTED));
          index = end;
        }
      }
    }
  }

  return output;
};

/** Applies the fragment and key/value redaction rules to free text. */
export const redactText = (text: string) =>
  redactPairs(redactFragments(Array.from(text))).join('');

/** Escapes line breaks and control characters so a record stays on one line. */
export const escapeControl = (text: string) =>
  Array.from(text, (character) => {
    const code = character.codePointAt(0) ?? 0;

    if (character === '\n') return '\\n';
    if (character === '\r') return '\\r';
    if (character === '\t') return '\\t';

    return code < 0x20 || code === 0x7f
      ? `\\u${code.toString(16).padStart(4, '0')}`
      : character;
  }).join('');

/** Quotes a nested string with JSON-style escapes (the caller redacts first). */
const quote = (text: string) =>
  `"${Array.from(text, (character) =>
    character === '"'
      ? '\\"'
      : character === '\\'
        ? '\\\\'
        : escapeControl(character)
  ).join('')}"`;

/** Orders two strings by Unicode code point. */
const compareCodePoints = (left: string, right: string) => {
  const a = Array.from(left, (character) => character.codePointAt(0) ?? 0);
  const b = Array.from(right, (character) => character.codePointAt(0) ?? 0);
  const length = Math.min(a.length, b.length);

  for (let index = 0; index < length; index += 1) {
    const difference = (a[index] ?? 0) - (b[index] ?? 0);

    if (difference !== 0) return difference;
  }

  return a.length - b.length;
};

/** Formats a number: shortest round-trip decimal, exponent form outside `[1e-6, 1e21)`. */
const formatNumber = (value: number) => {
  if (Number.isNaN(value)) return 'NaN';
  if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity';
  if (value === 0) return '0';
  const magnitude = Math.abs(value);

  return magnitude >= 1e21 || magnitude < 1e-6
    ? String(value).replace('e+', 'e')
    : String(value);
};

/** Renders one value of the data dump; `ancestors` detects cycles. */
const dumpValue = (
  value: unknown,
  depth: number,
  ancestors: Set<object>
): string => {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return formatNumber(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string') return quote(redactText(value));
  if (typeof value === 'function') return '[Function]';
  if (typeof value === 'symbol') return '[Symbol]';
  if (typeof value !== 'object') return '[Unknown]';
  if (value instanceof Uint8Array) return `bytes(${String(value.length)})`;
  if (value instanceof Date)
    return quote(
      Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString()
    );
  if (ancestors.has(value)) return '[Circular]';
  const isList = Array.isArray(value);

  if (depth >= MAX_DEPTH) return isList ? '[…]' : '{…}';
  ancestors.add(value);
  try {
    if (isList)
      return `[${value.map((item: unknown) => dumpValue(item, depth + 1, ancestors)).join(', ')}]`;
    const source: Record<string, unknown> =
      value instanceof Error
        ? { message: value.message, name: value.name }
        : (value as Record<string, unknown>);
    const entries = Object.keys(source)
      .toSorted(compareCodePoints)
      .map((key) => {
        const text = BARE_KEY.test(key) ? key : quote(key);

        return `${text}: ${
          isSensitiveKey(key)
            ? REDACTED
            : dumpValue(source[key], depth + 1, ancestors)
        }`;
      });

    return `{${entries.join(', ')}}`;
  } finally {
    ancestors.delete(value);
  }
};

/** Renders one top-level data value: strings raw (redacted, escaped), everything else dumped. */
export const dump = (value: unknown) =>
  typeof value === 'string'
    ? escapeControl(redactText(value))
    : dumpValue(value, 0, new Set());

/** Formats milliseconds since the epoch as `YYYY-MM-DDTHH:mm:ss.mmmZ`. */
export const formatTimestamp = (timestamp: number) =>
  new Date(timestamp).toISOString();

/** Lower-cases a scope and replaces every character outside `[a-z0-9_.-]` with `_`. */
export const sanitiseScope = (scope: string) =>
  Array.from(scope.toLowerCase(), (character) =>
    /^[a-z0-9_.-]$/u.test(character) ? character : '_'
  ).join('');

/** FNV-1a 32-bit over the UTF-8 bytes of a text. */
const fnv1a = (text: string) => {
  let hash = 0x81_1c_9d_c5;

  for (const byte of new TextEncoder().encode(text)) {
    hash = Math.imul(hash ^ byte, 0x01_00_01_93) >>> 0;
  }

  return hash;
};

/** One head piece (timestamp, level, scope) with its ANSI and CSS styles. */
type Piece = {
  readonly ansi: string;
  readonly css: string;
  readonly text: string;
};

/** Renders a record for one colour mode. */
export const render = (record: LogRecord, mode: ColorMode): Rendered => {
  const scope =
    record.scope === undefined ? undefined : sanitiseScope(record.scope);
  const tail = [
    ...(record.title === '' ? [] : [escapeControl(redactText(record.title))]),
    ...record.data.map(dump)
  ].join(' ');
  const pieces: Piece[] = [
    { ansi: ANSI_DIM, css: CSS_DIM, text: formatTimestamp(record.timestamp) },
    {
      ansi: LEVEL_ANSI[record.level],
      css: LEVEL_CSS[record.level],
      text: `[${record.level}]`
    }
  ];

  if (scope !== undefined) {
    const color =
      SCOPE_PALETTE[fnv1a(scope.split('.')[0] ?? '') % SCOPE_PALETTE.length] ??
      SCOPE_PALETTE[0];

    pieces.push({
      ansi: `${ESC}[1;38;5;${String(color.ansi)}m`,
      css: `color: ${color.css}; font-weight: bold`,
      text: `[${scope}]`
    });
  }

  if (mode === 'css') {
    return {
      args: [
        ...pieces.flatMap((piece) => [piece.css, '']),
        ...(tail === '' ? [] : [tail])
      ],
      format: `${pieces.map((piece) => `%c${piece.text}%c`).join(' ')}${tail === '' ? '' : ' %s'}`
    };
  }

  const head = pieces.map((piece) =>
    mode === 'ansi' ? `${piece.ansi}${piece.text}${ANSI_RESET}` : piece.text
  );

  return {
    args: [],
    format: [...head, ...(tail === '' ? [] : [tail])].join(' ')
  };
};

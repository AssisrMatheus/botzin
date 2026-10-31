/** One token; `text` is the exact source text for names and the decoded value for strings. */
export type Token = {
  readonly kind:
    | 'eof'
    | 'float'
    | 'ident'
    | 'int'
    | 'keyword'
    | 'punct'
    | 'str'
    | 'tag'
    | 'var';
  readonly line: number;
  readonly number: number;
  readonly text: string;
};

/** The syntax error every lexing and parsing failure ends in. */
export class ScriptSyntaxError extends Error {
  readonly code = 'script-syntax' as const;
  readonly name = 'ScriptSyntaxError';

  /** Creates the error for one source line. */
  constructor(
    readonly line: number,
    detail: string
  ) {
    super(`line ${String(line)}: ${detail}`);
  }
}

/** Words the scanner turns into reserved tokens instead of identifiers. */
export const KEYWORDS: ReadonlySet<string> = new Set([
  'break',
  'case',
  'continue',
  'datablock',
  'default',
  'else',
  'for',
  'function',
  'if',
  'new',
  'or',
  'package',
  'return',
  'switch',
  'switch$',
  'while'
]);

/** `NL`, `TAB` and `SPC` are the concatenation operators `@` with a separator character. */
const SEPARATOR_WORDS: Readonly<Record<string, number>> = {
  NL: 10,
  SPC: 32,
  TAB: 9
};

/** Punctuation, longest first, so the scanner takes the longest match as flex does. */
const PUNCTUATION = [
  '!$=',
  '<<=',
  '>>=',
  '==',
  '!=',
  '>=',
  '<=',
  '&&',
  '||',
  '::',
  '--',
  '++',
  '$=',
  '<<',
  '>>',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '^=',
  '|=',
  '?',
  '[',
  ']',
  '(',
  ')',
  '+',
  '-',
  '*',
  '/',
  '<',
  '>',
  '|',
  '.',
  '!',
  ':',
  ';',
  '{',
  '}',
  ',',
  '&',
  '%',
  '^',
  '~',
  '=',
  '@'
] as const;

/** Remap of the digit after `\c` to a control character (`collapseEscape` in the stock scanner). */
const CONTROL_ESCAPES = [
  0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x0b, 0x0c, 0x0e
];

/** Character code of the first byte of a one-character string. */
const code = (text: string, index: number) => text.charCodeAt(index);

/** Whether the character code is `[A-Za-z_]`. */
const isLetter = (c: number) =>
  (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;

/** Whether the character code is a decimal digit. */
const isDigit = (c: number) => c >= 48 && c <= 57;

/** Whether the character code is `[A-Za-z0-9_]`. */
const isIdentTail = (c: number) => isLetter(c) || isDigit(c);

/** Whether the character code is a hexadecimal digit. */
const isHex = (c: number) =>
  isDigit(c) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);

/** Reads a hexadecimal digit's value. */
const hexValue = (c: number) => (isDigit(c) ? c - 48 : (c | 0x20) - 97 + 10);

/**
 * Decodes the escapes of a string or tag body the way the stock scanner does (`\xHH`, `\c0`..`\c9`, `\cr`, `\cp`,
 * `\co`, and `\r \n \t`; any other escaped character stands for itself).
 */
const collapseEscapes = (body: string, line: number) => {
  let out = '';

  for (let index = 0; index < body.length; index++) {
    const c = body[index] ?? '';

    if (c !== '\\') {
      out += c;
      continue;
    }

    const next = body[index + 1] ?? '';

    if (next === 'x') {
      const high = code(body, index + 2);
      const low = code(body, index + 3);

      if (!isHex(high) || !isHex(low)) {
        throw new ScriptSyntaxError(line, 'bad \\x escape');
      }

      out += String.fromCharCode(hexValue(high) * 16 + hexValue(low));
      index += 3;
    } else if (next === 'c') {
      const selector = body[index + 2] ?? '';
      const value =
        selector === 'r'
          ? 15
          : selector === 'p'
            ? 16
            : selector === 'o'
              ? 17
              : (CONTROL_ESCAPES[code(selector, 0) - 48] ?? -1);

      if (value === -1 || selector === '') {
        throw new ScriptSyntaxError(line, 'bad \\c escape');
      }

      // The stock scanner never starts a string with 0x01 (the tag prefix byte): it writes 0x02 0x01 there.
      out +=
        value === 1 && out === '' ? '\u0002\u0001' : String.fromCharCode(value);
      index += 2;
    } else {
      out +=
        next === 'r' ? '\r' : next === 'n' ? '\n' : next === 't' ? '\t' : next;
      index += 1;
    }
  }

  return out;
};

/** Scans one quoted body starting after the opening quote; returns the raw body and the index after the closing quote. */
const scanQuoted = (
  source: string,
  start: number,
  quote: string,
  line: number
) => {
  let index = start;

  while (index < source.length) {
    const c = source[index] ?? '';

    if (c === '\\') {
      const escaped = source[index + 1];

      if (escaped === undefined || escaped === '\n' || escaped === '\r') {
        break;
      }

      index += 2;
    } else if (c === quote) {
      return { body: source.slice(start, index), end: index + 1 };
    } else if (c === '\n' || c === '\r') {
      break;
    } else {
      index++;
    }
  }

  throw new ScriptSyntaxError(line, 'unterminated string');
};

/** Scans a numeric literal at `start` (hex, float or integer) and returns the token and the end index. */
const scanNumber = (source: string, start: number, line: number) => {
  let index = start;

  if (
    source[index] === '0' &&
    (source[index + 1] === 'x' || source[index + 1] === 'X') &&
    isHex(code(source, index + 2))
  ) {
    index += 2;

    while (isHex(code(source, index))) {
      index++;
    }

    const value = Number.parseInt(source.slice(start + 2, index), 16) | 0;

    return {
      end: index,
      token: {
        kind: 'int',
        line,
        number: value,
        text: source.slice(start, index)
      } as const
    };
  }

  while (isDigit(code(source, index))) {
    index++;
  }

  const integerEnd = index;
  let isFloat = false;

  if (source[index] === '.' && isDigit(code(source, index + 1))) {
    index++;
    isFloat = true;

    while (isDigit(code(source, index))) {
      index++;
    }
  }

  if (source[index] === 'e' || source[index] === 'E') {
    let probe = index + 1;

    if (source[probe] === '+' || source[probe] === '-') {
      probe++;
    }

    if (isDigit(code(source, probe))) {
      while (isDigit(code(source, probe))) {
        probe++;
      }

      index = probe;
      isFloat = true;
    }
  }

  if (isFloat) {
    const text = source.slice(start, index);

    return {
      end: index,
      token: {
        kind: 'float',
        line,
        number: Number.parseFloat(text),
        text
      } as const
    };
  }

  return {
    end: integerEnd,
    token: {
      kind: 'int',
      line,
      number: Number.parseInt(source.slice(start, integerEnd), 10) | 0,
      text: source.slice(start, integerEnd)
    } as const
  };
};

/**
 * Splits a script into tokens. The source is a string whose characters are the file's bytes (latin1), as in the
 * original scanner. Only `//` comments exist; `NL`, `TAB` and `SPC` become a `punct` token `@` carrying the
 * separator in `number`; `true` and `false` become integer tokens.
 */
export const tokenize = (source: string) => {
  const tokens: Token[] = [];
  let line = 1;
  let index = 0;

  while (index < source.length) {
    const c = code(source, index);
    const ch = source[index] ?? '';

    if (ch === '\n') {
      line++;
      index++;
    } else if (
      ch === ' ' ||
      ch === '\t' ||
      ch === '\r' ||
      c === 11 ||
      c === 12
    ) {
      index++;
    } else if (ch === '/' && source[index + 1] === '/') {
      while (
        index < source.length &&
        source[index] !== '\n' &&
        source[index] !== '\r'
      ) {
        index++;
      }
    } else if (ch === '"' || ch === "'") {
      const { body, end } = scanQuoted(source, index + 1, ch, line);

      tokens.push({
        kind: ch === '"' ? 'str' : 'tag',
        line,
        number: 0,
        text: collapseEscapes(body, line)
      });
      index = end;
    } else if (isDigit(c)) {
      const { end, token } = scanNumber(source, index, line);

      tokens.push(token);
      index = end;
    } else if (isLetter(c)) {
      let end = index + 1;

      while (isIdentTail(code(source, end))) {
        end++;
      }

      let text = source.slice(index, end);

      if (text === 'switch' && source[end] === '$') {
        text = 'switch$';
        end++;
      }

      index = end;

      if (Object.hasOwn(SEPARATOR_WORDS, text)) {
        tokens.push({
          kind: 'punct',
          line,
          number: SEPARATOR_WORDS[text] ?? 0,
          text: '@'
        });
      } else if (text === 'true' || text === 'false') {
        tokens.push({
          kind: 'int',
          line,
          number: text === 'true' ? 1 : 0,
          text
        });
      } else if (KEYWORDS.has(text)) {
        tokens.push({ kind: 'keyword', line, number: 0, text });
      } else {
        tokens.push({ kind: 'ident', line, number: 0, text });
      }
    } else if (
      (ch === '$' || ch === '%') &&
      isLetter(code(source, index + 1))
    ) {
      let end = index + 2;

      while (
        isIdentTail(code(source, end)) ||
        (source[end] === ':' && isVariableColon(source, end))
      ) {
        end++;
      }

      tokens.push({
        kind: 'var',
        line,
        number: 0,
        text: source.slice(index, end)
      });
      index = end;
    } else {
      const punct = PUNCTUATION.find((candidate) =>
        source.startsWith(candidate, index)
      );

      if (punct === undefined) {
        throw new ScriptSyntaxError(
          line,
          `illegal character ${JSON.stringify(ch)}`
        );
      }

      tokens.push({ kind: 'punct', line, number: 0, text: punct });
      index += punct.length;
    }
  }

  tokens.push({ kind: 'eof', line, number: 0, text: '' });

  return tokens;
};

/** Whether the colon at `index` is inside a variable name: a run of colons must end in a name character. */
const isVariableColon = (source: string, index: number) => {
  let end = index;

  while (source[end] === ':') {
    end++;
  }

  return isIdentTail(code(source, end));
};

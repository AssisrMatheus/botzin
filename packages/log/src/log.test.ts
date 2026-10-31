import { describe, expect, test } from 'bun:test';

import fixture from '../fixtures/log.json';
import { isEnabled, parseFilter } from './filter.ts';
import { type Level, render } from './format.ts';
import { createLogger, type Sink } from './logger.ts';

/** Turns a fixture value into a JavaScript value; `{"$bytes": N}` becomes N zero bytes. */
const revive = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(revive);
  if (typeof value === 'object' && value !== null) {
    if ('$bytes' in value) return new Uint8Array(Number(value.$bytes));

    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, revive(item)])
    );
  }

  return value;
};

describe('T-040 fixture: rendering, byte for byte', () => {
  for (const entry of fixture.records) {
    const record = {
      data: entry.data.map(revive),
      level: entry.level as Level,
      scope: 'scope' in entry ? entry.scope : undefined,
      timestamp: entry.ts,
      title: entry.title
    };

    test(`${entry.name}: none`, () => {
      expect(render(record, 'none')).toEqual({ args: [], format: entry.none });
    });
    test(`${entry.name}: ansi`, () => {
      expect(render(record, 'ansi')).toEqual({ args: [], format: entry.ansi });
    });
    test(`${entry.name}: css`, () => {
      expect(render(record, 'css')).toEqual(entry.css);
    });
  }
});

describe('T-040 fixture: level and scope filtering', () => {
  for (const group of fixture.filters) {
    test(`spec ${JSON.stringify(group.spec)}`, () => {
      const filter = parseFilter(group.spec);

      for (const entry of group.cases)
        expect(
          [
            entry.level,
            'scope' in entry ? entry.scope : undefined,
            isEnabled(
              filter,
              entry.level as Level,
              'scope' in entry ? entry.scope : undefined
            )
          ],
          `${group.spec}: ${entry.level} ${'scope' in entry ? String(entry.scope) : '(none)'}`
        ).toEqual([
          entry.level,
          'scope' in entry ? entry.scope : undefined,
          entry.enabled
        ]);
    });
  }
});

describe('TypeScript-only values', () => {
  /** Renders data under a fixed record and strips the head. */
  const line = (...data: unknown[]) =>
    render(
      { data, level: 'info', scope: 'x', timestamp: 0, title: '' },
      'none'
    ).format.replace('1970-01-01T00:00:00.000Z [info] [x] ', '');

  test('undefined, bigint, function and symbol', () => {
    expect(line([undefined, 12n, () => 1, Symbol('s')])).toBe(
      '[undefined, 12, [Function], [Symbol]]'
    );
  });
  test('NaN and infinities', () => {
    expect(line([Number.NaN, Infinity, -Infinity])).toBe(
      '[NaN, Infinity, -Infinity]'
    );
  });
  test('Error shows name and message, never the stack', () => {
    expect(line(new TypeError('bad'))).toBe(
      '{message: "bad", name: "TypeError"}'
    );
  });
  test('Date is a quoted ISO string', () => {
    expect(line(new Date(0))).toBe('"1970-01-01T00:00:00.000Z"');
  });
  test('cycles print [Circular]', () => {
    const cyclic: Record<string, unknown> = { a: 1 };

    cyclic.self = cyclic;
    expect(line(cyclic)).toBe('{a: 1, self: [Circular]}');
  });
  test('a shared, non-cyclic object prints twice', () => {
    const shared = { n: 1 };

    expect(line({ a: shared, b: shared })).toBe('{a: {n: 1}, b: {n: 1}}');
  });
});

describe('logger', () => {
  /** A logger that records what reaches its sink. */
  const capture = (spec: string) => {
    const lines: { format: string; level: Level }[] = [];
    /** Records the line and its level. */
    const sink: Sink = (level, rendered) => {
      lines.push({ format: rendered.format, level });
    };
    const log = createLogger({
      colorMode: 'none',
      /** Fixed clock. */
      now: () => 0,
      sink,
      spec
    });

    return { lines, log };
  };

  test('scopes join with a dot and share configuration', () => {
    const { lines, log } = capture('info');
    const child = log.scope('net').scope('rtc');

    child.info('up', { id: 1 });
    log.configure('error');
    child.info('hidden');
    child.error('down');
    expect(lines).toEqual([
      {
        format: '1970-01-01T00:00:00.000Z [info] [net.rtc] up {id: 1}',
        level: 'info'
      },
      {
        format: '1970-01-01T00:00:00.000Z [error] [net.rtc] down',
        level: 'error'
      }
    ]);
  });
  test('levels below the floor are dropped, and isEnabled agrees', () => {
    const { lines, log } = capture('warn');

    log.debug('d');
    log.info('i');
    log.warn('w');
    log.error('e');
    expect(lines.map((entry) => entry.level)).toEqual(['warn', 'error']);
    expect(log.isEnabled('info')).toBe(false);
    expect(log.isEnabled('warn')).toBe(true);
  });
  test('INV-NET-003: a room URL fragment never reaches the sink', () => {
    const { lines, log } = capture('debug');

    log.info('joining https://x.test/#r=room1&s=SECRET123', {
      roomSecret: 'SECRET123',
      url: 'https://x.test/#r=room1&s=SECRET123'
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.format).not.toContain('SECRET123');
    expect(lines[0]?.format).toContain('#[redacted]');
  });
  test('the default spec drops everything below error', () => {
    const { lines, log } = capture('');

    log.warn('w');
    log.error('e');
    expect(lines).toHaveLength(1);
  });
});

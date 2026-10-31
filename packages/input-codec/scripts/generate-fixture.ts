import { buildFixture } from './fixture';

const target = new URL('../fixtures/tick-inputs.json', import.meta.url);

/** Writes object keys in ascending order, as the JSON lint requires; the hex was computed in wire order before. */
const sortKeys = (_key: string, value: unknown) =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).toSorted(([left], [right]) =>
          left < right ? -1 : 1
        )
      )
    : value;

await Bun.write(target, `${JSON.stringify(buildFixture(), sortKeys, 2)}\n`);
console.log('wrote', target.pathname);

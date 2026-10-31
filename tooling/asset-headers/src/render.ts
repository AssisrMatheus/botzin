import { type AssetReport } from './reader.ts';

/** Longest value printed in a table cell before it is cut with an ellipsis. */
const MAX_CELL = 48;

/** Renders a markdown table from a header row and string rows. */
export const table = (
  header: readonly string[],
  rows: readonly (readonly string[])[]
) =>
  [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.join(' | ')} |`)
  ].join('\n');

/** Shortens a value for a table cell. */
const clip = (value: string) =>
  value.length > MAX_CELL ? `${value.slice(0, MAX_CELL - 1)}…` : value;

/** Renders a report's fields as `key=value` pairs for one table cell. */
export const summarise = (fields: AssetReport['fields'], limit: number) =>
  Object.entries(fields)
    .slice(0, limit)
    .map(([key, value]) => `${key}=${clip(String(value))}`)
    .join(' ');

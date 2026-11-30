// spec: docs/specs/ui/classic-menu.md#match-return
import { For } from 'solid-js';

import { Frame } from '../frame/Frame.tsx';
import { menuPart } from './menu.recipe.ts';

/**
 * The five columns use the original results tab stops. A value is a number, or the text the calling screen formatted
 * (a pending award, ADR 0062: `(+12)`).
 */
export type ResultsTableProps = {
  readonly columns: readonly [string, string, string, string, string];
  readonly label: string;
  readonly rows: readonly {
    readonly id: number;
    readonly name: string;
    readonly values: readonly [
      number | string,
      number | string,
      number | string,
      number | string
    ];
  }[];
  readonly title: string;
};

/** Draws the published round scores in the order supplied by the match. */
export function ResultsTable(props: ResultsTableProps) {
  return (
    <Frame
      class={menuPart({ part: 'results' })}
      role="dialog"
      aria-label={props.label}
    >
      <div class="absolute inset-0 overflow-x-hidden overflow-y-auto overscroll-contain">
        <h2>{props.title}</h2>
        <table>
          <thead>
            <tr>
              <For each={props.columns}>{(label) => <th>{label}</th>}</For>
            </tr>
          </thead>
          <tbody>
            <For each={props.rows} keyed={(row) => row.id}>
              {(row) => (
                <tr>
                  <th scope="row">{row().name}</th>
                  <For each={row().values}>{(value) => <td>{value}</td>}</For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    </Frame>
  );
}

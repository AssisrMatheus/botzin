// spec: docs/specs/ui/classic-menu.md#match-return
import { For } from 'solid-js';

import { Panel } from '../panel/Panel.tsx';
import { menuPart } from './menu.recipe.ts';

/** The five columns use the original results tab stops. */
export type ResultsTableProps = {
  readonly columns: readonly [string, string, string, string, string];
  readonly label: string;
  readonly rows: readonly {
    readonly id: number;
    readonly name: string;
    readonly values: readonly [number, number, number, number];
  }[];
  readonly title: string;
};

/** Draws the published round scores in the order supplied by the match. */
export function ResultsTable(props: ResultsTableProps) {
  return (
    <Panel
      tone="backdrop"
      class={menuPart({ part: 'results' })}
      role="dialog"
      aria-label={props.label}
    >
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
    </Panel>
  );
}

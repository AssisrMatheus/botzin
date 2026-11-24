// spec: docs/specs/ui/classic-menu.md#control-layout
import type { JSX } from '@solidjs/web';

import { Show } from 'solid-js';

import { Button } from '../button/Button.tsx';
import { Panel } from '../panel/Panel.tsx';
import { menuPart } from './menu.recipe.ts';

/** A message or editable body with the actions available in its current state. */
export type MenuNoticeProps = {
  readonly children?: JSX.Element;
  readonly label: string;
  readonly onAccept: () => void;
  readonly onCancel?: () => void;
  readonly primary: string;
  readonly role?: 'alertdialog' | 'dialog';
  readonly secondary?: string;
};

/** The shared classic notice, password prompt and confirmation surface. */
export function MenuNotice(props: MenuNoticeProps) {
  return (
    <Panel
      class={menuPart({ part: 'notice' })}
      role={props.role ?? 'dialog'}
      aria-label={props.label}
    >
      {props.children}
      <Button onClick={props.onAccept}>{props.primary}</Button>
      <Show when={props.secondary}>
        {(label) => <Button onClick={props.onCancel}>{label()}</Button>}
      </Show>
    </Panel>
  );
}

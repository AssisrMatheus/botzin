// spec: docs/specs/ui/classic-menu.md#control-layout
import { Show } from 'solid-js';

import { Button } from '../button/Button.tsx';
import { FitLabel } from '../text/FitLabel.tsx';
import { menuPart } from './menu.recipe.ts';

/** One localized room listing supplied by the channel. */
export type RoomCardProps = {
  readonly art?: {
    readonly down: string;
    readonly hover: string;
    readonly lock: string;
    readonly normal: string;
  };
  readonly bots: number;
  readonly capacity?: number;
  readonly count: number;
  readonly lockedLabel?: string;
  readonly map: string;
  readonly modeLabel?: string;
  readonly name: string;
  readonly onJoin?: () => void;
  readonly onSelect?: () => void;
  readonly preview?: string;
  readonly sandboxLabel?: string;
  readonly selected?: boolean;
  readonly turnSeconds: number;
};

/** The selectable room tile from ServerListServerBtn in dynamicObjectsGui.gui. */
export function RoomCard(props: RoomCardProps) {
  return (
    <Button
      aria-description={[
        props.map,
        `${String(props.count)}/${String(props.capacity ?? 2)}`,
        `${String(props.turnSeconds)} s`,
        `×${String(props.bots)}`,
        props.modeLabel && props.sandboxLabel ? props.modeLabel : undefined,
        props.lockedLabel
      ]
        .filter(Boolean)
        .join(' · ')}
      aria-pressed={props.selected ? 'true' : 'false'}
      data-fallback={props.art ? undefined : ''}
      data-room-mode={props.sandboxLabel ? 'sandbox' : 'normal'}
      class={menuPart({ part: 'server' })}
      style={
        props.art
          ? {
              '--room-down': `url("${props.art.down}")`,
              '--room-hover': `url("${props.art.hover}")`,
              '--room-normal': `url("${props.art.normal}")`
            }
          : undefined
      }
      onClick={props.onSelect}
      onDblClick={props.onJoin}
    >
      <span class={menuPart({ part: 'serverHeading' })}>
        <FitLabel align="left" text={props.name} />
      </span>
      <span aria-hidden="true" class="contents">
        <span class={menuPart({ part: 'serverCount' })}>
          {props.count}/{props.capacity ?? 2}
        </span>
        <span class={menuPart({ part: 'serverMap' })}>{props.map}</span>
        <span class={menuPart({ part: 'serverTurn' })}>
          {props.art ? props.turnSeconds : `◷ ${String(props.turnSeconds)}`}
        </span>
        <span class={menuPart({ part: 'serverBots' })}>x{props.bots}</span>
        <Show when={props.preview}>
          {(src) => (
            <img
              class={menuPart({ part: 'serverPreview' })}
              decoding="async"
              loading="lazy"
              alt=""
              src={src()}
            />
          )}
        </Show>
        <Show when={props.sandboxLabel}>
          {(label) => (
            <span
              class={menuPart({ part: 'serverMode' })}
              data-room-mode="sandbox"
              aria-label={props.modeLabel}
              title={props.modeLabel}
            >
              {label()}
            </span>
          )}
        </Show>
        <Show when={props.lockedLabel}>
          {(label) => (
            <span class={menuPart({ part: 'serverLock' })} aria-label={label()}>
              <Show when={props.art} fallback="🔒">
                {(art) => <img alt="" src={art().lock} />}
              </Show>
            </span>
          )}
        </Show>
      </span>
    </Button>
  );
}

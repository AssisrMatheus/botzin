// spec: docs/specs/ui/classic-menu.md#control-layout
import { Button } from '../button/Button.tsx';
import { FitLabel } from '../text/FitLabel.tsx';
import { menuPart } from './menu.recipe.ts';

/** Localized text and optional authored artwork for a public channel. */
export type ChannelButtonProps = {
  readonly art?: string;
  readonly disabled?: boolean;
  readonly label: string;
  readonly level: string;
  readonly onClick?: () => void;
};

/** The original channel portrait with a level strip and a silver nameplate. */
export function ChannelButton(props: ChannelButtonProps) {
  return (
    <Button
      aria-description={props.level}
      class={menuPart({ part: 'channel' })}
      disabled={props.disabled}
      onClick={props.onClick}
      style={
        props.art
          ? {
              '--channel-disabled': `url("${props.art}_i.png")`,
              '--channel-down': `url("${props.art}_d.png")`,
              '--channel-hover': `url("${props.art}_h.png")`,
              '--channel-idle': `url("${props.art}_n.png")`
            }
          : undefined
      }
    >
      <span class={menuPart({ part: 'channelArt' })} />
      <span aria-hidden="true" class={menuPart({ part: 'channelLevel' })}>
        {props.level}
      </span>
      <span class={menuPart({ part: 'channelName' })}>
        <FitLabel align="left" text={props.label} />
        <b aria-hidden="true" class="shrink-0">
          ▶
        </b>
      </span>
    </Button>
  );
}

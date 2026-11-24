// spec: docs/specs/ui/testing.md#server-rendering
import { ChannelButton, type ChannelButtonProps } from './ChannelButton.tsx';

/** Localized sample passed in by the calling screen. */
export const sample = {
  label: 'Novice',
  level: 'Level'
} as const satisfies ChannelButtonProps;
export default {
  /** The initial appearance without client JavaScript. */
  initial: () => <ChannelButton {...sample} />
};

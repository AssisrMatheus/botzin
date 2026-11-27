// spec: docs/specs/ui/testing.md#server-rendering
import { MenuNotice, type MenuNoticeProps } from './MenuNotice.tsx';

/** Localized content for a representative classic screen. */
export const sample = {
  closeLabel: 'Close',
  label: 'Leave room?',
  /** Keeps the example visible after confirmation. */
  onAccept: () => undefined,
  primary: 'Leave',
  secondary: 'Cancel'
} as const satisfies MenuNoticeProps;
export default {
  /** Initial layout on both client and server. */
  initial: () => <MenuNotice {...sample} />
};

// spec: docs/specs/ui/testing.md#server-rendering
import { RoomModeFlag } from './RoomModeFlag.tsx';
export default {
  /** Original room slot with representative data. */
  initial: () => <RoomModeFlag label="Sandbox mode" mode="sandbox" />
};

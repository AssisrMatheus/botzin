// spec: docs/specs/ui/testing.md#server-rendering
import { FitLabel } from './FitLabel.tsx';

export default {
  /** The full caption is available before hydration. */
  initial: () => <FitLabel text="Engenharia" />
};

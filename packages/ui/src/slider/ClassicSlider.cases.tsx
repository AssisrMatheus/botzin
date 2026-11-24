// spec: docs/specs/ui/testing.md#server-rendering
import { ClassicSlider } from './ClassicSlider.tsx';

export default {
  /** Independently named lower and upper limits. */
  interval: () => (
    <ClassicSlider
      label="Limits"
      min={0}
      max={100}
      step={5}
      defaultValue={[20, 80]}
      rangeLabels={['Minimum', 'Maximum']}
    />
  ),
  /** One continuous value. */
  scalar: () => (
    <ClassicSlider label="Scale" min={0} max={2} step={0.05} defaultValue={1} />
  )
};

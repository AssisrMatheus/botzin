// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Gauge` (`Gauge.test.tsx`): the fill's position is in the server's HTML, so the first
// paint is final.
import { Gauge, GaugeFill, GaugeTrack } from './Gauge.tsx';

export default {
  /** A value past the range, clamped in the markup. */
  clamped: () => (
    <Gauge aria-label="Team balance" max={10} min={0} value={12}>
      <GaugeTrack>
        <GaugeFill />
      </GaugeTrack>
    </Gauge>
  ),
  /** The power-meter pattern with a tween duration, every variant set. */
  meter: () => (
    <Gauge
      aria-label="Power"
      pattern="meter"
      preset="classic"
      theme="original"
      value={45}
    >
      <GaugeTrack>
        <GaugeFill duration={200} />
      </GaugeTrack>
    </Gauge>
  ),
  /** The default stripes gauge. */
  stripes: () => (
    <Gauge aria-label="Team balance" value={30}>
      <GaugeTrack>
        <GaugeFill />
      </GaugeTrack>
    </Gauge>
  )
};

import type { HudView, RenderSnapshot } from '@botzin/snapshot/types';

/** Accumulates sky velocity over simulation ticks between draws, in Torque axes before division by flake mass. */
// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
export const createSnowWind = () => {
  const pending: [number, number, number] = [0, 0, 0];
  const travel: [number, number, number] = [0, 0, 0];
  const velocity: [number, number, number] = [0, 0, 0];
  let cursor = 0;

  /** Banks the old wind up to a tick boundary or interpolated draw. */
  const advance = (time: number) => {
    const dt = Math.max(0, time - cursor);
    pending[0] += velocity[0] * dt;
    pending[1] += velocity[1] * dt;
    pending[2] += velocity[2] * dt;
    cursor += dt;
  };

  return {
    /** Takes the distance since the last draw. The frozen tick-zero validation world uses its own animation clock. */
    draw: (snapshot: Pick<RenderSnapshot, 'alpha' | 'tick'>) => {
      advance(snapshot.tick + snapshot.alpha);
      travel[0] = pending[0];
      travel[1] = pending[1];
      travel[2] = pending[2];
      pending.fill(0);
      return snapshot.tick === 0 && snapshot.alpha === 0 ? undefined : travel;
    },
    /** Changes velocity at the reported tick, after accounting for the interval that just ended. */
    onTick: ({
      hud,
      tick
    }: {
      hud: Pick<HudView, 'windDirection' | 'windSpeed'>;
      tick: number;
    }) => {
      if (tick === 0) {
        cursor = 0;
        pending.fill(0);
      }
      advance(tick);
      velocity[0] = hud.windDirection[0] * hud.windSpeed;
      velocity[1] = hud.windDirection[1] * hud.windSpeed;
      velocity[2] = hud.windDirection[2] * hud.windSpeed;
    }
  };
};

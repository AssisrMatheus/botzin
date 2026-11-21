import type { Node } from 'three/webgpu';

// spec: docs/modern-rendering/time-of-day-weather.md#particles-and-weather-as-built-t-465
import { fwidth, mix, smoothstep, uv, vec2, vec3, vec4 } from 'three/tsl';

/** The two surface streams, entry streams and submerged bubbles of DefaultShape (player.cs:295–478,637–648). */
const shapes = {
  PlayerBubbleEmitter: { length: 0.34, opacity: 0.23, taper: 0, width: 0.34 },
  PlayerFoamDropletsEmitter: {
    length: 0.53,
    opacity: 0.75,
    taper: 0.24,
    width: 0.25
  },
  PlayerFoamEmitter: { length: 0.5, opacity: 0.75, taper: 0, width: 0.19 },
  PlayerSplashEmitter: { length: 0.77, opacity: 0.9, taper: 0.24, width: 0.38 },
  PlayerSplashMistEmitter: {
    length: 0.5,
    opacity: 0.13,
    taper: 0,
    width: 0.19
  }
};

/** The silhouette carried by an authored player contact layer. */
export type PlayerSprayShape = (typeof shapes)[keyof typeof shapes];

/** A projectile can use the same texture, so identify water contact by its authored emitter. */
export const playerSprayShape = (name: string): PlayerSprayShape | undefined =>
  Object.hasOwn(shapes, name) ? shapes[name as keyof typeof shapes] : undefined;

/** Ink a highlight inside a tapered drop or a broken, low foam fleck, using the existing quad's UVs and lifetime. */
export const playerSprayColour = (
  shape: PlayerSprayShape,
  tint: Node<'vec4'>,
  scale: Node<'float'>,
  light: Node<'vec3'>
) => {
  const p = uv().mul(2).sub(1).div(scale.max(0.001));
  // On oriented quads +u follows velocity. The trailing tip is narrower than the rounded leading end.
  const q = p.div(vec2(shape.length, shape.width));
  const width = shape.taper
    ? q.x.mul(shape.taper).add(0.8).clamp(0.5, 1.05)
    : 1;
  const radius = vec2(q.x, q.y.div(width)).length();
  // Bound the analytic edge to about one pixel, including tiny distant droplets.
  const aa = fwidth(radius).clamp(0.05, 0.8);
  const coverage = smoothstep(aa.negate(), aa, radius.oneMinus());
  const gleam = smoothstep(
    0.05,
    0.72,
    q.sub(vec2(0.24, 0.28)).length()
  ).oneMinus();
  const base = mix(vec3(0.36, 0.52, 0.61), vec3(0.9, 0.98, 1), gleam);
  return vec4(
    base.mul(light.clamp(0.35, 1.25)),
    coverage.mul(tint.a).mul(shape.opacity)
  );
};

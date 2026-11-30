// The kitchen sink's named camera poses and its layout (T-452), computed from the map's own data and the frozen tick-0
// snapshot, never typed in per map: the bot the simulation placed, the mission's sun azimuth, the map's first liquid
// block and the ground under each point. Each pose is the dev camera's text (`renderer/dev-camera.ts`:
// `x,y,z;tx,ty,tz;<fov>h`, Torque axes), so a Classic match opened with the same `?camera=` draws from the same eye.
// Pure: Bun tests run it.
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene

/** A feature scene's pose: an eye and a target in Torque axes, seen at the original's 90 degrees horizontal. */
export type FeaturePose = Readonly<{ eye: Point; target: Point }>;

/** A point in Torque axes: x east, y north, z up. */
export type Point = readonly [number, number, number];

/** The pose names, in the order the harness captures them. */
export const SINK_POSES = [
  'bot',
  'emitter',
  'liquid',
  'sky',
  'overview',
  'fx',
  'sunward'
] as const;

/** One pose name. */
export type SinkPoseName = (typeof SINK_POSES)[number];

/** The original's horizontal field of view (`MATCH_HORIZONTAL_FOV`, ADR 0018 Decision 7 d), as every pose's. */
const FOV = '90h';

/** The layout: where the extra emitter, the explosion and the strike go, and the named poses. */
export type SinkLayout = Readonly<{
  /** Where the looping emitter stands (the input's). */
  emitter: Point;
  /** Where a triggered explosion goes: on the ground 8 m behind the bot, seen from the `bot` pose. */
  explosion: Point;
  /**
   * The static weapon effects (T-463, owner 2026-11-20): a held projectile 5 m to one side of the bot and 2.5 m up, and a
   * looping explosion on the ground 5 m to the other side and 1.5 m toward the eye, framed by the `fx` pose (projectile left, explosion right; the frame may
   * turn or move off the bot to find a clear view, T-450 final validator); the projectile flies along `flight`
   * (a unit vector across the pose's view, so its trail streams sideways).
   */
  fx: Readonly<{ explosion: Point; flight: Point; projectile: Point }>;
  poses: Readonly<Record<SinkPoseName, string>>;
  /** Where a triggered lightning strike lands (x, y; the strike finds its own ground). */
  strike: readonly [number, number];
  /** The caster the `sunward` pose looks past, or null without one. */
  sunwardCaster: null | SunwardCaster;
}>;

/** What the layout is computed from. */
export type SinkLayoutInputs = Readonly<{
  /** The first bot of the tick-0 snapshot: its position (its feet) and its yaw in radians. */
  bot: Readonly<{ position: Point; yaw: number }>;
  /** Where the sink's looping emitter stands (the map's first spawn point, beside it). */
  emitter: Point;
  /**
   * The ground height under `(x, y)`: the highest terrain, static or liquid surface; `NaN` where there is none. The
   * layout keeps every eye above it.
   */
  groundAt: (x: number, y: number) => number;
  /** The map's first liquid block, if it has one: its xy rectangle and its surface height. */
  liquid?: Readonly<{
    max: readonly [number, number];
    min: readonly [number, number];
    surfaceZ: number;
  }>;
  /** The mission's `Sun.azimuth`, degrees clockwise from north. */
  sunAzimuth: number;
  /** The mission's sun elevation, degrees over the horizon (`sunward` pitches toward it; 25 when absent). */
  sunElevation?: number;
  /** The tall static shape the `sunward` pose looks past at the sun (see {@link SunwardCaster}), when the map has one. */
  sunwardCaster?: SunwardCaster;
  /**
   * The terrain/static height under `(x, y)` without liquid surfaces (`NaN` where there is none). When the bot spawns
   * submerged below `liquid.surfaceZ` (e.g. world_3), the `bot` pose sits under water beside the bot using this ground.
   */
  terrainAt?: (x: number, y: number) => number;
}>;

/**
 * The turns, in degrees from the sun's side, the `fx` frame tries around the bot (T-450 final validator): the sun's side
 * first, then ever further round.
 */
const FX_TURNS = [0, 45, -45, 90, -90, 135, -135, 180] as const;

/** The distances, metres from the bot, of the ring anchors the `fx` frame tries after the bot and the emitter. */
const FX_RINGS = [12, 24] as const;

/** Samples along a sight line the `fx` frame tests against the ground. */
const SIGHT_SAMPLES = 32;

/**
 * A caster for the `sunward` pose: a static shape at least `SUNWARD_MIN_HEIGHT` tall near the bot (world_1's rib bones
 * and skull), its footprint centre on the ground (Torque x, y), its base and its height, metres.
 */
export type SunwardCaster = Readonly<{
  base: number;
  centre: readonly [number, number];
  height: number;
  name: string;
}>;

/** The least height of a `sunward` caster, metres (a bot is about 2 m tall; beams need a caster well above the eye). */
export const SUNWARD_MIN_HEIGHT = 8;

/** How far the `sunward` eye steps across the sun's line, as a share of its distance back from the caster. */
const SUNWARD_SIDE = -0.3;

/** How high above the ground an eye is kept, at least. */
const EYE_CLEARANCE = 1.5;

/** Formats a number for the pose text: two decimals are 1 cm, finer than any pose needs. */
const fixed = (value: number) => {
  const text = value.toFixed(2);

  return text === '-0.00' ? '0.00' : text;
};

/** The dev camera's text for an eye and a target. */
export const poseText = (eye: Point, target: Point) =>
  `${eye.map(fixed).join(',')};${target.map(fixed).join(',')};${FOV}`;

/** A unit horizontal vector at `degrees` clockwise from north. */
const heading = (degrees: number): readonly [number, number] => {
  const radians = (degrees * Math.PI) / 180;

  return [Math.sin(radians), Math.cos(radians)];
};

/**
 * The sun's flat direction from its azimuth and elevation, and the elevation folded under 90 (swamp's 170 is a sun 10
 * degrees up behind the zenith, seen the other way).
 */
const sunFrame = (azimuth: number, elevation: number) => {
  const raised = elevation > 90 ? 180 - elevation : elevation;
  const [hx, hy] = heading(elevation > 90 ? azimuth + 180 : azimuth);

  return {
    raised: Math.max(0, Math.min(89, raised)),
    toward: [hx, hy] as const
  };
};

/**
 * The `sunward` eye (T-450 fix wave, light shafts): 1.8 m above the ground on the far side of `caster` from the sun, at
 * the distance where the line to the sun crosses the caster at 0.6 of its height, so the sun stands behind the caster's
 * upper part and its beams reach the eye between the ribs or around the skull; with no caster, 12 m on the bot's far side
 * from the sun. Returns the eye, the pitch (0.6 of the sun's elevation, the sun in the upper frame) and the flat
 * direction toward the sun.
 */
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
export const sunwardEye = (
  bot: Point,
  groundAt: SinkLayoutInputs['groundAt'],
  azimuth: number,
  elevation: number,
  caster?: SunwardCaster
): { eye: Point; pitch: number; toward: readonly [number, number] } => {
  const { raised, toward } = sunFrame(azimuth, elevation);
  const pitch = (raised * 0.6 * Math.PI) / 180;
  const slope = Math.tan((Math.max(raised, 5) * Math.PI) / 180);
  /** 1.8 m above the ground at `(x, y)`, or above `fallback` where there is none. */
  const eyeAt = (x: number, y: number, fallback: number): Point => {
    const ground = groundAt(x, y);

    return [x, y, (Number.isFinite(ground) ? ground : fallback) + 1.8];
  };

  if (caster !== undefined) {
    const aim = caster.base + caster.height * 0.6;
    // Off the sun's line by `SUNWARD_SIDE` of the distance back, to the right of the sun: the caster's shadow then
    // crosses the view on a slant beside the sun instead of hiding behind the caster itself.
    const across = [toward[1], -toward[0]] as const;
    // The eye's own ground is unknown until placed: start from the caster's base, then settle twice.
    let back = Math.max(6, (aim - caster.base - 1.8) / slope);
    let eye = eyeAt(
      caster.centre[0] - toward[0] * back + across[0] * back * SUNWARD_SIDE,
      caster.centre[1] - toward[1] * back + across[1] * back * SUNWARD_SIDE,
      caster.base
    );

    for (let pass = 0; pass < 2; pass += 1) {
      back = Math.max(6, (aim - eye[2]) / slope);
      eye = eyeAt(
        caster.centre[0] - toward[0] * back + across[0] * back * SUNWARD_SIDE,
        caster.centre[1] - toward[1] * back + across[1] * back * SUNWARD_SIDE,
        caster.base
      );
    }

    return { eye, pitch, toward };
  }

  return {
    eye: eyeAt(bot[0] - toward[0] * 12, bot[1] - toward[1] * 12, bot[2]),
    pitch,
    toward
  };
};

/**
 * The layout of the sink on one map. The `bot` pose stands on the sun's side of the bot, so the bot is lit from the
 * front; `emitter` looks at the looping emitter from its sun side; the explosion lands behind the bot, the strike
 * further out; the `liquid` pose looks from above the bot at the nearest point of the liquid block (or straight ahead when the map
 * has none); `sky` looks from the bot's head towards the sun, low over the horizon; `overview` looks down at the bot from
 * high on the sun's side.
 */
// spec: docs/specs/game/scenes/validation.md#the-kitchen-sink-scene
export const sinkLayout = ({
  bot,
  emitter,
  groundAt,
  liquid,
  sunAzimuth,
  sunElevation = 25,
  sunwardCaster,
  terrainAt
}: SinkLayoutInputs): SinkLayout => {
  const [bx, by, bz] = bot.position;
  // The direction from the bot towards the sun, flat: the sun's azimuth is where the sun stands.
  const [sx, sy] = heading(sunAzimuth);
  // To the right of that direction (clockwise by 90 degrees).
  const [rx, ry] = heading(sunAzimuth + 90);
  /** `z` at least `clearance` above the ground at `(x, y)`; `fallback` where there is no ground. */
  const above = (
    x: number,
    y: number,
    z: number,
    clearance = EYE_CLEARANCE
  ) => {
    const ground = groundAt(x, y);

    return Number.isFinite(ground) ? Math.max(z, ground + clearance) : z;
  };
  /** The ground at `(x, y)`, or the bot's height where there is none. */
  const onGround = (x: number, y: number): Point => {
    const ground = groundAt(x, y);

    return [x, y, Number.isFinite(ground) ? ground : bz];
  };
  /**
   * Whether the line from `eye` to `target` stays above the ground (the highest surface under it) over its first 90 %:
   * the last stretch is the target's own column, which a bot under a roof would fail.
   */
  const inSight = (eye: Point, target: Point) => {
    for (let index = 1; index < SIGHT_SAMPLES; index += 1) {
      const t = (index / SIGHT_SAMPLES) * 0.9;
      const x = eye[0] + (target[0] - eye[0]) * t;
      const y = eye[1] + (target[1] - eye[1]) * t;
      const ground = groundAt(x, y);

      if (
        Number.isFinite(ground) &&
        eye[2] + (target[2] - eye[2]) * t < ground - 0.05
      )
        return false;
    }

    return true;
  };
  const head: Point = [bx, by, bz + 1.6];
  const chest: Point = [bx, by, bz + 1.1];
  // Behind the bot as the `bot` pose sees it, so the bot stands between the eye and the blast.
  const explosion = onGround(bx - sx * 8, by - sy * 8);
  const strike: readonly [number, number] = [
    bx + sx * 20 + rx * 8,
    by + sy * 20 + ry * 8
  ];
  const botSubmerged =
    liquid !== undefined &&
    bx >= liquid.min[0] &&
    bx <= liquid.max[0] &&
    by >= liquid.min[1] &&
    by <= liquid.max[1] &&
    bz < liquid.surfaceZ;
  const botEyeX = bx + sx * 7 + rx * 2;
  const botEyeY = by + sy * 7 + ry * 2;
  const botEyeZ = (() => {
    if (liquid === undefined || terrainAt === undefined || !botSubmerged)
      return above(botEyeX, botEyeY, bz + 3);

    const floor = terrainAt(botEyeX, botEyeY);
    const wanted = Math.min(bz + 3, liquid.surfaceZ - EYE_CLEARANCE);

    return Number.isFinite(floor)
      ? Math.max(wanted, floor + EYE_CLEARANCE)
      : wanted;
  })();
  const botEye: Point = [botEyeX, botEyeY, botEyeZ];
  const [ex, ey, ez] = emitter;
  const emitterEye: Point = [
    ex + sx * 12 - rx * 4,
    ey + sy * 12 - ry * 4,
    above(ex + sx * 12 - rx * 4, ey + sy * 12 - ry * 4, ez + 5)
  ];
  const overviewEye: Point = [
    bx + sx * 60,
    by + sy * 60,
    above(bx + sx * 60, by + sy * 60, bz + 45, 10)
  ];
  // The nearest point of the liquid block to the bot, at its surface; straight ahead of the bot when there is none.
  const liquidTarget: Point =
    liquid === undefined
      ? [bx - sx * 30, by - sy * 30, bz]
      : [
          Math.min(liquid.max[0], Math.max(liquid.min[0], bx)),
          Math.min(liquid.max[1], Math.max(liquid.min[1], by)),
          liquid.surfaceZ
        ];
  const liquidEye: Point = [
    bx,
    by,
    above(bx, by, Math.max(bz, liquidTarget[2]) + 12, 6)
  ];
  // The liquid pose must not look straight down at the bot's own feet: aim at least 25 m out.
  const flat = Math.hypot(liquidTarget[0] - bx, liquidTarget[1] - by);
  const liquidAim: Point =
    flat >= 25
      ? liquidTarget
      : [
          bx + (flat === 0 ? -sx : (liquidTarget[0] - bx) / flat) * 25,
          by + (flat === 0 ? -sy : (liquidTarget[1] - by) / flat) * 25,
          liquidTarget[2]
        ];
  const skyTarget: Point = [bx + sx * 200, by + sy * 200, head[2] + 25];
  // The static weapon effects' frame (T-463): the projectile on one side of the anchor, the explosion on the other, the
  // eye on the sun's side. T-450 final validator: on metalworld_2 the bot stands under a deck roof, and the sun-side eye
  // stood over that roof and saw neither effect. The frame turns around its anchor in 45 degree steps (the sun's side
  // first, so a map whose first frame is clear keeps it) and takes the first whose eye needs no lift, whose explosion
  // lands on the anchor's own floor, and whose sight lines to the explosion, the projectile and the anchor clear the
  // ground. The anchor is the bot first, then the emitter point, then points 12 and 24 m around the bot, each only where
  // nothing stands over it (the highest surface there is its own floor); none: the bot's sun-side frame.
  /** The `fx` frame around `anchor` turned `turn` degrees from the sun's side, and whether it is clear. */
  const fxFrame = (anchor: Point, turn: number) => {
    const [ax, ay, az] = anchor;
    const [ux, uy] = heading(sunAzimuth + turn);
    const [vx, vy] = heading(sunAzimuth + turn + 90);
    const projectile: Point = [
      ax + vx * 5,
      ay + vy * 5,
      above(ax + vx * 5, ay + vy * 5, az + 2.5, 2.5)
    ];
    // 5 m to the side and 1.5 m toward the eye: inside the explosion light's 6 m datablock radius of the anchor, on its
    // camera side, so the light falls on the bot's visible side at dusk, and the cloud stays beside the bot (T-450 final
    // validator; 1 m closer, the held cloud covered the bot).
    const blast = onGround(ax - vx * 5 + ux * 1.5, ay - vy * 5 + uy * 1.5);
    const middle: Point = [
      (projectile[0] + blast[0]) / 2,
      (projectile[1] + blast[1]) / 2,
      (projectile[2] + blast[2]) / 2
    ];
    const wanted = middle[2] + 5;
    const eye: Point = [
      middle[0] + ux * 16,
      middle[1] + uy * 16,
      above(middle[0] + ux * 16, middle[1] + uy * 16, wanted)
    ];
    const open = groundAt(ax, ay);
    const clear =
      (!Number.isFinite(open) || open - az < 1) &&
      eye[2] - wanted < 0.5 &&
      Math.abs(blast[2] - az) < 1 &&
      [
        [blast[0], blast[1], blast[2] + 0.5],
        projectile,
        [ax, ay, az + 1.1]
      ].every((target) => inSight(eye, target as Point));

    return {
      blast,
      clear,
      eye,
      flight: [-vx, -vy, 0] as Point,
      middle,
      projectile
    };
  };
  const anchors: Point[] = [bot.position, emitter];

  for (const radius of FX_RINGS) {
    for (const turn of FX_TURNS)
      anchors.push(onGround(...offsetAt(turn, radius)));
  }

  /** The point `radius` metres from the bot towards `turn` degrees from the sun's side. */
  function offsetAt(turn: number, radius: number): readonly [number, number] {
    const [hx, hy] = heading(sunAzimuth + turn);

    return [bx + hx * radius, by + hy * radius];
  }

  const fx =
    anchors
      .flatMap((anchor) => FX_TURNS.map((turn) => ({ anchor, turn })))
      .map(({ anchor, turn }) => fxFrame(anchor, turn))
      .find((frame) => frame.clear) ?? fxFrame(bot.position, 0);

  // `sunward` (T-450 fix wave, light shafts): an eye at bot height looking toward the sun past a caster, so the beams
  // between casters show (`sunwardEye`); pitched up to 0.6 of the sun's elevation, so the sun sits in the upper frame.
  const sunward = sunwardEye(
    bot.position,
    groundAt,
    sunAzimuth,
    sunElevation,
    sunwardCaster
  );
  const sunwardTarget: Point = [
    sunward.eye[0] + sunward.toward[0] * 60,
    sunward.eye[1] + sunward.toward[1] * 60,
    sunward.eye[2] + 60 * Math.tan(sunward.pitch)
  ];

  return {
    emitter,
    explosion,
    // The projectile flies towards the bot, so its trail streams away to the left, out of the explosion's way.
    fx: { explosion: fx.blast, flight: fx.flight, projectile: fx.projectile },
    poses: {
      bot: poseText(botEye, chest),
      emitter: poseText(emitterEye, [ex, ey, ez + 2]),
      fx: poseText(fx.eye, fx.middle),
      liquid: poseText(liquidEye, liquidAim),
      overview: poseText(overviewEye, chest),
      sky: poseText(
        [head[0], head[1], above(head[0], head[1], head[2])],
        skyTarget
      ),
      sunward: poseText(sunward.eye, sunwardTarget)
    },
    strike,
    sunwardCaster: sunwardCaster ?? null
  };
};

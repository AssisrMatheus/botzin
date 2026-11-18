// The datablock shapes and the vector the effect kits take (T-386). They are shapes only: the values are the match's ported
// datablocks (`scenes/match/data/datablocks.ts`, which re-exports these types), so a kit imports nothing from a scene.

/** A `DebrisData` datablock (`debris.cc:40`). */
export type DebrisBlock = {
  readonly cite: string;
  readonly data: {
    readonly baseRadius: number;
    readonly bounceVariance: number;
    readonly elasticity: number;
    readonly emitters: readonly string[];
    readonly explodeOnMaxBounce: boolean;
    readonly explosion: string;
    readonly fade: boolean;
    readonly friction: number;
    readonly gravModifier: number;
    readonly ignoreWater: boolean;
    readonly lifetime: number;
    readonly lifetimeVariance: number;
    readonly maxSpinSpeed: number;
    readonly minSpinSpeed: number;
    readonly numBounces: number;
    readonly shapeFile: string;
    readonly snapOnMaxBounce: boolean;
    readonly staticOnMaxBounce: boolean;
    readonly terminalVelocity: number;
    readonly useRadiusMass: boolean;
    readonly velocity: number;
    readonly velocityVariance: number;
  };
};

/** A `SplashData` datablock (`splash.cc:36`). */
export type SplashBlock = {
  readonly cite: string;
  readonly data: {
    readonly acceleration: number;
    readonly colors: readonly (readonly number[])[];
    readonly delayMs: number;
    readonly ejectionAngle: number;
    readonly ejectionFreq: number;
    readonly emitters: readonly string[];
    readonly height: number;
    readonly lifetimeMs: number;
    readonly numSegments: number;
    readonly ringLifetime: number;
    readonly startRadius: number;
    readonly texFactor: number;
    readonly texture: string;
    readonly texWrap: number;
    readonly times: readonly number[];
    readonly velocity: number;
    readonly width: number;
  };
};

/** A vector. */
export type Vector = [number, number, number];

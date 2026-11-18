/** Scalar operations used to build the same reflection expressions for the shader and for numeric parity checks. */
export type ReflectionMath<T> = {
  readonly add: (a: T, b: T) => T;
  readonly clamp: (x: T, low: number, high: number) => T;
  readonly cos: (x: T) => T;
  readonly div: (a: T, b: T) => T;
  readonly literal: (value: number) => T;
  readonly maxZero: (x: T) => T;
  readonly mul: (a: T, b: T) => T;
  readonly pow: (a: T, exponent: number) => T;
  readonly sin: (x: T) => T;
  readonly sqrt: (x: T) => T;
  readonly sub: (a: T, b: T) => T;
};

/** Three scalar coordinates, in any orthonormal coordinate system. */
export type ReflectionVector<T> = readonly [T, T, T];

/** Vertex colour from `bin:0x607bd0..0x607d8e`; `up` selects the vertical axis. */
export const waterSpecularVertex = <T>(
  eye: ReflectionVector<T>,
  vertex: ReflectionVector<T>,
  sunDirection: ReflectionVector<T>,
  up: 0 | 1 | 2,
  colour: readonly [number, number, number, number],
  power: number,
  m: ReflectionMath<T>
): readonly [T, T, T, T] => {
  /** Normalises one vector. */
  const normalise = (v: ReflectionVector<T>): ReflectionVector<T> => {
    const length = m.sqrt(
      m.add(m.add(m.mul(v[0], v[0]), m.mul(v[1], v[1])), m.mul(v[2], v[2]))
    );

    return [m.div(v[0], length), m.div(v[1], length), m.div(v[2], length)];
  };
  const view = normalise([
    m.sub(eye[0], vertex[0]),
    m.sub(eye[1], vertex[1]),
    m.sub(eye[2], vertex[2])
  ]);
  const sun = normalise(sunDirection);
  const half = normalise([
    m.sub(view[0], sun[0]),
    m.sub(view[1], sun[1]),
    m.sub(view[2], sun[2])
  ]);
  const factor = m.pow(m.maxZero(half[up]), power);
  /** Applies the exponent to one clamped colour channel. */
  const channel = (value: number) =>
    m.clamp(m.mul(m.literal(value), factor), 0, 1);

  return [
    channel(colour[0]),
    channel(colour[1]),
    channel(colour[2]),
    channel(colour[3])
  ];
};

/** Environment vertex colour from `bin:0x605331..0x6053d4`, with fluid-space X and Y. */
export const waterEnvironmentVertex = <T>(
  x: T,
  y: T,
  phase: T,
  intensity: number,
  m: ReflectionMath<T>
): readonly [T, T, T, T] => {
  const period = m.literal(150);
  const swing = m.add(
    m.mul(
      m.add(
        m.cos(m.add(m.div(x, period), phase)),
        m.sin(m.add(m.div(y, period), phase))
      ),
      m.literal(0.15)
    ),
    m.literal(0.5)
  );
  const one = m.literal(1);

  return [one, one, one, m.mul(swing, m.literal(intensity))];
};

// The probe GI's GPU side (T-464; global-illumination.md "3. Probe GI baked against the static BVH", "Probe GI as built"):
// the storage buffers of a layout and the kernels that fill them against the static BVH, all `wgslTagFn` code as
// three-mesh-bvh's own kernels are written (ADR 0027 Decision 5):
//   - relocation (geometry-only, at load): a probe whose first hits are more than `backfaceRatio` back faces is inside
//     geometry; it moves half a spacing toward its open directions, and is switched off if it is still inside;
//   - the Ultra visibility tile (geometry-only, at load): per probe an 8x8 octahedral tile of the mean and mean square
//     of the hit distance (DDGI's Chebyshev test, `majercik-2019-ddgi`), kept in the display buffer's tail;
//   - one bounce pass per bounce, in probe blocks of 256: `trace` (one invocation per probe ray: closest hit, the sun at
//     the hit through one any-hit ray, the previous bounce gathered at the hit, the sky from the probe sky coefficients
//     on a miss) then `project` (one invocation per probe: the rays onto folded SH9 of irradiance, 7 `vec4`);
//   - `keep` and `blend` (`display = mix( previous, target, t )`, ADR 0028 Decision 7).
// The gather (`createProbeGather`) is one WGSL function per irradiance buffer, used both by a bounce pass at its hits
// and by the materials per fragment (the fragment stage then binds two more storage buffers: the layout and the display
// copy, its visibility tail included). Ray sets are indexed by probe and ray only (no frame index, ADR 0028 Decision 10).
// Every formula has a CPU twin in `probe-grid.ts`.
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
import * as bvhWebgpu from 'three-mesh-bvh/webgpu';
import { Fn, If, instanceIndex, mix, storage, uint, uniform } from 'three/tsl';
import {
  type ComputeNode,
  type Node,
  StorageBufferAttribute,
  Vector3,
  type WebGPURenderer
} from 'three/webgpu';

import type { StaticBvh } from './static-bvh.ts';

import {
  BAND_CONVOLUTION,
  BASIS,
  CHUNK_PROBES,
  type ProbeLayout,
  SH_VEC4,
  VISIBILITY_TILE
} from './probe-grid.ts';
import { FOLD } from './sky-ambient-sh.ts';

/** The library's WGSL template tag and ray structs (exported by 0.9.18's `webgpu/index.js`, absent from its `.d.ts`). */
const { rayIntersectionResultStruct, rayStruct, wgslTagFn } =
  bvhWebgpu as unknown as {
    readonly rayIntersectionResultStruct: unknown;
    readonly rayStruct: unknown;
    readonly wgslTagFn: unknown;
  };
/** A WGSL function call: a node with `compute` (TSL method chaining, `ComputeNode.js:318`). */
type Call = Node & {
  readonly compute: (
    count: number,
    workgroup: number[]
  ) => { readonly setName: (name: string) => Kernel };
};
/** A dispatchable compute node (r187 `ComputeNode`), as this module uses it. */
type Kernel = ComputeNode;
/** The `wgslTagFn` template tag, typed for this module. */
const wgsl = wgslTagFn as (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => (...params: unknown[]) => Call;

/** Builds a `wgslTagFn` from code with `$NAME` placeholders, each replaced by its node or function as an include. */
const tagged = (code: string, map: Readonly<Record<string, unknown>>) => {
  const keys = Object.keys(map).sort(
    (left, right) => right.length - left.length
  );
  const pattern = new RegExp(
    `(${keys.map((key) => key.replace('$', '\\$')).join('|')})(?![A-Z])`,
    'u'
  );
  const strings: string[] = [];
  const values: unknown[] = [];
  let text = '';

  for (const part of code.split(pattern)) {
    if (Object.hasOwn(map, part)) {
      strings.push(text);
      text = '';
      values.push(map[part]);
    } else {
      text += part;
    }
  }
  strings.push(text);

  return wgsl(
    Object.assign([...strings], {
      raw: [...strings]
    }),
    ...values
  );
};

/** A WGSL float literal (always with a point). */
const f = (value: number) =>
  Number.isInteger(value) ? value.toFixed(1) : String(value);

/** Ray `i` of `count` over the sphere, turned by `rotation` (twin of `sphereRayInto`). */
const sphereRayFn = wgsl`
  fn bz_sphereRay( i: u32, count: u32, rotation: f32 ) -> vec3f {
    let y = 1.0 - ( 2.0 * f32( i ) + 1.0 ) / f32( count );
    let r = sqrt( max( 0.0, 1.0 - y * y ) );
    let a = 6.28318530718 * fract( f32( i ) * 0.61803398875 + rotation );
    return vec3f( r * cos( a ), y, r * sin( a ) );
  }
`;

/** A probe's ray-set rotation (twin of `probeRotation`). */
const probeRotationFn = wgsl`
  fn bz_probeRotation( p: u32 ) -> f32 {
    return fract( f32( p ) * 0.75487766625 );
  }
`;

/** Octahedral map of a unit direction to [0, 1]^2 (twin of `octEncodeInto`). */
const octEncodeFn = wgsl`
  fn bz_octEncode( d: vec3f ) -> vec2f {
    var uv = vec2f( d.x, d.z ) / ( abs( d.x ) + abs( d.y ) + abs( d.z ) );
    if ( d.y < 0.0 ) {
      uv = ( 1.0 - abs( uv.yx ) ) * select( vec2f( -1.0 ), vec2f( 1.0 ), uv >= vec2f( 0.0 ) );
    }
    return uv * 0.5 + 0.5;
  }
`;

/** The unit direction of an octahedral coordinate (twin of `octDecodeInto`). */
const octDecodeFn = wgsl`
  fn bz_octDecode( uv: vec2f ) -> vec3f {
    var xz = uv * 2.0 - 1.0;
    let y = 1.0 - abs( xz.x ) - abs( xz.y );
    if ( y < 0.0 ) {
      xz = ( 1.0 - abs( xz.yx ) ) * select( vec2f( -1.0 ), vec2f( 1.0 ), xz >= vec2f( 0.0 ) );
    }
    return normalize( vec3f( xz.x, y, xz.y ) );
  }
`;

/** A zeroed `vec4` storage buffer of `count` elements. */
const vec4Buffer = (count: number) =>
  new StorageBufferAttribute(new Float32Array(count * 4), 4);

/**
 * The buffers of one layout: `layout` (the probes' positions, `w` 1 active and 0 off, then one `vec4` per column with
 * the ground height in `y`), the irradiance copies (display with the Ultra visibility tail, target, previous and the
 * bounce scratch), and `rays` (one chunk's ray results, then the nine probe sky coefficients). Packed so a material
 * binds two storage buffers and a bounce pass at most eight with the BVH's four (WebGPU's default per-stage limit).
 */
// spec: docs/modern-rendering/global-illumination.md#probe-gi-as-built-t-464
export const createProbeBuffers = (
  layout: ProbeLayout,
  {
    bounces,
    rays,
    visibility
  }: {
    readonly bounces: number;
    readonly rays: number;
    readonly visibility: boolean;
  }
) => {
  const columns = layout.side * layout.side;
  const layoutArray = new Float32Array((layout.count + columns) * 4);

  layoutArray.set(layout.positions, 0);
  layoutArray.set(layout.columns, layout.count * 4);

  const irradiance = layout.count * SH_VEC4;
  // Two visibility texels (mean, mean square) per `vec4`.
  const visibilityVec4 = visibility
    ? (layout.count * VISIBILITY_TILE * VISIBILITY_TILE) / 2
    : 0;
  const scratchCount = Math.min(2, Math.max(0, bounces - 1));
  const all = {
    display: vec4Buffer(irradiance + visibilityVec4),
    layout: new StorageBufferAttribute(layoutArray, 4),
    previous: vec4Buffer(irradiance),
    rays: vec4Buffer(CHUNK_PROBES * rays + 9),
    scratch: Array.from({ length: scratchCount }, () => vec4Buffer(irradiance)),
    target: vec4Buffer(irradiance)
  };

  return {
    ...all,
    /** Bytes held on the GPU. */
    bytes: () =>
      [
        all.display,
        all.layout,
        all.previous,
        all.rays,
        all.target,
        ...all.scratch
      ].reduce((sum, buffer) => sum + buffer.array.byteLength, 0),
    /** Frees every buffer. */
    dispose: () => {
      for (const buffer of [
        all.display,
        all.layout,
        all.previous,
        all.rays,
        all.target,
        ...all.scratch
      ]) {
        buffer.dispose();
      }
    },
    /** `vec4` elements of one irradiance copy. */
    irradiance,
    /** Elements of the layout buffer. */
    layoutCount: layout.count + columns,
    /** Index of the first sky coefficient in `rays`. */
    skyOffset: CHUNK_PROBES * rays,
    visibilityVec4
  };
};

/** The buffers of a layout. */
export type ProbeBuffers = ReturnType<typeof createProbeBuffers>;

let gatherSerial = 0;

/** The WGSL constants of a layout, inlined into the gather. */
const layoutConstants = (layout: ProbeLayout) => {
  const heights = layout.layerHeights;
  const layers = heights.length;
  const low = heights[0] ?? 1;
  const high = heights[layers - 1] ?? low;

  return {
    count: layout.count,
    invLogRatio: high > low ? 1 / Math.log(high / low) : 0,
    lastColumn: layout.side - 1,
    layers,
    low,
    ox: layout.origin[0],
    oy: layout.origin[1],
    side: layout.side,
    spacing: layout.spacing,
    top: high
  };
};

/** One SH9 irradiance evaluation of probe `q` from `buffer` (seven packed `vec4`s), at unit normal `n`. */
const shEvalBody = (buffer: unknown) => wgsl`
  fn bz_shEval_${String(gatherSerial)}( q: u32, n: vec3f ) -> vec3f {
    let b = q * 7u;
    let a0 = ${buffer}[ b ];
    let a1 = ${buffer}[ b + 1u ];
    let a2 = ${buffer}[ b + 2u ];
    let a3 = ${buffer}[ b + 3u ];
    let a4 = ${buffer}[ b + 4u ];
    let a5 = ${buffer}[ b + 5u ];
    let a6 = ${buffer}[ b + 6u ];
    let e = a0.xyz
      + vec3f( a0.w, a1.x, a1.y ) * n.y
      + vec3f( a1.z, a1.w, a2.x ) * n.z
      + a2.yzw * n.x
      + a3.xyz * ( n.x * n.y )
      + vec3f( a3.w, a4.x, a4.y ) * ( n.y * n.z )
      + vec3f( a4.z, a4.w, a5.x ) * ( 3.0 * n.z * n.z - 1.0 )
      + a5.yzw * ( n.x * n.z )
      + a6.xyz * ( n.x * n.x - n.y * n.y );
    return max( e, vec3f( 0.0 ) );
  }
`;

/**
 * The gather of one irradiance buffer: `fn( p: vec3f, n: vec3f, bias: f32 ) -> vec4f`, the irradiance at world point
 * `p` with unit normal `n` (rgb) and how far inside the grid the point is (a, 1 inside, 0 beyond one spacing outside or
 * the top layer's height above it). The eight probes around `p + n bias` in (x, z, height above the ground), each
 * weighted by trilinear position, by DDGI's smooth back-face term, and with `visibility` (Ultra, the material gather) by
 * the Chebyshev test of its distance tile; switched-off probes take no weight. Twin of `probeCellInto`.
 */
// spec: docs/modern-rendering/global-illumination.md#shading
export const createProbeGather = (
  layout: ProbeLayout,
  layoutNode: Node,
  irradianceNode: Node,
  visibility: null | { readonly node: Node; readonly offset: number }
) => {
  gatherSerial += 1;

  const c = layoutConstants(layout);
  const evalFn = shEvalBody(irradianceNode);
  const tile = VISIBILITY_TILE;
  const visibilityCode =
    visibility === null
      ? ''
      : `
      {
        let uv = clamp( $OCT( -dir ) * ${f(tile)} - 0.5, vec2f( 0.0 ), vec2f( ${f(tile - 1)} ) );
        let t0 = vec2u( floor( uv ) );
        let t1 = min( t0 + 1u, vec2u( ${String(tile - 1)}u ) );
        let tw = uv - floor( uv );
        let tb = q * ${String(tile * tile)}u;
        let m00 = $VIS( tb + t0.y * ${String(tile)}u + t0.x );
        let m10 = $VIS( tb + t0.y * ${String(tile)}u + t1.x );
        let m01 = $VIS( tb + t1.y * ${String(tile)}u + t0.x );
        let m11 = $VIS( tb + t1.y * ${String(tile)}u + t1.x );
        let m = mix( mix( m00, m10, tw.x ), mix( m01, m11, tw.x ), tw.y );
        if ( dist > m.x ) {
          let variance = abs( m.y - m.x * m.x );
          let dd = dist - m.x;
          let cheb = variance / ( variance + dd * dd );
          w = w * max( cheb * cheb * cheb, 0.0 );
        }
      }`;
  const name = `bz_probeGather_${String(gatherSerial)}`;
  // The visibility texel reader: two texels per `vec4` in the display buffer's tail.
  const visReader =
    visibility === null
      ? null
      : wgsl`
    fn bz_probeVis_${String(gatherSerial)}( texel: u32 ) -> vec2f {
      let v = ${visibility.node}[ ${String(visibility.offset)}u + texel / 2u ];
      return select( v.xy, v.zw, ( texel & 1u ) == 1u );
    }
  `;
  const layersMinusTwo = Math.max(0, c.layers - 2);
  const layerCode =
    c.layers > 1
      ? `let lc = clamp( log( max( h, ${f(c.low)} ) / ${f(c.low)} ) * ${f(c.invLogRatio)} * ${f(c.layers - 1)}, 0.0, ${f(c.layers - 1)} );`
      : 'let lc = 0.0;';
  // Built as one template so the reader functions enter as includes.
  const body = `
  fn ${name}( pIn: vec3f, n: vec3f, bias: f32 ) -> vec4f {
    let p = pIn + n * bias;
    let gx = ( p.x - ${f(c.ox)} ) / ${f(c.spacing)} - 0.5;
    let gz = ( -p.z - ${f(c.oy)} ) / ${f(c.spacing)} - 0.5;
    let last = ${f(c.lastColumn)};
    let i = u32( clamp( floor( gx ), 0.0, last - 1.0 ) );
    let j = u32( clamp( floor( gz ), 0.0, last - 1.0 ) );
    let wx = clamp( gx - f32( i ), 0.0, 1.0 );
    let wz = clamp( gz - f32( j ), 0.0, 1.0 );
    let c00 = ${String(c.count)}u + j * ${String(c.side)}u + i;
    let g = mix(
      mix( $LAYOUT[ c00 ].y, $LAYOUT[ c00 + 1u ].y, wx ),
      mix( $LAYOUT[ c00 + ${String(c.side)}u ].y, $LAYOUT[ c00 + ${String(c.side + 1)}u ].y, wx ),
      wz
    );
    let h = p.y - g;
    ${layerCode}
    let l = min( u32( floor( lc ) ), ${String(layersMinusTwo)}u );
    let wl = lc - f32( l );
    var sum = vec3f( 0.0 );
    var wsum = 0.0;
    for ( var k = 0u; k < 8u; k = k + 1u ) {
      let di = k & 1u;
      let dj = ( k >> 1u ) & 1u;
      let dl = ( k >> 2u ) & 1u;
      let li = min( l + dl, ${String(c.layers - 1)}u );
      let q = ( li * ${String(c.side)}u + j + dj ) * ${String(c.side)}u + i + di;
      var w = select( 1.0 - wx, wx, di == 1u ) * select( 1.0 - wz, wz, dj == 1u ) * select( 1.0 - wl, wl, dl == 1u );
      let probe = $LAYOUT[ q ];
      if ( probe.w < 0.5 || w <= 0.0 ) {
        continue;
      }
      let toProbe = probe.xyz - p;
      let dist = length( toProbe );
      let dir = toProbe / max( dist, 0.0001 );
      let facing = ( dot( dir, n ) + 1.0 ) * 0.5;
      w = w * ( facing * facing + 0.2 );${visibilityCode}
      sum = sum + $EVAL( q, n ) * w;
      wsum = wsum + w;
    }
    let outX = max( max( -0.5 - gx, gx - last - 0.5 ), 0.0 );
    let outZ = max( max( -0.5 - gz, gz - last - 0.5 ), 0.0 );
    let above = max( 0.0, ( h - ${f(c.top)} ) / ${f(c.top)} );
    let inside = max( 0.0, 1.0 - max( max( outX, outZ ), above ) );
    if ( wsum <= 0.00001 ) {
      return vec4f( 0.0 );
    }
    return vec4f( sum / wsum, inside );
  }
`;
  return tagged(body, {
    $EVAL: evalFn,
    $LAYOUT: layoutNode,
    $OCT: octEncodeFn,
    $VIS: visReader
  });
};

/** The bake's live values, written in place between dispatches. */
const bakeUniforms = () => ({
  backfaceRatio: uniform(0.25),
  emissiveScale: uniform(1),
  maxMove: uniform(4),
  offset: uniform(0, 'uint'),
  range: uniform(192),
  rays: uniform(64, 'uint'),
  /** T-467: how much the anchored probe sky keeps the sky's own hue (1) over the mission ambient's per channel (0). */
  skyHue: uniform(0),
  /** For the GPU sky path: the up irradiance the ambient anchors to, over the sky SH's own (computed in the kernel). */
  skyLevel: uniform(new Vector3(1, 1, 1)),
  sunBias: uniform(0.05),
  sunRadiance: uniform(new Vector3()),
  toSun: uniform(new Vector3(0, 1, 0))
});

/** The bake's uniforms. */
export type ProbeBakeUniforms = ReturnType<typeof bakeUniforms>;

/**
 * The kernels of one layout over the static BVH (`shaded`: it must carry `albedo` and `emissive`). `bounces` bounce
 * passes: bounce `b` reads the previous one's copy (none for the first) and writes the target on the last, a scratch
 * copy before; `chunks()` counts `bounces x blocks`, and chunk `index` runs bounce `floor( index / blocks )`.
 */
// spec: docs/modern-rendering/global-illumination.md#bake
export const createProbeBakes = (
  bvh: StaticBvh,
  layout: ProbeLayout,
  buffers: ProbeBuffers,
  { bounces, rays }: { readonly bounces: number; readonly rays: number }
) => {
  const values = bakeUniforms();
  const c = layoutConstants(layout);
  const blocks = Math.ceil(layout.count / CHUNK_PROBES);
  const layoutRead = storage(
    buffers.layout,
    'vec4',
    buffers.layoutCount
  ).toReadOnly();
  const layoutWrite = storage(buffers.layout, 'vec4', buffers.layoutCount);
  const raysNode = storage(buffers.rays, 'vec4', CHUNK_PROBES * rays + 9);
  const raysRead = storage(
    buffers.rays,
    'vec4',
    CHUNK_PROBES * rays + 9
  ).toReadOnly();
  const sky = buffers.skyOffset;
  const attributes = bvh.attributes;
  const pi = Math.PI;

  /** Sky radiance (and irradiance) from the nine radiance-ready coefficients in the rays buffer's tail. */
  const skyFn = wgsl`
    fn bz_probeSky( d: vec3f, irradiance: bool ) -> vec3f {
      let s = ${sky}u;
      var k = array<f32, 9>( 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0 );
      if ( irradiance ) {
        k = array<f32, 9>( ${BAND_CONVOLUTION.map(f).join(', ')} );
      }
      let e = ${raysNode}[ s ].xyz * k[ 0 ]
        + ${raysNode}[ s + 1u ].xyz * ( d.y * k[ 1 ] )
        + ${raysNode}[ s + 2u ].xyz * ( d.z * k[ 2 ] )
        + ${raysNode}[ s + 3u ].xyz * ( d.x * k[ 3 ] )
        + ${raysNode}[ s + 4u ].xyz * ( d.x * d.y * k[ 4 ] )
        + ${raysNode}[ s + 5u ].xyz * ( d.y * d.z * k[ 5 ] )
        + ${raysNode}[ s + 6u ].xyz * ( ( 3.0 * d.z * d.z - 1.0 ) * k[ 6 ] )
        + ${raysNode}[ s + 7u ].xyz * ( d.x * d.z * k[ 7 ] )
        + ${raysNode}[ s + 8u ].xyz * ( ( d.x * d.x - d.y * d.y ) * k[ 8 ] );
      return max( e, vec3f( 0.0 ) );
    }
  `;

  /** The trace kernel of a bounce whose indirect light at hits comes from `source` (none on the first bounce). */
  const traceKernel = (source: null | StorageBufferAttribute) => {
    const gather =
      source === null
        ? null
        : createProbeGather(
            layout,
            layoutRead,
            storage(source, 'vec4', buffers.irradiance).toReadOnly(),
            null
          );
    const indirect =
      gather === null
        ? ''
        : `
        let g = $GATHER( at, n, 0.1 );
        irradiance = irradiance + mix( $SKY( n, true ), g.xyz, g.w );`;
    const pieces = `
    fn bz_probeTrace( local: u32, offset: u32, rays: u32, range: f32, toSun: vec3f, sunRadiance: vec3f, sunBias: f32, emissiveScale: f32 ) -> void {
      let probe = offset + local / rays;
      if ( probe >= ${String(c.count)}u ) {
        return;
      }
      let r = local % rays;
      let pos = $LAYOUT[ probe ];
      if ( pos.w < 0.5 ) {
        $RAYS[ local ] = vec4f( 0.0 );
        return;
      }
      let d = $SPHERE( r, rays, $ROT( probe ) );
      var ray: $RAY;
      ray.origin = pos.xyz;
      ray.direction = d;
      ray.maxDist = range;
      var hit: $HIT;
      if ( !$FIRST( ray, &hit ) ) {
        $RAYS[ local ] = vec4f( $SKY( d, false ), range );
        return;
      }
      if ( hit.side < 0.0 ) {
        $RAYS[ local ] = vec4f( 0.0, 0.0, 0.0, -hit.dist );
        return;
      }
      let at = pos.xyz + d * hit.dist;
      let n = hit.normal;
      let b = hit.barycoord;
      let a0 = $ATTR[ hit.indices.x ];
      let a1 = $ATTR[ hit.indices.y ];
      let a2 = $ATTR[ hit.indices.z ];
      let albedo = a0.albedo.xyz * b.x + a1.albedo.xyz * b.y + a2.albedo.xyz * b.z;
      let emissive = a0.emissive.xyz * b.x + a1.emissive.xyz * b.y + a2.emissive.xyz * b.z;
      var irradiance = vec3f( 0.0 );
      let ndl = dot( n, toSun );
      if ( ndl > 0.0 ) {
        var shadow: $RAY;
        shadow.origin = at + n * sunBias;
        shadow.direction = toSun;
        shadow.maxDist = 0.0;
        if ( !$ANY( shadow ) ) {
          irradiance = sunRadiance * ndl;
        }
      }${indirect}
      $RAYS[ local ] = vec4f( albedo * ${f(1 / pi)} * irradiance + emissive * emissiveScale, hit.dist );
    }
  `;
    const map: Record<string, unknown> = {
      $ANY: bvh.raycastAnyHit,
      $ATTR: attributes,
      $FIRST: bvh.raycastFirstHit,
      $GATHER: gather,
      $HIT: rayIntersectionResultStruct,
      $LAYOUT: layoutRead,
      $RAY: rayStruct,
      $RAYS: raysNode,
      $ROT: probeRotationFn,
      $SKY: skyFn,
      $SPHERE: sphereRayFn
    };
    const fn = tagged(pieces, map);

    return fn(
      instanceIndex,
      values.offset,
      values.rays,
      values.range,
      values.toSun,
      values.sunRadiance,
      values.sunBias,
      values.emissiveScale
    )
      .compute(CHUNK_PROBES * rays, [64])
      .setName(
        source === null ? 'gi: probe trace (first bounce)' : 'gi: probe trace'
      );
  };

  /** The project kernel writing `target` (one invocation per probe of the block). */
  const projectKernel = (target: StorageBufferAttribute) => {
    const out = storage(target, 'vec4', buffers.irradiance);
    /** The basis constant times the fold of coefficient `k`, as a WGSL literal. */
    const scale = (k: number) => f((BASIS[k] ?? 0) * (FOLD[k] ?? 0));
    const code = `
    fn bz_probeProject( local: u32, offset: u32, rays: u32 ) -> void {
      let probe = offset + local;
      if ( probe >= ${String(c.count)}u ) {
        return;
      }
      let rotation = $ROT( probe );
      let base = local * rays;
      var c0 = vec3f( 0.0 ); var c1 = vec3f( 0.0 ); var c2 = vec3f( 0.0 );
      var c3 = vec3f( 0.0 ); var c4 = vec3f( 0.0 ); var c5 = vec3f( 0.0 );
      var c6 = vec3f( 0.0 ); var c7 = vec3f( 0.0 ); var c8 = vec3f( 0.0 );
      var valid = 0.0;
      for ( var r = 0u; r < rays; r = r + 1u ) {
        let ray = $RAYS[ base + r ];
        // A back-face hit (w < 0) carries no light: it is left out and the rest renormalised, so the few back faces an
        // active probe still sees do not darken it (DDGI keeps them only for its distance test).
        if ( ray.w < 0.0 ) {
          continue;
        }
        valid = valid + 1.0;
        let l = ray.xyz;
        let d = $SPHERE( r, rays, rotation );
        c0 = c0 + l;
        c1 = c1 + l * d.y;
        c2 = c2 + l * d.z;
        c3 = c3 + l * d.x;
        c4 = c4 + l * ( d.x * d.y );
        c5 = c5 + l * ( d.y * d.z );
        c6 = c6 + l * ( 3.0 * d.z * d.z - 1.0 );
        c7 = c7 + l * ( d.x * d.z );
        c8 = c8 + l * ( d.x * d.x - d.y * d.y );
      }
      let w = 12.5663706144 / max( valid, 1.0 );
      c0 = c0 * ( w * ${scale(0)} ); c1 = c1 * ( w * ${scale(1)} ); c2 = c2 * ( w * ${scale(2)} );
      c3 = c3 * ( w * ${scale(3)} ); c4 = c4 * ( w * ${scale(4)} ); c5 = c5 * ( w * ${scale(5)} );
      c6 = c6 * ( w * ${scale(6)} ); c7 = c7 * ( w * ${scale(7)} ); c8 = c8 * ( w * ${scale(8)} );
      let o = probe * 7u;
      $OUT[ o ] = vec4f( c0, c1.x );
      $OUT[ o + 1u ] = vec4f( c1.y, c1.z, c2.x, c2.y );
      $OUT[ o + 2u ] = vec4f( c2.z, c3 );
      $OUT[ o + 3u ] = vec4f( c4, c5.x );
      $OUT[ o + 4u ] = vec4f( c5.y, c5.z, c6.x, c6.y );
      $OUT[ o + 5u ] = vec4f( c6.z, c7 );
      $OUT[ o + 6u ] = vec4f( c8, 0.0 );
    }
  `;
    const fn = tagged(code, {
      $OUT: out,
      $RAYS: raysRead,
      $ROT: probeRotationFn,
      $SPHERE: sphereRayFn
    });

    return fn(instanceIndex, values.offset, values.rays)
      .compute(CHUNK_PROBES, [64])
      .setName('gi: probe project');
  };

  // The bounce chain: bounce b reads `sources[ b ]` and writes `targets[ b ]`.
  const sources: (null | StorageBufferAttribute)[] = [];
  const targets: StorageBufferAttribute[] = [];

  for (let bounce = 0; bounce < bounces; bounce += 1) {
    sources.push(
      bounce === 0 ? null : (buffers.scratch[(bounce - 1) % 2] ?? null)
    );
    targets.push(
      bounce === bounces - 1
        ? buffers.target
        : (buffers.scratch[bounce % 2] ?? buffers.target)
    );
  }

  const traces = new Map<null | StorageBufferAttribute, Kernel>();
  const projects = new Map<StorageBufferAttribute, Kernel>();

  for (const source of sources) {
    if (!traces.has(source)) traces.set(source, traceKernel(source));
  }
  for (const target of targets) {
    if (!projects.has(target)) projects.set(target, projectKernel(target));
  }

  // Relocation (one invocation per probe, all probes in one dispatch): two rounds of inside tests. `hit` is reset before
  // every ray: the closest-hit query prunes by `result.didHit` and `result.dist` on entry (three-mesh-bvh 0.9.18
  // `getRaycastFirstHitFn.js`, `rayIntersectsBounds`), so a result left from the previous ray turns every farther hit
  // into a miss (the T-464 bug: a probe inside the test box counted 1 back face of 32 and stayed on).
  const relocateCode = `
    fn bz_probeRelocate( p: u32, rays: u32, ratio: f32, maxMove: f32, range: f32 ) -> void {
      if ( p >= ${String(c.count)}u ) {
        return;
      }
      var pos = $LAYOUT[ p ].xyz;
      let rotation = $ROT( p );
      var ray: $RAY;
      var hit: $HIT;
      for ( var attempt = 0u; attempt < 2u; attempt = attempt + 1u ) {
        var back = 0.0;
        var open = vec3f( 0.0 );
        for ( var r = 0u; r < rays; r = r + 1u ) {
          let d = $SPHERE( r, rays, rotation );
          ray.origin = pos;
          ray.direction = d;
          ray.maxDist = range;
          hit.didHit = false;
          hit.dist = 0.0;
          if ( !$FIRST( ray, &hit ) ) {
            open = open + d;
          } else if ( hit.side < 0.0 ) {
            back = back + 1.0;
          } else {
            open = open + d * clamp( hit.dist / maxMove, 0.0, 1.0 );
          }
        }
        if ( back <= ratio * f32( rays ) ) {
          $LAYOUT[ p ] = vec4f( pos, 1.0 );
          return;
        }
        let len = length( open );
        if ( attempt == 1u || len < 0.0001 ) {
          break;
        }
        pos = pos + open / len * maxMove;
      }
      $LAYOUT[ p ] = vec4f( pos, 0.0 );
    }
  `;
  const relocate = tagged(relocateCode, {
    $FIRST: bvh.raycastFirstHit,
    $HIT: rayIntersectionResultStruct,
    $LAYOUT: layoutWrite,
    $RAY: rayStruct,
    $ROT: probeRotationFn,
    $SPHERE: sphereRayFn
  })(
    instanceIndex,
    values.rays,
    values.backfaceRatio,
    values.maxMove,
    values.range
  )
    .compute(layout.count, [64])
    .setName('gi: probe relocation');

  // The Ultra visibility tile, one invocation per probe texel, in probe blocks (written into the display tail).
  const tileTexels = VISIBILITY_TILE * VISIBILITY_TILE;
  const visibility =
    buffers.visibilityVec4 === 0
      ? undefined
      : tagged(
          `
    fn bz_probeVisibility( local: u32, offset: u32, range: f32 ) -> void {
      let probe = offset + local / ${String(tileTexels)}u;
      if ( probe >= ${String(c.count)}u ) {
        return;
      }
      let texel = local % ${String(tileTexels)}u;
      let tx = f32( texel % ${String(VISIBILITY_TILE)}u );
      let ty = f32( texel / ${String(VISIBILITY_TILE)}u );
      let pos = $LAYOUT[ probe ].xyz;
      var m = 0.0;
      var m2 = 0.0;
      var ray: $RAY;
      var hit: $HIT;
      for ( var s = 0u; s < 4u; s = s + 1u ) {
        let jitter = vec2f( 0.25 + 0.5 * f32( s & 1u ), 0.25 + 0.5 * f32( s >> 1u ) );
        let d = $DEC( ( vec2f( tx, ty ) + jitter ) / ${f(VISIBILITY_TILE)} );
        ray.origin = pos;
        ray.direction = d;
        ray.maxDist = range;
        // Reset per ray: a result left from the previous ray prunes every farther hit (see the relocation kernel).
        hit.didHit = false;
        hit.dist = 0.0;
        var dist = range;
        if ( $FIRST( ray, &hit ) ) {
          dist = hit.dist;
        }
        m = m + dist;
        m2 = m2 + dist * dist;
      }
      let at = ${String(buffers.irradiance)}u + ( probe * ${String(tileTexels)}u + texel ) / 2u;
      if ( ( texel & 1u ) == 0u ) {
        $VIS[ at ].x = m * 0.25;
        $VIS[ at ].y = m2 * 0.25;
      } else {
        $VIS[ at ].z = m * 0.25;
        $VIS[ at ].w = m2 * 0.25;
      }
    }
  `,
          {
            $DEC: octDecodeFn,
            $FIRST: bvh.raycastFirstHit,
            $HIT: rayIntersectionResultStruct,
            $LAYOUT: layoutRead,
            $RAY: rayStruct,
            $VIS: storage(
              buffers.display,
              'vec4',
              buffers.irradiance + buffers.visibilityVec4
            )
          }
        )(instanceIndex, values.offset, values.range)
          .compute(CHUNK_PROBES * tileTexels, [64])
          .setName('gi: probe visibility tile');

  // The sky coefficients from the Modern sky's `skySH` (radiance, on the GPU): each times its basis constant and the
  // level that anchors the sky's up irradiance to the ambient's (`skyLevel` holds the target up irradiance).
  let skyFromSh: Kernel | undefined;
  let skyFromShSource: Node | undefined;
  /** Builds (or reuses) the kernel reading `skySh`. */
  const skyKernelOf = (skySh: Node) => {
    if (skyFromShSource === skySh && skyFromSh !== undefined) return skyFromSh;
    skyFromSh?.dispose();
    skyFromShSource = skySh;
    skyFromSh = tagged(
      `
    fn bz_probeSkyFromSh( index: u32, upTarget: vec3f, hue: f32 ) -> void {
      if ( index > 0u ) {
        return;
      }
      // T-517 Part F: FOLD[k] already equals BAND_CONVOLUTION[k] * BASIS[k], matching ambient.ts's skySH
      // evaluation; multiplying by BASIS[k] again made up 3.545x too small (1 / Y0) and flooded probe GI sky light
      // ~3.5x brighter than low/medium.
      let up = $SH[ 0 ].xyz * ${f(FOLD[0])}
        + $SH[ 1 ].xyz * ${f(FOLD[1])}
        - $SH[ 6 ].xyz * ${f(FOLD[6])}
        - $SH[ 8 ].xyz * ${f(FOLD[8])};
      // An empty SH (the sky cube not whole yet): keep the Classic coefficients already in the tail (T-450 wave-B fix).
      if ( any( up <= vec3f( 0.0001 ) ) ) {
        return;
      }
      // T-467: per channel the anchor greys the sky to the mission ambient's hue; by luminance it keeps the sky's own
      // (a cool blue fill in the shade, a green one on metalworld_2); \`hue\` mixes the two (\`look\` row \`ambientHue\`).
      let luma = vec3f( 0.2126, 0.7152, 0.0722 );
      let byLuma = dot( upTarget, luma ) / max( dot( up, luma ), 0.0001 );
      let level = mix( upTarget / max( up, vec3f( 0.0001 ) ), vec3f( byLuma ), hue );
      let basis = array<f32, 9>( ${BASIS.map(f).join(', ')} );
      for ( var k = 0u; k < 9u; k = k + 1u ) {
        $RAYS[ ${String(sky)}u + k ] = vec4f( $SH[ k ].xyz * basis[ k ] * level, 0.0 );
      }
    }
  `,
      { $RAYS: raysNode, $SH: skySh }
    )(instanceIndex, values.skyLevel, values.skyHue)
      .compute(1, [1])
      .setName('gi: probe sky from skySH');

    return skyFromSh;
  };

  // Keep and blend over the irradiance part of the copies.
  const t = uniform(0);
  const displayOut = storage(buffers.display, 'vec4', buffers.irradiance);
  const previousOut = storage(buffers.previous, 'vec4', buffers.irradiance);
  const targetIn = storage(
    buffers.target,
    'vec4',
    buffers.irradiance
  ).toReadOnly();
  const previousIn = storage(
    buffers.previous,
    'vec4',
    buffers.irradiance
  ).toReadOnly();
  const displayIn = storage(
    buffers.display,
    'vec4',
    buffers.irradiance
  ).toReadOnly();
  const count = buffers.irradiance;
  const blendKernel = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      displayOut
        .element(instanceIndex)
        .assign(
          mix(
            previousIn.element(instanceIndex),
            targetIn.element(instanceIndex),
            t
          )
        );
    });
  })()
    .compute(count, [64])
    .setName('gi: probe blend');
  const keepKernel = Fn(() => {
    If(instanceIndex.lessThan(uint(count)), () => {
      previousOut
        .element(instanceIndex)
        .assign(displayIn.element(instanceIndex));
    });
  })()
    .compute(count, [64])
    .setName('gi: probe keep');

  return {
    /** Writes `display` at blend parameter `at` (1: the target exactly). */
    blend: (renderer: WebGPURenderer, at: number) => {
      t.value = at;
      void renderer.compute(blendKernel);
    },
    blocks,
    /** Bounce passes times probe blocks. */
    chunks: bounces * blocks,
    /** Frees the kernels (the buffers are the owner's). */
    dispose: () => {
      for (const kernel of traces.values()) kernel.dispose();
      for (const kernel of projects.values()) kernel.dispose();
      relocate.dispose();
      visibility?.dispose();
      skyFromSh?.dispose();
      (blendKernel as unknown as { dispose: () => void }).dispose();
      (keepKernel as unknown as { dispose: () => void }).dispose();
    },
    /** Copies what is shown into `previous` (the blend's start). */
    keep: (renderer: WebGPURenderer) => {
      void renderer.compute(keepKernel);
    },
    /** Relocates every probe (geometry-only; reads the nominal positions the layout buffer was created with). */
    relocate: (renderer: WebGPURenderer) => {
      void renderer.compute(relocate);
    },
    /** Runs bake chunk `index`: bounce `floor( index / blocks )`, probe block `index % blocks`. */
    runChunk: (renderer: WebGPURenderer, index: number) => {
      const bounce = Math.floor(index / blocks);
      const trace = traces.get(sources[bounce] ?? null);
      const project = projects.get(targets[bounce] ?? buffers.target);

      if (trace === undefined || project === undefined) return;
      values.offset.value = (index % blocks) * CHUNK_PROBES;
      void renderer.compute(trace);
      void renderer.compute(project);
    },
    /** Writes the probe sky from the Modern sky's `skySH` buffer (the GPU path), anchored to `upTarget`. */
    skyFromSh: (
      renderer: WebGPURenderer,
      skySh: Node,
      upTarget: readonly [number, number, number]
    ) => {
      values.skyLevel.value.set(upTarget[0], upTarget[1], upTarget[2]);
      void renderer.compute(skyKernelOf(skySh));
    },
    values,
    /** Blocks of the Ultra visibility pass (0 without it). */
    visibilityBlocks: visibility === undefined ? 0 : blocks,
    /** Runs visibility block `index` (geometry-only). */
    visibilityChunk: (renderer: WebGPURenderer, index: number) => {
      if (visibility === undefined) return;
      values.offset.value = index * CHUNK_PROBES;
      void renderer.compute(visibility);
    }
  };
};

/** The kernels of a layout. */
export type ProbeBakes = ReturnType<typeof createProbeBakes>;

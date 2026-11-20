// The real-time lighting model of the Modern frame (T-453, `lighting.model: "realtime"`): a diffuse-only Lambert over
// three.js's own lights, so the sun (one `DirectionalLight`), the ambient (a `HemisphereLight`) and every later
// contribution of the `lighting` seam (`getShadow`, `getAO`, `getGI`) reach the material the way three.js wires them.
// The reference's materials are diffuse (lighting-shadows.md, "What the reference does"), and these are hand-painted
// textures without roughness or metalness maps (frame.md, "Why the frame has this shape").
//
// One thing is kept from the original: a DTS vertex whose stored normal was zero takes no direct light
// (`dts-diffuse.ts`, T-301); its repaired glTF normal still shades the ambient. three.js r187
// `PhongLightingModel.js` (`direct`, `indirect`) is the model this narrows: no specular, the direct term masked.
// spec: docs/modern-rendering/frame.md#the-frame-backbone-as-built
import { BRDF_Lambert, diffuseColor, normalView } from 'three/tsl';
import { type Node, PhongLightingModel } from 'three/webgpu';

import { dtsDiffuse } from './dts-diffuse.ts';

/** What three.js hands a lighting model's `direct` (r187 `LightingModel.js`, `AnalyticLightNode.js` `setupDirect`). */
type DirectInput = Parameters<PhongLightingModel['direct']>[0];

/**
 * Three.js divides diffuse by pi (`BRDF_Lambert`) and does not scale light colours since r155, so a light whose colour is
 * the mission's value lights a white surface with that value only at intensity pi. The real-time sun and ambient use it.
 */
export const REALTIME_LIGHT_INTENSITY = Math.PI;

/** A `lighting` contribution's hook over a light's colour in the direct term (T-460). */
// spec: docs/modern-rendering/clouds.md#8-cloud-shadows
export type SunTermHook = (
  colour: Node<'vec3'>,
  lightNode: object,
  builder: unknown
) => Node<'vec3'>;

/** Lambert diffuse with the DTS zero-normal mask on the direct term. */
export class RealtimeLambertModel extends PhongLightingModel {
  /** Diffuse only: the specular of `PhongLightingModel` is off. */
  constructor() {
    super(false);
  }

  /** `N.L` times the light, masked where the DTS normal was zero, times the Lambert BRDF of the albedo. */
  override direct(input: DirectInput, builder?: unknown) {
    // The `lighting` seam's sun-term hook (T-460, the cloud shadow): a contribution may scale a light's colour here,
    // with or without the light's shadow map (`getShadow` runs only for a light that casts).
    const getSunTerm = (
      builder as
        { readonly context?: { readonly getSunTerm?: SunTermHook } } | undefined
    )?.context?.getSunTerm;
    const lightColor =
      getSunTerm === undefined
        ? (input.lightColor as Node<'vec3'>)
        : getSunTerm(
            input.lightColor as Node<'vec3'>,
            (input as { readonly lightNode?: object }).lightNode ?? {},
            builder
          );
    const lightDirection = input.lightDirection as Node<'vec3'>;
    const directDiffuse = (
      input.reflectedLight as unknown as {
        readonly directDiffuse: Node<'vec3'>;
      }
    ).directDiffuse;
    const dotNL = normalView.dot(lightDirection).clamp();
    const irradiance = lightColor.mul(dotNL.mul(dtsDiffuse()));

    directDiffuse.addAssign(
      irradiance.mul(
        BRDF_Lambert({
          diffuseColor: diffuseColor.rgb
        }) as unknown as Node<'vec3'>
      )
    );
  }
}

import type { renderOutput } from 'three/tsl';

import { type ColorSpace, type Node, type ToneMapping } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { OUTPUT_SETTINGS } from '../../../engine/backends/output-settings.ts';

/** The explicit identity tone mapping and sRGB output stage. */
export const outputFeature = {
  apply: 'rebuild',
  /** Creates the output settings and stage owned by this feature. */
  create: (
    encode: typeof renderOutput,
    params: { readonly toneMapping: 'none' }
  ) => {
    const output: {
      colorSpace: ColorSpace;
      /**
       * The Modern output transform (ADR 0051, `output-transform.ts`) while the frame is lit by the real-time model;
       * unset in Classic. A debug `transform` takes its place.
       */
      modern: ((color: Node) => Node) | undefined;
      toneMapping: ToneMapping;
      /**
       * A look-development transform run on the linear colour just before the encode (the Modern tone levers,
       * `tone-params.ts`). Unset in Classic and by default, so the stage's graph is the identity encode alone.
       */
      transform: ((color: Node) => Node) | undefined;
    } = {
      colorSpace: OUTPUT_SETTINGS.colorSpace,
      modern: undefined,
      toneMapping: OUTPUT_SETTINGS.toneMapping,
      transform: undefined
    };
    const feature = {
      /** Reports the output operator owned by this feature. */
      describe: () => ({ toneMapping: params.toneMapping }),
      /** This feature owns no disposable GPU resources. */
      dispose: () => undefined,
      output,
      /** No GPU resources are allocated by the output stage. */
      ownedResources: () => 0,
      stage: {
        /** Encodes the prior stage with the selected output settings. */
        build: (color: Node) => {
          const transform = output.transform ?? output.modern;

          return encode(
            transform === undefined ? color : transform(color),
            output.toneMapping,
            output.colorSpace
          );
        },
        enabled: true,
        id: 'output',
        required: true,
        slot: 'output' as const
      },
      /** The identity operator is the only currently supported value. */
      update: (): Error | undefined => undefined
    };
    return feature satisfies FeatureInstance<{ readonly toneMapping: 'none' }>;
  },
  id: 'output',
  seam: 'stage'
} satisfies GraphicsFeature<
  typeof renderOutput,
  { readonly toneMapping: 'none' },
  FeatureInstance<{ readonly toneMapping: 'none' }>
>;

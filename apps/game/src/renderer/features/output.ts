import type { renderOutput } from 'three/tsl';

import { type ColorSpace, type Node, type ToneMapping } from 'three/webgpu';

import type { FeatureInstance, GraphicsFeature } from './feature.ts';

import { OUTPUT_SETTINGS } from '../webgpu.ts';

/** The explicit identity tone mapping and sRGB output stage. */
export const outputFeature = {
  apply: 'rebuild',
  /** Creates the output settings and stage owned by this feature. */
  create: (
    encode: typeof renderOutput,
    params: { readonly toneMapping: 'none' }
  ) => {
    const output: { colorSpace: ColorSpace; toneMapping: ToneMapping } = {
      colorSpace: OUTPUT_SETTINGS.colorSpace,
      toneMapping: OUTPUT_SETTINGS.toneMapping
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
        build: (color: Node) =>
          encode(color, output.toneMapping, output.colorSpace),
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

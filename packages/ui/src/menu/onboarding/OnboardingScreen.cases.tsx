// spec: docs/specs/ui/testing.md#server-rendering
import {
  OnboardingScreen,
  type OnboardingScreenProps
} from './OnboardingScreen.tsx';

/** Neutral 16:9 SVG placeholder for the Classic preview card in tests and stories. */
export const classicPlaceholder =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 191"><rect width="340" height="191" fill="#3a4c63"/><rect x="12" y="12" width="316" height="167" fill="none" stroke="#819cb5" stroke-width="2"/></svg>'
  );

/** Neutral 16:9 SVG placeholder for the Modern preview card in tests and stories. */
export const modernPlaceholder =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 191"><rect width="340" height="191" fill="#233b58"/><rect x="12" y="12" width="316" height="167" fill="none" stroke="#2d96f4" stroke-width="2"/></svg>'
  );

/** First-run experience choice with sample English copy. */
export const sample = {
  artUrl: classicPlaceholder,
  heading: 'Choose your experience',
  /** Leaves the sample screen visible. */
  onSelect: () => undefined,
  options: [
    {
      description:
        'Faithful to the original 2007 presentation with crisp lighting and minimal post-processing.',
      id: 'classic',
      selectLabel: 'Choose Classic',
      settings: [
        'Classic rendering preset',
        'Original lighting and shadows',
        'Post-processing effects off',
        'Foot IK enabled'
      ],
      thumbnailAlt: 'Preview of the Classic rendering experience',
      thumbnailUrl: classicPlaceholder,
      title: 'Classic'
    },
    {
      description:
        'Enhanced WebGPU rendering with balanced quality tiers and modern visual effects.',
      id: 'modern',
      selectLabel: 'Choose Modern',
      settings: [
        'Medium quality video presets',
        'Visual effects and subtle bloom on',
        'Geometry detail 2, sharpness 0.2',
        'Foot IK enabled'
      ],
      thumbnailAlt: 'Preview of the Modern rendering experience',
      thumbnailUrl: modernPlaceholder,
      title: 'Modern'
    }
  ]
} satisfies OnboardingScreenProps;

export default {
  /** Both experience cards enabled and ready for selection. */
  initial: () => <OnboardingScreen {...sample} />
};

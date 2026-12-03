import {
  type OnboardingOption,
  OnboardingScreen,
  type OnboardingScreenProps
} from '@botzin/ui/menu';
import { fn } from 'storybook/test';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

/** Neutral 16:9 placeholder for the Classic card. */
const classicPlaceholder =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 191"><rect width="340" height="191" fill="#3a4c63"/><rect x="12" y="12" width="316" height="167" fill="none" stroke="#819cb5" stroke-width="2"/></svg>'
  );

/** Neutral 16:9 placeholder for the Modern card. */
const modernPlaceholder =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 340 191"><rect width="340" height="191" fill="#233b58"/><rect x="12" y="12" width="316" height="167" fill="none" stroke="#2d96f4" stroke-width="2"/></svg>'
  );

/** Sample experience options with neutral placeholder thumbnails. */
const sampleOptions: readonly OnboardingOption[] = [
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
];

const meta = preview.meta({
  args: {
    artUrl: '/menu-art/br/common/bg_credit.png',
    busy: false,
    heading: 'Choose your experience',
    onSelect: fn(),
    options: sampleOptions
  },
  component: OnboardingScreen,
  /** Renders the onboarding choice in the Credits frame, below where the top bar sits. */
  render: (args: OnboardingScreenProps) => <OnboardingScreen {...args} />,
  title: 'Blocks/OnboardingScreen'
});

/** First-run experience choice with Classic on the left and Modern on the right. */
export const Default = meta.story({});

/** Both select buttons disabled while the chosen settings are applied. */
export const Busy = meta.story({
  args: {
    busy: true
  }
});

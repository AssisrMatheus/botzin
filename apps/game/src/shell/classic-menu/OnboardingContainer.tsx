// spec: docs/specs/ui/classic-menu.md#onboarding
import { OnboardingScreen } from '@botzin/ui/menu';

import { m } from '../../../__generated__/paraglide/messages.js';
import { onboardingArt } from './onboarding/art.ts';
import { chooseExperience, type Experience } from './onboarding/experience.ts';

/** Props of the container. */
export type OnboardingContainerProps = {
  /** The locale's `bg_credit` art, the frame the screen is drawn in. */
  readonly artUrl: string;
  /** Called once the choice is applied and saved; the menu opens behind it. */
  readonly onDone: (choice: Experience) => void;
};

/** Offers the two starting experiences and applies the picked one to the local profile's graphics settings. */
export function OnboardingContainer(props: OnboardingContainerProps) {
  return (
    <OnboardingScreen
      heading={m.onboarding_heading()}
      artUrl={props.artUrl}
      options={[
        {
          description: m.onboarding_classic_description(),
          id: 'classic',
          selectLabel: m.onboarding_classic_select(),
          settings: [
            m.onboarding_classic_setting_lighting(),
            m.onboarding_classic_setting_world(),
            m.onboarding_classic_setting_effects(),
            m.onboarding_classic_setting_cost()
          ],
          thumbnailAlt: m.onboarding_classic_thumbnail(),
          thumbnailUrl: onboardingArt.classic,
          title: m.onboarding_classic_title()
        },
        {
          description: m.onboarding_modern_description(),
          id: 'modern',
          selectLabel: m.onboarding_modern_select(),
          settings: [
            m.onboarding_modern_setting_lighting(),
            m.onboarding_modern_setting_world(),
            m.onboarding_modern_setting_effects(),
            m.onboarding_modern_setting_cost()
          ],
          thumbnailAlt: m.onboarding_modern_thumbnail(),
          thumbnailUrl: onboardingArt.modern,
          title: m.onboarding_modern_title()
        }
      ]}
      onSelect={(choice) => {
        chooseExperience(choice);
        props.onDone(choice);
      }}
    />
  );
}

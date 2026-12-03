// spec: docs/specs/ui/classic-menu.md#onboarding
// First-run experience choice (Classic or Modern) in the Classic menu's 800 x 600 frame (T-549).
import { createUniqueId, For } from 'solid-js';

import { Button } from '../../button/Button.tsx';
import { FitLabel } from '../../text/FitLabel.tsx';
import { menuPart } from '../menu.recipe.ts';

/** The starting experience the player chooses. */
export type OnboardingChoice = 'classic' | 'modern';

/** One selectable experience card supplied by the container. */
export type OnboardingOption = {
  readonly description: string;
  readonly id: OnboardingChoice;
  readonly selectLabel: string;
  readonly settings: readonly string[];
  readonly thumbnailAlt: string;
  readonly thumbnailUrl: string;
  readonly title: string;
};

/** Props of `OnboardingScreen`: every string and callback comes from the container. */
export type OnboardingScreenProps = {
  /** The locale's `bg_credit` art (800 x 442): the Credits screen's metal frame and blue display. */
  readonly artUrl: string;
  /** Disables both select buttons while the choice is being applied. */
  readonly busy?: boolean;
  readonly heading: string;
  readonly onSelect: (id: OnboardingChoice) => void;
  readonly options: readonly OnboardingOption[];
};

/**
 * The onboarding screen in the Credits screen's place: the same frame at 0,158 under the top bar, the baked CREDITS
 * title covered with the frame's own metal, and the heading and the two experience cards centred in the list's
 * 740 x 358 slot at 21,199 (`creditsMenuGui.gui:38-44`). It has no Back button: a choice is the only way on.
 * @param props the screen's props
 * @returns the onboarding screen
 */
export function OnboardingScreen(props: OnboardingScreenProps) {
  const headingId = createUniqueId();
  /** The frame art as a CSS image. */
  const art = () => `url("${props.artUrl}")`;
  return (
    <section
      aria-busy={props.busy ? 'true' : undefined}
      aria-labelledby={headingId}
      class={menuPart({ part: 'onboarding' })}
      style={{ 'background-image': art() }}
    >
      <span
        aria-hidden="true"
        class={menuPart({ part: 'onboardingTitleCover' })}
        style={{ 'background-image': art() }}
      />
      <div class={menuPart({ part: 'onboardingBody' })}>
        <h1 class={menuPart({ part: 'onboardingHeading' })} id={headingId}>
          {props.heading}
        </h1>
        <div class={menuPart({ part: 'onboardingGrid' })}>
          <For each={props.options} keyed={(option) => option.id}>
            {(option) => (
              <article class={menuPart({ part: 'onboardingCard' })}>
                <h2 class={menuPart({ part: 'onboardingCardTitle' })}>
                  {option().title}
                </h2>
                <img
                  alt={option().thumbnailAlt}
                  class={menuPart({ part: 'onboardingThumb' })}
                  draggable="false"
                  src={option().thumbnailUrl}
                />
                <p class={menuPart({ part: 'onboardingDescription' })}>
                  {option().description}
                </p>
                <ul class={menuPart({ part: 'onboardingSettingsList' })}>
                  <For each={option().settings} keyed={false}>
                    {(item) => <li>{item()}</li>}
                  </For>
                </ul>
                <span class={menuPart({ part: 'onboardingAction' })}>
                  <Button
                    aria-label={option().selectLabel}
                    class={menuPart({ part: 'button' })}
                    data-onboarding-choice={option().id}
                    disabled={props.busy}
                    onClick={() => {
                      props.onSelect(option().id);
                    }}
                    type="button"
                  >
                    <FitLabel text={option().selectLabel} />
                  </Button>
                </span>
              </article>
            )}
          </For>
        </div>
      </div>
    </section>
  );
}

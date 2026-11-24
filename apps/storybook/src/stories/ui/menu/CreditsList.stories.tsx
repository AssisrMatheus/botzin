import { CreditsList, type CreditsListProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

/** Opening rows of the original English credits, after two of its 25 padding rows. */
const ROWS = [
  '.',
  '.',
  '*** BOTZIN!!! ***',
  '(www.botzin.net -  www.botzin.net/forum)',
  '',
  '',
  '',
  '*** BOTZIN GENERATION #2 (G2) CREW ***',
  '',
  '',
  '= LEONARDO DE ABREU BRANCO =',
  'Conceptual Design - 2D Arts',
  '3D Organic Modeling - Texturing',
  '3D Animation - Game Levels - Effects'
];

const meta = preview.meta({
  args: { label: 'Credits', rows: ROWS },
  component: CreditsList,
  /** Shows the list in its 740 × 358 slot of the 800 × 600 Credits screen. */
  render: (args: CreditsListProps) => (
    <div class="relative h-600 w-800">
      <div class="absolute top-199 left-21 h-358 w-740">
        <CreditsList {...args} />
      </div>
    </div>
  ),
  title: 'Blocks/CreditsList'
});
/** The list at the top, still (snapshots stay stable). */
export const Default = meta.story({});
/** The original scroll, sped up: 2 s first pass, 1 s after. */
export const Scrolling = meta.story({
  args: {
    scroll: { distance: ROWS.length * 20 + 350, firstMs: 2000, loopMs: 1000 }
  }
});

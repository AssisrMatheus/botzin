// spec: docs/specs/ui/testing.md#server-rendering
import { CreditsList, type CreditsListProps } from './CreditsList.tsx';

/** The opening of the original English credits, after its padding rows. */
export const opening = {
  label: 'Credits',
  rows: [
    '.',
    '.',
    '*** BOTZIN!!! ***',
    '(www.botzin.net -  www.botzin.net/forum)',
    '',
    '*** BOTZIN GENERATION #2 (G2) CREW ***',
    '',
    '= LEONARDO DE ABREU BRANCO =',
    'Conceptual Design - 2D Arts',
    "                 'Furious'"
  ]
} as const satisfies CreditsListProps;

export default {
  /** The list at the top, still. */
  initial: () => <CreditsList {...opening} />
};

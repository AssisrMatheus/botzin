// spec: docs/specs/ui/testing.md#server-rendering
// The server-rendering cases of `Text` (`Text.test.tsx`).
import { Text } from './Text.tsx';

export default {
  /** Body text in a span. */
  body: () => <Text>Team balance</Text>,
  /** An embossed heading paragraph in the team colour, trimmed, every variant set. */
  heading: () => (
    <Text
      as="p"
      effect="emboss"
      preset="classic"
      role="heading"
      theme="original"
      tone="team-1"
      trim
    >
      Red team
    </Text>
  )
};

// spec: docs/specs/ui/testing.md#accessibility
// axe-core on the test DOM. Components are checked as fragments, not pages, so the page-level rules are off
// (`region`, `landmark-*`, `page-has-heading-one`, `document-title`, `html-has-lang`); `color-contrast` is off because
// the test DOM computes no styles from the app's Tailwind build (contrast is measured in a real browser, ui-sdk's
// testing reference "Contrast"). Everything axe can decide from markup and ARIA stays on.
import * as axe from 'axe-core';

/** Rules that judge a whole page or need painted colours. */
const FRAGMENT_RULES_OFF: Readonly<Record<string, { enabled: false }>> =
  Object.fromEntries(
    [
      'color-contrast',
      'color-contrast-enhanced',
      'document-title',
      'html-has-lang',
      'landmark-one-main',
      'page-has-heading-one',
      'region'
    ].map((rule) => [rule, { enabled: false as const }])
  );

/** One finding, short enough for a failure message. */
type AxeFinding = {
  readonly help: string;
  readonly id: string;
  readonly nodes: readonly string[];
};

/**
 * Runs axe on an element and its subtree.
 * @param root the element to check
 * @returns the violations found
 */
const axeFindings = async (root: Element): Promise<readonly AxeFinding[]> => {
  const result = await axe.run(root, {
    resultTypes: ['violations'],
    rules: FRAGMENT_RULES_OFF
  });
  return result.violations.map((violation) => ({
    help: violation.help,
    id: violation.id,
    nodes: violation.nodes.map((node) => node.html)
  }));
};

/**
 * Fails when axe finds a violation in an element's subtree.
 * @param root the element to check
 */
export const checkAccessibility = async (root: Element): Promise<void> => {
  const findings = await axeFindings(root);
  if (findings.length > 0) {
    throw new Error(
      findings
        .map(
          (finding) =>
            `${finding.id}: ${finding.help}\n  ${finding.nodes.join('\n  ')}`
        )
        .join('\n')
    );
  }
};

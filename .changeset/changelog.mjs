import changelog from '@changesets/cli/changelog';

const COMMIT_URL = 'https://github.com/AssisrMatheus/botzin/commit/';

// spec: docs/specs/release/versions.md#workspace-package-versions
/**
 * Format dependency updates like the stock writer, but link each commit label to its commit.
 * @param {{ commit?: string }[]} changesets Changesets released with the updates.
 * @param {{ name: string, newVersion: string }[]} dependenciesUpdated Updated dependencies.
 * @returns {string} The changelog lines, or an empty string without updates.
 */
function getDependencyReleaseLine(changesets, dependenciesUpdated) {
  if (dependenciesUpdated.length === 0) return '';
  const links = changesets
    .filter(({ commit }) => commit)
    .map(({ commit }) => `[${commit.slice(0, 7)}](${COMMIT_URL}${commit})`);
  const heading =
    links.length > 0
      ? `- Updated dependencies ${links.join(', ')}`
      : '- Updated dependencies';
  const dependencies = dependenciesUpdated.map(
    ({ name, newVersion }) => `  - ${name}@${newVersion}`
  );
  return [heading, ...dependencies].join('\n');
}

export default { ...changelog, getDependencyReleaseLine };

// spec: docs/specs/ui/testing.md#story-tests
// spec: docs/specs/ui/storybook.md#story-files
// Storybook as a test source, without a browser driver (T-412): every CSF Next story of every story file renders through
// its portable component (`story.Component`, which storybook-solidjs-vite builds with `composeStory`: the preview's
// decorators, the story frame, the meta's and story's args and render), on the shared DOM setup. Each story must mount
// with something in its frame, log no warning or error while it mounts, settles its tweens and unmounts, and pass axe.
// Visual snapshots stay on the agent-browser runner (`snapshots`, `snapshots:bless`, `snapshots:parity`).
import type { JSX } from '@solidjs/web';

import { checkAccessibility } from '@botzin/ui-testing/axe';
import { captureConsole } from '@botzin/ui-testing/console';
import { render } from '@botzin/ui-testing/render';
import { settleTweens } from '@botzin/ui-testing/time';
import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Where the story files live. */
const STORIES = fileURLToPath(new URL('.', import.meta.url));

/** The part of a CSF Next story this test reads. */
type PortableStory = {
  readonly _tag: 'Story';
  readonly Component: () => JSX.Element;
  readonly meta: { readonly input: { readonly title?: string } };
};

/**
 * Whether a module export is a CSF Next story.
 * @param value the export
 * @returns true for a story
 */
const isStory = (value: unknown): value is PortableStory =>
  typeof value === 'object' &&
  value !== null &&
  (value as { _tag?: unknown })._tag === 'Story' &&
  typeof (value as { Component?: unknown }).Component === 'function';

/**
 * Every story file below a folder.
 * @param dir the folder
 * @returns absolute paths
 */
const storyFiles = (dir: string): readonly string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((item) => {
      const path = join(dir, item.name);
      if (item.isDirectory()) return storyFiles(path);
      return item.name.endsWith('.stories.tsx') ? [path] : [];
    })
    .toSorted();

const files = storyFiles(STORIES);

test('there are story files to test', () => {
  expect(files.length).toBeGreaterThan(0);
});

for (const file of files) {
  const module = (await import(file)) as Record<string, unknown>;
  const stories = Object.entries(module).filter(
    (entry): entry is [string, PortableStory] => isStory(entry[1])
  );
  const title = stories[0]?.[1].meta.input.title ?? relative(STORIES, file);

  describe(title, () => {
    test('the file exports at least one story', () => {
      expect(stories.length).toBeGreaterThan(0);
    });

    for (const [name, story] of stories) {
      test(`${name} mounts in the story frame without warnings and passes axe`, async () => {
        const { Component } = story;
        const console = captureConsole();
        try {
          const view = render(() => <Component />);
          settleTweens();
          const frame = view.container.querySelector('[data-story-frame]');
          expect(frame).not.toBeNull();
          expect(frame?.childElementCount).toBeGreaterThan(0);
          await checkAccessibility(view.container);
          view.unmount();
        } finally {
          console.restore();
        }
        expect(console.logs).toEqual([]);
      });
    }
  });
}

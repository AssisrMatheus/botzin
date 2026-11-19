// spec: docs/specs/ui/storybook.md#toolbar-globals
// The preview: the global stylesheet, the story frame decorator, the toolbar globals and the addons' parameters. Story
// files import this module's default (`#storybook/preview`) and build their meta with `preview.meta` (CSF Next).
import '../src/styles/global.css';

import addonA11y from '@storybook/addon-a11y';
import addonDocs from '@storybook/addon-docs';
import { definePreview } from 'storybook-solidjs-vite';

import { withStoryFrame } from '../src/preview/decorators.tsx';
import { GLOBAL_TYPES, INITIAL_GLOBALS } from '../src/preview/globals.ts';

export default definePreview({
  addons: [addonDocs(), addonA11y()],
  decorators: [withStoryFrame],
  globalTypes: GLOBAL_TYPES,
  // The HUD grey behind every story: the original HUD's metal, so light and dark parts both read, and every snapshot
  // has an opaque background.
  initialGlobals: { ...INITIAL_GLOBALS, backgrounds: { value: 'hud' } },
  parameters: {
    // Findings show in the panel; they are review findings, not a gate (the testing phase adds tests).
    a11y: { test: 'todo' },
    backgrounds: {
      options: {
        black: { name: 'Black', value: '#000000' },
        hud: { name: 'HUD grey', value: '#6f727e' },
        white: { name: 'White', value: '#ffffff' }
      }
    },
    controls: { expanded: true, sort: 'requiredFirst' },
    layout: 'padded',
    viewport: {
      options: {
        classic: {
          name: 'Classic frame (800x600)',
          styles: { height: '600px', width: '800px' },
          type: 'desktop'
        },
        hd: {
          name: '1280x720',
          styles: { height: '720px', width: '1280px' },
          type: 'desktop'
        }
      }
    }
  },
  // Every component gets a Docs page from its JSDoc and its stories (Storybook's AI best practices).
  tags: ['autodocs']
});

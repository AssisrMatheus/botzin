import { OfflinePanel, type OfflinePanelProps } from '@botzin/ui/menu';

// spec: docs/specs/ui/storybook.md#story-files
import preview from '#storybook/preview';

/** Leaves the example as it is when an action is pressed. */
const keep = () => undefined;
const meta = preview.meta({
  args: {
    actions: [
      { id: 'install', label: 'Install app', onPress: keep },
      { id: 'download', label: 'Download (64 MB)', onPress: keep }
    ],
    label: 'Offline play',
    status: 'The menu opens offline; download the game to play solo offline'
  },
  component: OfflinePanel,
  /** Shows the strip at its place in the 800 × 600 menu frame. */
  render: (args: OfflinePanelProps) => (
    <div class="relative h-600 w-800">
      <OfflinePanel {...args} />
    </div>
  ),
  title: 'Blocks/OfflinePanel'
});
/** The shell is cached; the rest can be downloaded. */
export const Default = meta.story({});
/** A download in progress. */
export const Downloading = meta.story({
  args: {
    actions: [],
    progress: 0.25,
    progressText: '16 of 64 MB',
    status: 'Downloading for offline play…'
  }
});
/** Every file is cached: solo plays offline. */
export const Ready = meta.story({
  args: {
    actions: [{ id: 'solo', label: 'Play solo', onPress: keep }],
    status: 'Ready to play offline (64 MB)'
  }
});
/** A failed download. */
export const Failed = meta.story({
  args: {
    actions: [{ id: 'retry', label: 'Try again', onPress: keep }],
    status: 'Download failed: not enough storage',
    tone: 'error'
  }
});

// spec: docs/specs/ui/testing.md#server-rendering
import { OfflinePanel, type OfflinePanelProps } from './OfflinePanel.tsx';

/** Leaves the example as it is when an action is pressed. */
const keep = () => undefined;

/** A release that is downloading, with its progress and the install action. */
export const downloading = {
  actions: [{ id: 'install', label: 'Install app', onPress: keep }],
  label: 'Offline play',
  progress: 0.25,
  progressText: '16 of 64 MB',
  status: 'Downloading for offline play…'
} as const satisfies OfflinePanelProps;

/** A release whose every file is cached: solo plays offline. */
export const ready = {
  actions: [{ id: 'solo', label: 'Play solo', onPress: keep }],
  label: 'Offline play',
  status: 'Ready to play offline (64 MB)'
} as const satisfies OfflinePanelProps;

/** A failed download that can be tried again. */
export const failed = {
  actions: [{ id: 'retry', label: 'Try again', onPress: keep }],
  label: 'Offline play',
  status: 'Download failed: not enough storage',
  tone: 'error'
} as const satisfies OfflinePanelProps;

export default {
  /** A failed download. */
  failed: () => <OfflinePanel {...failed} />,
  /** A download in progress. */
  initial: () => <OfflinePanel {...downloading} />,
  /** Ready offline. */
  ready: () => <OfflinePanel {...ready} />
};

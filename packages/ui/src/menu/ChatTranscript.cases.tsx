// spec: docs/specs/ui/testing.md#server-rendering
import { ChatTranscript, type ChatTranscriptProps } from './ChatTranscript.tsx';

/** Localized content for a representative classic screen. */
export const sample = {
  introduction: 'Welcome',
  lines: [{ id: 1, nickname: 'Guest', text: 'Hello!' }]
} as const satisfies ChatTranscriptProps;
export default {
  /** Initial layout on both client and server. */
  initial: () => <ChatTranscript {...sample} />
};

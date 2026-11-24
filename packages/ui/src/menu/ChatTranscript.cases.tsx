// spec: docs/specs/ui/testing.md#server-rendering
import { ChatTranscript, type ChatTranscriptProps } from './ChatTranscript.tsx';

/** Localized content for a representative classic screen. */
export const sample = {
  introduction: 'Welcome',
  lines: [{ id: 1, nickname: 'Guest', text: 'Hello!' }]
} as const satisfies ChatTranscriptProps;
/** A room transcript that opts into inline Markdown; the nickname stays plain. */
export const formatted = {
  lines: [
    {
      id: 1,
      nickname: '**Host**',
      text: '**gg** see [replays](https://botzin.net)'
    },
    { id: 2, nickname: 'Guest', text: '[color=#33cc66]ready[/color] `/kick`' }
  ],
  markup: true
} as const satisfies ChatTranscriptProps;
export default {
  /** A transcript with inline Markdown turned on. */
  formatted: () => <ChatTranscript {...formatted} />,
  /** Initial layout on both client and server. */
  initial: () => <ChatTranscript {...sample} />
};

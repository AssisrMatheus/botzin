// spec: docs/specs/ui/classic-menu.md#chat-markup
import type { JSX } from '@solidjs/web';

import { createMemo, For } from 'solid-js';

import { chatMarkupPart } from './chat-markup.recipe.ts';
import { type ChatInline, parseChatMarkup } from './chat-markup.ts';

/** One sent chat line's text, as the sender typed it. */
export type ChatMarkupProps = {
  readonly text: string;
};

/**
 * Renders one parsed piece as text nodes and allowlisted elements. Nothing is set as HTML: every string reaches the
 * page as a text node, and a link's target is an http(s) URL the parser accepted.
 */
const piece = (node: ChatInline): JSX.Element => {
  switch (node.kind) {
    case 'code':
      return <code class={chatMarkupPart({ part: 'code' })}>{node.text}</code>;
    case 'color':
      return (
        <span
          class={chatMarkupPart({ part: 'color' })}
          style={{ '--chat-color': node.color }}
        >
          {pieces(node.children)}
        </span>
      );
    case 'delete':
      return <del>{pieces(node.children)}</del>;
    case 'emphasis':
      return <em>{pieces(node.children)}</em>;
    case 'link':
      return (
        <a
          class={chatMarkupPart({ part: 'link' })}
          href={node.href}
          rel="noopener noreferrer nofollow"
          target="_blank"
        >
          {pieces(node.children)}
        </a>
      );
    case 'strong':
      return <strong>{pieces(node.children)}</strong>;
    case 'text':
      return node.text;
  }
};

/** Renders a list of pieces in order. */
const pieces = (nodes: readonly ChatInline[]): JSX.Element => (
  <For each={nodes}>{(node) => piece(node)}</For>
);

/** Shows a sent chat line with its inline Markdown and colour tags; malformed or unsupported input stays literal. */
export function ChatMarkup(props: ChatMarkupProps) {
  const nodes = createMemo(() => parseChatMarkup(props.text));
  return <>{pieces(nodes())}</>;
}

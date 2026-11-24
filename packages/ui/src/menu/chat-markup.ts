// Inline Markdown for sent chat lines (global and room chat), parsed by the remark family's framework-independent
// parser and reduced to an allowlisted tree the Solid component renders as text and elements, never as HTML (ADR 0059).
// Supported: **strong**, *emphasis* (and _emphasis_), ~~strike~~, `code`, [label](https://…), <https://…>, bare
// http(s):// and www. autolinks, and the colour tag [color=#RRGGBB]text[/color] (#RGB too), which Markdown has no syntax
// for. Everything else (block syntax, raw HTML, images, unsafe or relative links, unmatched or empty tags) stays the
// literal text the sender typed.
// spec: docs/specs/ui/classic-menu.md#chat-markup
import type { Nodes, PhrasingContent } from 'mdast';

import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmAutolinkLiteralFromMarkdown } from 'mdast-util-gfm-autolink-literal';
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough';
import { gfmAutolinkLiteral } from 'micromark-extension-gfm-autolink-literal';
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough';

/** One piece of a rendered chat line. */
export type ChatInline =
  | {
      readonly children: readonly ChatInline[];
      readonly color: string;
      readonly kind: 'color';
    }
  | {
      readonly children: readonly ChatInline[];
      readonly href: string;
      readonly kind: 'link';
    }
  | {
      readonly children: readonly ChatInline[];
      readonly kind: 'delete' | 'emphasis' | 'strong';
    }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string };

/**
 * Block constructs and raw HTML are turned off: a chat line is one run of inline text, and what they would have parsed
 * stays literal. Images are parsed so that `![alt](url)` is kept whole and shown as typed (`convert` has no image case).
 * Names are micromark's (`micromark-core-commonmark`).
 */
const INLINE_ONLY = {
  disable: {
    null: [
      'blockQuote',
      'codeFenced',
      'codeIndented',
      'definition',
      'headingAtx',
      'htmlFlow',
      'htmlText',
      'list',
      'setextUnderline',
      'thematicBreak'
    ]
  }
};

/** The colour tags; the backslash count before them decides whether one is escaped. */
const COLOR_TAG = /(\\*)(\[color=(#[\da-f]{6}|#[\da-f]{3})\]|\[\/color\])/giu;
/** Placeholders for the tags: one private-use code point per tag, opens from U+E000, closes from U+E800. */
const OPEN_BASE = 0xe000;
const CLOSE_BASE = 0xe800;
const PLACEHOLDER = /[-]/u;
const PLACEHOLDERS = /[-]/gu;

/** The colour tags of one line, by placeholder. */
type Tags = ReadonlyMap<
  string,
  { readonly color?: string; readonly raw: string }
>;

/**
 * Swaps each unescaped colour tag for a placeholder the Markdown parser keeps as text. A line that already holds a
 * private-use character of that range keeps its tags literal, so no placeholder can be forged.
 */
const placeTags = (source: string): { tags: Tags; text: string } => {
  const tags = new Map<string, { color?: string; raw: string }>();
  if (PLACEHOLDER.test(source)) return { tags, text: source };
  let opens = 0;
  let closes = 0;
  const text = source.replaceAll(
    COLOR_TAG,
    (match, slashes: string, tag: string, color: string | undefined) => {
      if (slashes.length % 2 === 1) return match;
      const mark = String.fromCodePoint(
        color === undefined ? CLOSE_BASE + closes++ : OPEN_BASE + opens++
      );
      tags.set(mark, {
        ...(color === undefined ? {} : { color: color.toLowerCase() }),
        raw: tag
      });
      return slashes + mark;
    }
  );
  return { tags, text };
};

/** Puts the typed tags back into a literal string. */
const restore = (value: string, tags: Tags) =>
  value.replaceAll(PLACEHOLDERS, (mark) => tags.get(mark)?.raw ?? mark);

/** Whether a link target is an absolute http(s) URL. */
// spec: docs/specs/ui/classic-menu.md#chat-markup
const safeHref = (url: string): string | undefined => {
  if (PLACEHOLDER.test(url)) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
      ? parsed.href
      : undefined;
  } catch {
    return undefined;
  }
};

/** Converts allowlisted mdast nodes; any other node is the source it was parsed from. */
const convert = (
  nodes: readonly (Nodes | PhrasingContent)[],
  text: string,
  tags: Tags
): ChatInline[] =>
  nodes.flatMap((node): ChatInline[] => {
    /** The node's own source, as typed. */
    const literal = (): ChatInline[] => {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      return start === undefined || end === undefined
        ? []
        : [{ kind: 'text', text: restore(text.slice(start, end), tags) }];
    };
    switch (node.type) {
      case 'delete':
      case 'emphasis':
      case 'strong':
        return [
          { children: convert(node.children, text, tags), kind: node.type }
        ];
      case 'inlineCode':
        return [{ kind: 'code', text: restore(node.value, tags) }];
      case 'link': {
        const href = safeHref(node.url);
        return href === undefined
          ? literal()
          : [
              {
                children: convert(node.children, text, tags),
                href,
                kind: 'link'
              }
            ];
      }
      case 'paragraph':
        return convert(node.children, text, tags);
      case 'root':
        return node.children.flatMap((child, index) => [
          ...(index === 0 ? [] : [{ kind: 'text', text: ' ' } as const]),
          ...convert([child], text, tags)
        ]);
      case 'text':
        return [{ kind: 'text', text: node.value }];
      default:
        return literal();
    }
  });

/** One piece of a sibling list while colour tags are matched: content, or a tag still to pair. */
type Piece =
  | ChatInline
  | { readonly kind: 'close'; readonly mark: string }
  | { readonly kind: 'open'; readonly mark: string };

/**
 * Pairs the colour tags among siblings and wraps what lies between; an unpaired or empty pair is its typed text. Tags
 * pair only within one parent, so `[color=#f00]**a[/color]**` stays literal.
 */
const colour = (nodes: readonly ChatInline[], tags: Tags): ChatInline[] => {
  const pieces: Piece[] = nodes.flatMap((node): Piece[] => {
    if (node.kind === 'code') return [node];
    if (node.kind !== 'text')
      return [{ ...node, children: colour(node.children, tags) }];
    return node.text
      .split(/([-])/u)
      .filter((part) => part !== '')
      .map((part): Piece => {
        const tag = PLACEHOLDER.test(part) ? tags.get(part) : undefined;
        if (tag === undefined) return { kind: 'text', text: part };
        return { kind: tag.color === undefined ? 'close' : 'open', mark: part };
      });
  });
  /** Open frames: the opening tag and what has been read inside it. */
  const stack: { mark: string; out: ChatInline[] }[] = [{ mark: '', out: [] }];
  /** The innermost open frame's content. */
  const top = () => stack.at(-1)?.out ?? [];
  /** Appends content, merging neighbouring text. */
  const push = (out: ChatInline[], node: ChatInline) => {
    const last = out.at(-1);
    if (last?.kind === 'text' && node.kind === 'text')
      out[out.length - 1] = { kind: 'text', text: last.text + node.text };
    else out.push(node);
  };
  /** A tag as its typed text. */
  const raw = (mark: string): ChatInline => ({
    kind: 'text',
    text: tags.get(mark)?.raw ?? mark
  });
  for (const piece of pieces) {
    if (piece.kind === 'open') stack.push({ mark: piece.mark, out: [] });
    else if (piece.kind === 'close') {
      const frame = stack.length > 1 ? stack.pop() : undefined;
      const color = frame && tags.get(frame.mark)?.color;
      if (!frame || color === undefined || frame.out.length === 0) {
        if (frame) push(top(), raw(frame.mark));
        for (const node of frame?.out ?? []) push(top(), node);
        push(top(), raw(piece.mark));
      } else push(top(), { children: frame.out, color, kind: 'color' });
    } else push(top(), piece);
  }
  while (stack.length > 1) {
    const frame = stack.pop();
    if (!frame) break;
    push(top(), raw(frame.mark));
    for (const node of frame.out) push(top(), node);
  }
  return stack[0]?.out ?? [];
};

/**
 * Parses one sent chat line into its rendered pieces. Pure and deterministic; the line itself is never changed, so
 * what a sender typed is what is stored and sent.
 * @param source the line as sent
 * @returns the pieces, in order
 */
// spec: docs/specs/ui/classic-menu.md#chat-markup
export const parseChatMarkup = (source: string): readonly ChatInline[] => {
  const { tags, text } = placeTags(source);
  const tree = fromMarkdown(text, {
    extensions: [
      INLINE_ONLY,
      gfmStrikethrough({ singleTilde: false }),
      gfmAutolinkLiteral()
    ],
    mdastExtensions: [
      gfmStrikethroughFromMarkdown(),
      gfmAutolinkLiteralFromMarkdown()
    ]
  });
  return colour(convert([tree], text, tags), tags);
};

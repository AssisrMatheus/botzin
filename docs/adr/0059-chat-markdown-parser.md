# ADR 0059: Chat Markdown through the remark parser, rendered by Solid from an allowlist

> **Status:** Proposed, 2026-11-24 (T-498)

## Context

The owner asked for inline Markdown in sent global and room chat lines: strong, emphasis, strike, inline code, safe
clickable links and autolinks, plus a colour syntax. Typing stays plain text, with no toolbar and no draft preview. A
chat line is untrusted text from another player, at most 240 characters (`packages/classic-directory/src/directory.ts`
`appendLine`). It must never reach the page as HTML, only http(s) links may be clickable, and malformed or unsupported
input must show as typed. The UI is Solid 2.0.3 (ADR 0041) and renders on the server too.

Markdown has no colour syntax, so one had to be chosen.

## Decision

1. **Parse with `mdast-util-from-markdown` 2.1.0** (the remark family's framework-independent parser, built on
   micromark 4), with the GFM strikethrough (`singleTilde: false`) and autolink-literal extensions, all versions the
   lockfile already held. Block constructs and raw HTML are turned off, so headings, lists, quotes, fences and tags stay
   literal. Images are parsed and then shown as their source.
2. **Render an allowlisted tree with Solid.** `packages/ui/src/menu/chat-markup.ts` reduces the mdast tree to text,
   strong, emphasis, delete, inline code, link and colour pieces. Any other node becomes the exact source it was
   parsed from. A link is kept only when `new URL` reads it as an absolute `http:` or `https:` URL. `ChatMarkup.tsx`
   builds text nodes and elements; nothing is set as HTML.
3. **Colour is `[color=#RRGGBB]text[/color]`** (`#RGB` too), the bulletin-board form many players know. Before parsing,
   each unescaped tag is swapped for a private-use placeholder, so Markdown treats it as text. Tags pair only among
   siblings after parsing, so colour wraps formatted text but never crosses an element. An unpaired, empty or escaped
   tag, or a tag inside inline code, is shown as typed. The colour reaches CSS as the `--chat-color` variable.
4. **Opt-in per transcript.** `ChatTranscript` renders markup only with `markup`. Global and room chat set it; the channel
   lobby, nicknames and match chat stay plain.

## Alternatives

- **pmndrs (first candidate, owner rule).** `pmndrs/docs` turns MDX into a Next.js documentation site at build time. It
  is not a runtime chat renderer, and it pulls in React and Next.js.
- **Vercel Streamdown, and shadcn's AI Elements Markdown response.** Both are React components; the shell is Solid 2.
- **`solid-markdown`.** Its peer range is `solid-js` ^1.6; the app runs Solid 2.0.3.
- **`markdown-to-jsx` 9.11.0 (`/solid`).** It imports `solid-js/h`, which Solid 2.0.3 does not export.
- **A hand-written inline parser.** It would re-implement CommonMark's delimiter, escape and autolink rules for no gain.

## Consequences

- `packages/ui` depends directly on `mdast-util-from-markdown`, `mdast-util-gfm-strikethrough`,
  `mdast-util-gfm-autolink-literal`, `micromark-extension-gfm-strikethrough` and
  `micromark-extension-gfm-autolink-literal`, plus `@types/mdast` for the node types. All were already in the lockfile.
- The stored and transmitted text is unchanged; only the transcript renders it. Old clients show the source.
- Parsing runs in the DOM shell (INV-STRUCTURE-005 allows presentation there), once per line render, bounded by 240
  characters.
- Spec: [`specs/ui/classic-menu.md#chat-markup`](../specs/ui/classic-menu.md#chat-markup).

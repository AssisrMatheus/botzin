# SolidJS 2

> **Status:** Built (researched 2026-11-19 against `solid-js` and `@solidjs/web` 2.0.3, `@solidjs/vite-plugin` 3.0.1,
> `eslint-plugin-solid` 0.20.0)

How Solid 2 code is written in this repository: the UI shell under `apps/game/src/shell/` and anything else that
renders with `solid-js` ([ADR 0034](../adr/0034-solid-2-through-vite.md), [shell spec](../specs/game/shell.md#solid)).
Read [`typescript.md`](typescript.md) first; this page adds what is specific to Solid 2. The team's habits come from
React and Solid 1.x, and both are wrong in many small ways in Solid 2. Each section states the rule, the reason, a
minimal example and the source.

## Sources and how far to trust them

Trust in this order. Every rule below cites one of them.

1. **The installed packages.** `apps/game/node_modules/solid-js/CHEATSHEET.md` (the 2.0 reference, which ends with a
   "What changed from 1.x" list), `solid-js/skills/solid-2.0/SKILL.md`, `solid-js/skills/reactivity-diagnostics/SKILL.md`
   (one repair section per diagnostic code), the `.d.ts` files, `@solidjs/vite-plugin/README.md` and
   `@solidjs/signals/README.md`. They match the installed version by construction; where the website and the
   cheatsheet disagree, the cheatsheet wins ([AI tools guide](https://docs.solidjs.com/guides/ai-tools)).
2. **Solid's documentation**, which is the 2.0 documentation: [`docs.solidjs.com/llms.txt`](https://docs.solidjs.com/llms.txt)
   indexes every page, and adding `.md` to a page URL returns its Markdown.
3. **The 2.0 design record** in the solid repository: [`documentation/solid-2.0/`](https://github.com/solidjs/solid/tree/main/documentation/solid-2.0)
   (`MIGRATION.md` and the RFCs `01`–`12`, frozen at 2.0.0).

No secondary source (blog posts, talks) was needed: sources 1 to 3 covered every topic on this page. Where they are
silent or still changing, the page says so ([Open questions](#open-questions)).

Short names used below: **CS** = `solid-js/CHEATSHEET.md`, **SK** = `solid-js/skills/solid-2.0/SKILL.md`, **DX** =
`solid-js/skills/reactivity-diagnostics/SKILL.md`, **RFC-07** = [`07-dom.md`](https://github.com/solidjs/solid/blob/main/documentation/solid-2.0/07-dom.md),
**MIG** = [`MIGRATION.md`](https://github.com/solidjs/solid/blob/main/documentation/solid-2.0/MIGRATION.md).

## The five changes that bite first

1. **`createEffect(compute, apply)`.** The one-argument form is gone; the compute tracks, the apply acts and is
   untracked ([Effects](#effects-compute-then-apply)).
2. **Writes land after a microtask.** `setX(1); x()` still returns the old value until `flush()`; tests must
   `flush()` before asserting ([Batching](#batching-and-when-updates-land)).
3. **No writes from owned scopes.** Writing a signal or store in a component body, memo or effect compute throws in
   dev; write from handlers, `onSettled`, effect apply or actions ([Rules for effects](#what-must-not-happen-in-a-computation)).
4. **Stores are written through a draft.** `setStore(s => { s.a.b = 1; })`; path setters, `produce` and
   `solid-js/store` are gone ([Stores](#stores-and-projections)).
5. **Imports and names moved.** `solid-js/web` → `@solidjs/web`, `jsxImportSource: "@solidjs/web"`, `Suspense` →
   `Loading`, `Index` → `<For keyed={false}>`, `classList` → `class={{…}}`, `use:` → `ref={directive()}`,
   `onMount` → `onSettled`, `mergeProps`/`splitProps` → `merge`/`omit` ([1.x → 2.0 table](#1x--20)).

## Reactivity

### Read reactive values only inside a tracking scope

**Rule.** Read a signal, memo or prop in JSX, in a memo's function, or in an effect's compute. A component body is not
a tracking scope: a read there is a one-time snapshot, and dev warns `STRICT_READ_UNTRACKED`.

**Why.** A component runs once. Solid re-runs only the expressions that read a value
([Reactivity](https://docs.solidjs.com/concepts/reactivity)).

```tsx
const [quantity, setQuantity] = createSignal(1);
const subtotal = quantity() * price; // wrong: computed once
const total = () => quantity() * price; // right: re-read where JSX calls it
return <p>{total()}</p>;
```

Do not wrap a read in `untrack` to silence the warning: the value still never updates. `untrack(() => props.x)` is
only for a value the author has decided is fixed for the component's life and that is never downstream of async
(DX, `STRICT_READ_UNTRACKED`). Hooks and primitives take accessors (`useThing(() => props.id)`) and read them in their
own memos and effects (SK).

### Derive with a function; memoise only when it pays

**Rule.** A derived value is a plain function by default. Use `createMemo` when several readers share it, when it is
expensive, or when its equality check should stop a chain.

**Why.** A memo is a graph node; a function with one reader costs nothing extra. A memo's `equals` (default `===`)
notifies nobody when the new value equals the old one ([Reactivity, "Try it"](https://docs.solidjs.com/concepts/reactivity)).

```ts
const subtotal = createMemo(() => quantity() * price); // four readers
const shipping = createMemo(() => (subtotal() >= 50 ? 0 : 5)); // equality stops the chain
const total = () => subtotal() + shipping(); // one reader
```

Options: `createMemo(fn, { equals })`, `{ lazy: true }` (first compute deferred until read). `createSignal(fn)` is a
**writable derived signal**: it follows `fn` and can be overwritten locally until the source changes, which replaces
the 1.x "copy a prop into a signal with an effect" pattern (CS, "Signals & memos";
[Avoid unnecessary effects](https://docs.solidjs.com/guides/avoid-unnecessary-effects)). A function passed to a setter is
an updater, so store a function value as `setHandler(() => fn)` ([TypeScript guide](https://docs.solidjs.com/guides/typescript)).

### Effects: compute, then apply

**Rule.** `createEffect(compute, apply)`. Every read that should re-run the effect goes in `compute`; `apply` receives
the value (and the previous one) and does the side effect. `apply` may return a cleanup, which runs before the next
apply and on disposal; it may return nothing else (dev throws).

**Why.** The compute is the dependency list, so it is visible. Reads in `apply` are untracked, so a signal read there
never re-runs the effect ([`createEffect`](https://docs.solidjs.com/reference/solid-js/reactivity/create-effect),
[Reactivity, "Effects"](https://docs.solidjs.com/concepts/reactivity)).

```ts
createEffect(
  () => productId(),
  (id) => {
    const source = new EventSource(`/stock/${id}`);
    source.onmessage = (event) => {
      setStock(Number(event.data));
    };
    return () => source.close();
  }
);
```

- Effects never compare: `apply` and the previous cleanup run every time `compute` re-runs, even on an equal value.
  To skip unchanged values, read a memo in `compute` (CS, "Effects").
- `{ defer: true }` skips the first run; `createEffect(compute, { effect, error })` handles errors (CS).
- Write `(v) => { setX(v); }` with braces: a setter returns its value, and `apply` may return only a cleanup
  ([Reactivity](https://docs.solidjs.com/concepts/reactivity)).
- `createRenderEffect` (runs during render) and `createTrackedEffect` (one function, tracked) are escape hatches for
  library code; application code uses `createEffect` (CS, "Advanced").

### Use an effect only where state leaves Solid

**Rule.** Before writing an effect, check whether the value is a derivation (function, memo, async memo, writable
derived signal) or belongs in the event handler that caused it. Keep `createEffect` for the imperative boundary: the
DOM outside JSX, a canvas, a third-party instance, storage, analytics.

**Why.** An effect that copies one signal into another makes a second copy of the state that lags the first by one
update; dev attribution reports it as `EFFECT_RELAY_TEAR` or `EFFECT_WRITES_OWN_SOURCE`
([Avoid unnecessary effects](https://docs.solidjs.com/guides/avoid-unnecessary-effects),
[diagnostics index](https://docs.solidjs.com/reference/solid-js/diagnostics)).

```ts
// wrong: a relay
createEffect(
  () => quantity() * price,
  (v) => {
    setSubtotal(v);
  }
);
// right
const subtotal = () => quantity() * price;
```

### Batching and when updates land

**Rule.** Assume a write is visible only after the current synchronous code finishes. Use the updater form when the
next value depends on the old one; call `flush()` only where code truly needs the value now (tests, imperative code
that reads right after writing).

**Why.** Solid 2 stages writes and applies them together in a microtask, so readers see one consistent final state.
`batch` is removed because this is the default ([Reactivity, "When updates land"](https://docs.solidjs.com/concepts/reactivity),
[`flush`](https://docs.solidjs.com/reference/solid-js/reactivity/flush), CS).

```ts
setQuantity(3);
quantity(); // still the old value
flush();
quantity(); // 3
```

`flush()` inside an effect's apply is a no-op (`FLUSH_IN_EFFECT_CALLBACK`) (DX). Writes made in one synchronous frame
land together; if one of them starts async work the others are held with it. To land a write on its own (close a menu
before calling `props.onSelect`), wrap it in `onFlush(() => setOpen(false))`, not `queueMicrotask` or `setTimeout`
(SK, [`onFlush`](https://docs.solidjs.com/reference/solid-js/lifecycle-actions/on-flush)).

### What must not happen in a computation

**Rule.** In a component body, a memo function or an effect compute: no signal or store writes, no `flush()`, no
`action()` calls. In an effect apply, an `onSettled` callback or a `ref` callback: no new signals, memos, effects or
roots, and no `onCleanup` (return a cleanup instead).

**Why.** Computations must be pure so the graph can re-run them in any order; the dev build throws
`REACTIVE_WRITE_IN_OWNED_SCOPE`, `ACTION_CALLED_IN_OWNED_SCOPE`, `PRIMITIVE_IN_FORBIDDEN_SCOPE` and
`CLEANUP_IN_FORBIDDEN_SCOPE`. `untrack` does not exempt a write: the guard is about the owner, not tracking (CS,
"Behavior changes"; DX). A signal that is genuinely internal state written from an owned scope opts in with
`createSignal(v, { ownedWrite: true })` (CS).

```ts
// wrong: writes from a memo
const doubled = createMemo(() => {
  setLog(count());
  return count() * 2;
});
// right: derive; write only from handlers, onSettled or effect apply
const doubled = createMemo(() => count() * 2);
```

### Ownership, disposal and lifecycle

**Rule.** Create memos and effects in a component body (or a primitive called from one) so the component owns and
disposes them. For component-level setup and teardown, use `onSettled(() => { setup(); return cleanup; })`. Keep
`onCleanup` for custom-primitive and library internals. Never create an effect in an event handler.

**Why.** Every primitive belongs to the owner running when it is created; disposing the owner runs its cleanups and
stops its computations. A handler runs with no owner, so an effect made there is never disposed (`NO_OWNER_EFFECT`)
([Reactivity, "Ownership"](https://docs.solidjs.com/concepts/reactivity)). `onSettled` runs once after the first
reactive settle, pairs setup with teardown in one block, and does not run on the server; the
[`onCleanup` reference](https://docs.solidjs.com/reference/solid-js/advanced/specialized-reactivity/on-cleanup) calls
`onCleanup` "rare" in 2.0 user code and reserves it for primitive internals (CS, "Effects").

```ts
onSettled(() => {
  const id = setInterval(tick, 1000);
  return () => clearInterval(id);
});
```

Cleanup order: children are disposed before the owner's own cleanups, and within one owner later registrations run
first (`onCleanup` reference). `createRoot(dispose => …)` is for tests and non-component entry points; in 2.0 a nested
root is **owned by its parent** by default, and `runWithOwner(null, fn)` detaches it (CS; MIG, "Nested createRoot is
owned by its parent").

### Async values, `Loading` and transitions

**Rule.** Put async work in a derivation: a memo (or `createStore(fn)`, `createProjection`) that returns a Promise or
AsyncIterable. Wrap its readers in `<Loading fallback>`, show in-flight changes with `isPending(() => x())`, and
handle errors with `<Errored>`. Mutations are `action(function* () { … })` with `createOptimistic` /
`createOptimisticStore`.

**Why.** 2.0 removed `createResource`, `Suspense`, `ErrorBoundary`, `startTransition` and `useTransition`. Transitions
are built in: a held change keeps the current screen until the new value lands
([Async reactivity](https://docs.solidjs.com/concepts/async-reactivity), CS "Async", SK).

```tsx
const user = createMemo(() => fetchUser(id()));
<Loading fallback={<Spinner />}>
  {isPending(() => user()) ? 'Updating…' : user().name}
</Loading>;
```

- `isPending` is not 1.x `.loading`: it is true only while a value change is in flight. A bare `refresh(x)` is quiet;
  `affects(x); refresh(x)` makes it read as pending (CS).
- `latest(x)` peeks at the in-flight value; `createDeferred(fn)` lags but never leads (React's `useDeferredValue`) (CS).
- `<Loading on={id()}>` takes the dependency's **value**, not an accessor (`LOADING_ON_ACCESSOR`) (diagnostics index).
- Don't cache a promise or `import()` created inside a compute in anything that outlives it: during hydration computes
  run once with a fake `Promise` and `fetch` that never settle (CS "SSR", SK).

The shell has no server data today; this section matters when the shell starts loading content packs or lobby data.

## Stores and projections

### Write through the draft

**Rule.** `createStore` and its helpers come from `solid-js`. The setter takes a draft callback: mutate the draft in
place. Return a new value only when mutation is awkward (filtering); that return is shallow (arrays replace by index
and length, objects diff at the top level). A write outside the setter is ignored (`STORE_WRITE_OUTSIDE_SETTER`).

**Why.** Draft writes notify only the readers of the properties that changed; rebuilding objects replaces what every
reader depends on and makes `<For>` rebuild rows ([Stores](https://docs.solidjs.com/concepts/stores), CS "Stores",
[From React, "Objects and reducers"](https://docs.solidjs.com/migration/from-react)).

```ts
const [cart, setCart] = createStore({ items: [] as CartItem[], coupon: '' });
setCart((draft) => {
  draft.coupon = 'SAVE5';
  draft.items.push(item);
});
setCart((draft) => {
  draft.items = draft.items.filter((i) => i.id !== id); // remove: assign the filtered array
});
```

`undefined` in a setter or `merge` is a real value that overrides; it does not mean "skip" (CS). The 1.x path form
`setStore('user', 'name', 'B')` is gone; `storePath` exists only as a migration helper
([`storePath`](https://docs.solidjs.com/reference/solid-js/advanced/store-advanced/store-path)).

### Reconcile, project and derive

**Rule.** Merge new external data into a store with `reconcile(data, key)` inside the setter. Derive a read-only store
with `createProjection(fn, seed, { key })`, a writable derived store with `createStore(fn, seed)`. Use `snapshot(store)`
(was `unwrap`) for a plain copy to serialise or hand to code that must not track. Use `deep(store)` in an effect
compute only when the effect must react to any nested change. Keep class instances out with `markRaw`.

**Why.** `reconcile` keeps identity for unchanged items, so their readers are not notified; a projection gives each
row its own key to read, which replaces 1.x `createSelector` (CS, [Performance, "Stores at scale"](https://docs.solidjs.com/guides/performance)).

```ts
setTodos((draft) => {
  reconcile(serverTodos, 'id')(draft);
});
const inCart = createProjection<Record<string, boolean>>((draft) => {
  for (const key of Object.keys(draft)) delete draft[key];
  for (const item of cart.items) draft[item.id] = true;
}, {});
```

### Store or signals

**Rule.** Use a signal for one value (a primitive, or an object replaced as a whole). Use a store for nested objects
and arrays that change field by field, and for keyed lists. For a record map whose rows are replaced whole, use
`createStore(value, { shallow: true })`.

**Why.** A store creates a tracking node per property only when something reads it, so per-field updates reach only
their readers; a signal holding an object notifies every reader on any replacement
([Performance, "Stores at scale"](https://docs.solidjs.com/guides/performance), [Stores](https://docs.solidjs.com/concepts/stores)).

### A reducer, the Solid way

**Rule.** Replace `useReducer` and `dispatch` with a factory that owns a store and returns the store plus named
functions that write through the draft. Create it in a component or a context provider, not at module scope.

**Why.** Each function is one reducer case; it changes only the fields it touches, so only their readers update
([From React, "Objects and reducers"](https://docs.solidjs.com/migration/from-react),
[State management](https://docs.solidjs.com/guides/state-management)).

```ts
/** Creates the chat log and its named transitions. */
const createChat = () => {
  const [state, setState] = createStore({ open: false, lines: [] as Line[] });
  const open = () =>
    setState((d) => {
      d.open = true;
    });
  const push = (line: Line) =>
    setState((d) => {
      d.lines.push(line);
    });
  return [state, { open, push }] as const;
};
```

## Components

### A component runs once; props are read, not destructured

**Rule.** Never destructure `props`; read `props.x` where the value is used. At the call site, pass values: call the
accessor (`<C value={count()} />`), never `<C value={count} />`. Type a prop as `Accessor<T>` only when the child needs
the function itself.

**Why.** The compiler turns each dynamic attribute into a getter on `props`, so `props.x` re-reads on each access;
destructuring reads once. This pair is "the most common AI-generated bug class in Solid" (CS "Props", SK;
[Components and JSX](https://docs.solidjs.com/concepts/components-and-jsx)). `eslint-plugin-solid` reports both
(`no-destructure`, `no-accessor-as-prop`).

```tsx
function Counter(props: { value: number }) {
  return <div>{props.value}</div>;
}
<Counter value={count()} />;
```

### Defaults and rest props: `merge` and `omit`

**Rule.** `merge(defaults, props)` replaces `mergeProps`; `omit(props, 'a', 'b')` replaces `splitProps` (it returns
only the rest; read the omitted keys from `props`). Both keep reactivity and types
([TypeScript guide](https://docs.solidjs.com/guides/typescript), [`merge`](https://docs.solidjs.com/reference/solid-js/stores/merge),
[`omit`](https://docs.solidjs.com/reference/solid-js/stores/omit)).

```tsx
function Button(
  raw: {
    label: string;
    variant?: 'primary' | 'ghost';
  } & JSX.ButtonHTMLAttributes<HTMLButtonElement>
) {
  const props = merge({ variant: 'primary' } as const, raw);
  const rest = omit(props, 'label', 'variant');
  return (
    <button {...rest} class={props.variant}>
      {props.label}
    </button>
  );
}
```

### Children

**Rule.** Render `props.children` directly. Use `children(() => props.children)` only when the component must inspect
or reuse the resolved children (it memoises them and adds `.toArray()`). A render-prop child is typed with `FlowProps`
(CS "Context, components, lazy", [`children`](https://docs.solidjs.com/reference/solid-js/components-context/children),
[TypeScript guide](https://docs.solidjs.com/guides/typescript)).

```tsx
const list = children(() => props.children);
return <ul>{list.toArray().length} items</ul>;
```

### Control flow

**Rule.** Use the control-flow components, not `.map()` or `&&` in JSX, for lists and conditions that change. Their
callback bodies are owners, not tracking scopes: read accessor arguments in JSX or a memo, never at the top of the
callback (CS "Control-flow components").

| Need                                          | 2.0                                                             | Callback arguments            |
| --------------------------------------------- | --------------------------------------------------------------- | ----------------------------- |
| List keyed by item identity                   | `<For each={xs}>`                                               | item: value, index: accessor  |
| List by position (was `<Index>`)              | `<For each={xs} keyed={false}>`                                 | item: accessor, index: number |
| List by a key                                 | `<For each={xs} keyed={(x) => x.id}>`                           | item: accessor                |
| Count or range, no diffing                    | `<Repeat count={n}>`                                            | index: number                 |
| Condition                                     | `<Show when={v()} fallback={…}>{(v) => …}</Show>`               | narrowed accessor (non-keyed) |
| Branches                                      | `<Switch fallback={…}><Match when={…}>`                         | as `Show`                     |
| Async boundary (was `Suspense`)               | `<Loading fallback>`                                            |                               |
| Error boundary (was `ErrorBoundary`)          | `<Errored fallback={(err, reset) => …}>`                        | `err` is an accessor          |
| Order sibling `Loading`s (was `SuspenseList`) | `<Reveal>`                                                      |                               |
| Dynamic component                             | `dynamic(() => C)` or `<Dynamic component>` from `@solidjs/web` |                               |

```tsx
<For each={rows()} keyed={false}>
  {(row, i) => <Row name={row().name} index={i} />}
</For>
```

**Why.** `<For>` keeps a row when the same object (or key) comes back, so a list of new objects for the same records
rebuilds every row (`UNSTABLE_LIST_IDENTITY`) ([Performance, "Lists"](https://docs.solidjs.com/guides/performance),
[Lists](https://docs.solidjs.com/guides/lists)). `eslint-plugin-solid` enforces `prefer-for` in `v2`.

### Refs and directives

**Rule.** A ref is a variable or a callback: `let el!: HTMLElement; <div ref={el} />` or `ref={(el) => …}`. There are
no ref objects. A directive is a factory that returns a ref callback: `ref={tooltip({ content })}`; compose with an
array, `ref={[a, b(x)]}`. `use:` is a compile error on native elements. Create effects and cleanups in the factory,
never in the returned callback. Do layout-dependent work in `onSettled`, not in the ref.

**Why.** A ref callback runs untracked, owns nothing, and runs before the element is attached (`el.isConnected` is
false) (CS "Refs and directives"; [Components and JSX, "Refs and directives"](https://docs.solidjs.com/concepts/components-and-jsx)).
In an array, a bare `let el` entry is never assigned: entries must be callbacks (CS).

```ts
/** Adds a native listener with options for the element's life. */
const listen = (
  type: string,
  fn: EventListener,
  options?: AddEventListenerOptions
) => {
  let element: HTMLElement | undefined;
  onSettled(() => {
    const target = element;
    if (!target) return;
    target.addEventListener(type, fn, options);
    return () => target.removeEventListener(type, fn, options);
  });
  return (next: HTMLElement) => {
    element = next;
  };
};
```

### Events

**Rule.** Use camelCase handlers (`onClick`, `onInput`). A handler binding is not reactive: decide inside a stable
handler (`onClick={(e) => (cond() ? a : b)(e)}`), never `onClick={cond() ? a : b}`. For capture, passive or once, add a
native listener from a ref directive; `on:` and `oncapture:` are gone. Lowercase `onclick` is a plain attribute, not a
handler (`LOWERCASE_EVENT_ATTRIBUTE`).

**Why.** Delegated events (click, input, keydown and the like) are handled by a listener on the **render root**, not
on `document`, and disposing the root removes it; nested Solid roots no longer forward delegated events to each other
(RFC-07 "Root-owned event delegation", MIG). A custom element that dispatches a delegated event name must set
`bubbles: true` ([Integrate non-Solid code](https://docs.solidjs.com/guides/integrate-non-solid-code)).

```tsx
<button onClick={() => props.onSave()}>Save</button>
<div ref={listen('wheel', onWheel, { passive: true })} />
```

### Context

**Rule.** `createContext<T>()` with no default is the normal form; the context object is its own provider:
`<Ctx value={v}>`, not `<Ctx.Provider>`. `useContext(Ctx)` is typed `T` and throws `ContextNotFoundError` without a
provider, so don't write a re-throwing `useX` wrapper. Use `createContext<T | null>(null)` for an optional context
(`undefined` counts as "not provided"). Create the value inside the provider so the provider owns it
(CS "Context"; [Components and JSX, "Context"](https://docs.solidjs.com/concepts/components-and-jsx)).

```tsx
const BusContext = createContext<GameBus>();
<BusContext value={bus}>{props.children}</BusContext>;
const bus = useContext(BusContext);
```

## What moved between packages

- `solid-js`: the reactive core, stores (`createStore`, `reconcile`, `snapshot`, `merge`, `omit`), control flow,
  context, `lazy`, actions. "Every API exists in `solid-js` unless noted" (CS).
- `@solidjs/web`: the DOM renderer and its JSX types: `render`, `hydrate`, `Portal`, `dynamic`/`Dynamic`,
  `clientOnly`, `isServer`, `isDev`, `renderToString`, `renderToStream` (CS "DOM rendering", "SSR").
- `@solidjs/signals`: the reactive engine that `solid-js` depends on (`solid-js/package.json` lists
  `"@solidjs/signals": "^2.0.3"`). Its README documents it as usable alone; Solid's docs never import it from
  application code. **Import from `solid-js`, never from `@solidjs/signals`** (one instance; `Multiple Solid instances`
  is a diagnostic, CS).
- `solid-js/h`, `solid-js/html`, `solid-js/universal` → `@solidjs/h`, `@solidjs/html`, `@solidjs/universal` (CS).
- `vite-plugin-solid` → `@solidjs/vite-plugin` (Vite 8 and 9) (`@solidjs/vite-plugin/README.md`).

### 1.x → 2.0

| 1.x                                               | 2.0                                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------- |
| `import … from 'solid-js/web'`                    | `import … from '@solidjs/web'`                                        |
| `import … from 'solid-js/store'`                  | `import … from 'solid-js'`                                            |
| `"jsxImportSource": "solid-js"`                   | `"jsxImportSource": "@solidjs/web"`                                   |
| `createEffect(fn)`                                | `createEffect(compute, apply)`                                        |
| `createEffect(on(dep, fn))`                       | `createEffect(() => dep(), fn)`                                       |
| `onMount(fn)` + `onCleanup`                       | `onSettled(() => { …; return cleanup; })`                             |
| `batch(fn)`                                       | default microtask batching; `flush()` to apply now                    |
| `createComputed`                                  | `createMemo`, split effect, or `createSignal(fn)`                     |
| `createResource`, `.loading`, `.error`, `refetch` | async `createMemo` + `<Loading>`, `isPending`, `<Errored>`, `refresh` |
| `startTransition`, `useTransition`                | built-in transitions, `action`, `isPending`                           |
| `Suspense` / `SuspenseList` / `ErrorBoundary`     | `Loading` / `Reveal` / `Errored`                                      |
| `<Index each>` / `indexArray`                     | `<For keyed={false}>` / `mapArray`                                    |
| `mergeProps` / `splitProps` / `unwrap`            | `merge` / `omit` / `snapshot`                                         |
| `produce`, `createMutable`, `modifyMutable`       | draft setters (default)                                               |
| `setStore('a', 'b', v)`                           | `setStore((s) => { s.a.b = v; })`                                     |
| `createSelector`                                  | `createProjection` or `createStore(fn)`                               |
| `<Ctx.Provider value>`                            | `<Ctx value>`                                                         |
| `classList={{ a: x() }}`                          | `class={{ a: x() }}` or `class={['base', { a: x() }]}`                |
| `use:dir={x}`                                     | `ref={dir(x)}`                                                        |
| `attr:`, `bool:`, `on:`, `oncapture:`             | plain attributes, `onClick`, ref callback with `addEventListener`     |
| `tabIndex`, camelCase attributes                  | `tabindex`, lowercase                                                 |
| `onError`, `catchError`                           | `<Errored>` or effect `error` option                                  |
| `observable(sig)`, `from(src)`                    | push out with `createEffect`; `createMemo(() => from(src))`           |
| `equalFn`, `getListener`                          | `isEqual`, `getObserver`                                              |
| `resetErrorBoundaries`                            | boundaries heal automatically                                         |

Sources: CS "What changed from 1.x", SK, MIG, [From Solid 1.x](https://docs.solidjs.com/migration/from-solid-1).

## DOM and performance

### Attributes and properties

**Rule.** Write HTML attributes in lowercase (`tabindex`, `for`, `readonly`). A boolean sets or removes the attribute;
pass the string `"true"` where the platform needs a string (`aria-expanded`, `aria-pressed`). Stateful form properties
(`input.value`, `checked`, `select.value`, `textarea.value`, `video.muted`, their `default*` forms and the like) are
written as properties. On a custom element, a plain attribute is a string; use `prop:name={v}` to assign a property.

**Why.** 2.0 follows HTML: attributes over properties, one model, so SSR and custom elements behave the same (RFC-07;
[Integrate non-Solid code, "Web components"](https://docs.solidjs.com/guides/integrate-non-solid-code)).

```tsx
<button aria-pressed={on() ? 'true' : 'false'} disabled={busy()} tabindex={0} />
<date-picker value={day()} prop:disabledDates={holidays()} />
```

### `class` and `style`

**Rule.** `class` takes a string, an object (`{ active: on() }`) or an array of both; never build a class string with
ternaries, template literals or `join`. There is no `classList`. `style` takes an object keyed by CSS property names
(`'background-color'`, not `backgroundColor`), with units included; keys starting with `--` set custom properties.

**Why.** The object and array forms let Solid add and remove only the changed tokens; a string replaces the whole
attribute on every change. A style object updates only the declarations that changed and removes ones set to
`null`/`undefined` (CS "Conditional classes"; [Styling and assets](https://docs.solidjs.com/building-apps/styling-and-assets);
[`style`](https://docs.solidjs.com/reference/solid-web/jsx-properties/style)). `prefer-structured-class` warns in `v2`.

```tsx
<div
  class={['hud', { 'in-match': props.match !== null }]}
  style={{ '--ui-scale': props.scale, left: `${x()}px` }}
/>
```

### CSS variables for high-frequency values

**Rule.** When a value changes often and drives several style rules, write one CSS custom property through `style`
and let CSS do the rest.

**Why.** One declaration update instead of many bindings; the style object writes only the declaration that changed
([`style`](https://docs.solidjs.com/reference/solid-web/jsx-properties/style)). This is a project rule built on that
documented behaviour; Solid's docs do not state it as guidance. For values that change every frame, the canvas rules
in [`threejs.md`](threejs.md) apply first.

### Inputs

**Rule.** Keep typing in a draft signal written from `onInput`, and commit on `onChange` or submit. When a handler
rejects or transforms input, also set `e.currentTarget.value = next`. For uncontrolled inputs use `defaultValue` and
read the value on submit.

**Why.** `value={x()}` writes the DOM property whenever the binding re-runs, without comparing with what the DOM
holds; a change to any other dynamic attribute in the same template re-runs it and can erase typed text
(`UNCOMMITTED_INPUT_OVERWRITTEN`). An unchanged signal does not revert the DOM (CS "Form inputs", RFC-07).

```tsx
<input
  value={draft()}
  onInput={(e) => setDraft(e.currentTarget.value)}
  onChange={() => props.onCommit(draft())}
/>
```

### Lists at scale

**Rule.** Hand `<For>` the same objects for the same records (store objects, or `reconcile` on refresh); put per-row
derived flags in a projection or a store keyed by id, not in a fresh object per row; use `<Repeat>` for fixed-count
rows; render a window for very long lists.

**Why.** Every rebuilt row is disposed and recreated; every row reading `cart.items.some(…)` subscribes to the whole
array and re-runs on any change (`HUGE_FAN_OUT`) ([Performance](https://docs.solidjs.com/guides/performance),
[Lists](https://docs.solidjs.com/guides/lists)).

### Code splitting and tree-shaking

**Rule.** Split with `lazy(() => import('./X'))` under a `<Loading>` at the boundary between what the first screen
shows and what it doesn't; call `X.preload()` to start early. `lazyModule` does the same for non-component modules.
Import named exports from `solid-js` and `@solidjs/web`.

**Why.** A chunk the first screen needs is an extra round trip ([Performance, "Code splitting"](https://docs.solidjs.com/guides/performance)).
Both packages declare `"sideEffects": false` (their `package.json`), so unused exports are dropped. The dev build
(`vite dev`) carries the diagnostics and is slower; judge speed on a production build
([Performance, "The development build is slow"](https://docs.solidjs.com/guides/performance),
`@solidjs/vite-plugin/README.md` `options.dev`).

## SSR, hydration and islands

The shell is one Astro island (`<Game client:load />`, `@astrojs/solid-js` 8, ADR 0041): its build renders it on
the server and the browser hydrates it ([shell spec](../specs/game/shell.md#solid)), so these rules hold for every
module the shell imports.

**Rule.** Browser APIs run only in an effect's apply, an `onSettled` callback, or a subtree that renders only in the
browser (`clientOnly(() => import('./X'))` from `@solidjs/web`, with a `fallback`). Module scope holds constants and
`createContext` calls, never signals or stores. `isServer` is a build-time constant for shared code.

**Why.** On the server one module instance serves every request, so module-scope state leaks between users; effect
apply and `onSettled` do not run on the server, but computes may
([Rendering and SSR](https://docs.solidjs.com/concepts/rendering-and-ssr),
[State management](https://docs.solidjs.com/guides/state-management),
[SSR-safe code](https://docs.solidjs.com/guides/ssr-safe-code)).

```tsx
const StoreMap = clientOnly(() => import('./StoreMap')); // client-only at the leaf
<StoreMap fallback={<div class="map-placeholder" />} center={center()} />;
```

"Client-only at the leaf" means the page and its data render on the server and only the browser-bound component is
wrapped; fetch above the `clientOnly` boundary and pass the data in, because async reads inside it start in the
browser (`clientOnly` reference). Solid's word for islands is hydration control: `<NoHydration>` renders a subtree
without hydration keys and `<Hydration>` re-enables it, paired with `hydrate(…, { renderId })`
([Rendering and SSR, "Controlling hydration"](https://docs.solidjs.com/concepts/rendering-and-ssr)). Astro's own
islands (`client:*` directives) come from `@astrojs/solid-js` 8, which supports Solid 2 (ADR 0041). `Portal` throws on the
server (CS).

## Integrating outside code

### An external bus or store

**Rule.** Turn an external push source into Solid state in one of two documented shapes, inside an owner:

- `createMemo(() => from((next) => source.subscribe(next)))` when the subscription depends on reactive inputs or the
  value may be async; the memo closes the subscription on re-run and disposal
  ([`from`](https://docs.solidjs.com/reference/solid-js/reactivity/from),
  [Integrate non-Solid code](https://docs.solidjs.com/guides/integrate-non-solid-code)).
- A signal written from the subscription, subscribed in `onSettled` that returns the unsubscribe, when the source is
  fixed ([From React, "External stores"](https://docs.solidjs.com/migration/from-react),
  [Custom primitives](https://docs.solidjs.com/guides/custom-primitives)).

Select narrowly (one signal per value the component shows) and give the signal an `equals` (or compare before
writing) so an unchanged value notifies nobody. For many fields that change independently, write into a store through
the draft or `reconcile`. Pushing Solid state out to the bus is an effect at the boundary.

**Why.** The subscription must end with the owner; a write from the subscription callback runs outside any owned
scope, so it is allowed. `onSettled` does not run on the server and its starting value matches the server render.

```ts
/** The bus's online flag as a signal, for the life of the calling owner. */
const createOnline = (bus: Bus) => {
  const [online, setOnline] = createSignal(bus.getState().online);
  onSettled(() => bus.subscribe(() => setOnline(bus.getState().online)));
  return online;
};
```

A primitive that subscribes in its body and releases with `onCleanup` also works (it is "custom-primitive internals",
per the `onCleanup` reference), but it subscribes before the first render settles and also runs on the server.

### Imperative libraries and animation

**Rule.** Create the library instance once in `onSettled` and return its teardown; push each new value with
`createEffect` whose compute reads every input. Get the DOM node through `ref`. Guard async imports with a `disposed`
flag in the cleanup.

**Why.** `onSettled` runs after the element exists and does not track, so reading data there draws once and never
updates ([Integrate non-Solid code](https://docs.solidjs.com/guides/integrate-non-solid-code)).

```tsx
let canvas!: HTMLCanvasElement;
let chart: Chart | undefined;
onSettled(() => {
  chart = new Chart(canvas, { data: props.totals });
  return () => chart?.destroy();
});
createEffect(
  () => props.totals,
  (totals) => chart?.update(totals)
);
return <canvas ref={canvas} />;
```

### Portals and custom elements

`<Portal mount={el}>` renders children into another node while they stay in the component's owner; the server renders
nothing for it. Declare a custom element's types by augmenting `JSX.IntrinsicElements` in `declare module
'@solidjs/web'` (not `solid-js`), in a module file (`export {}`) with no same-named `.ts` beside it
([Integrate non-Solid code](https://docs.solidjs.com/guides/integrate-non-solid-code),
[TypeScript guide](https://docs.solidjs.com/guides/typescript)).

## TypeScript

- **JSX settings.** `"jsx": "preserve"` and `"jsxImportSource": "@solidjs/web"`; the Vite plugin compiles JSX. There is
  no `JSX` export on `solid-js` and no `solid-js/jsx-runtime` ([Manual setup](https://docs.solidjs.com/getting-started/manual-setup),
  [TypeScript guide](https://docs.solidjs.com/guides/typescript), CS). `apps/game/tsconfig.json` already does this.
- **Components.** A function with a typed `props` parameter by default; `Component<P>` when the component is a value
  (a map, `dynamic()`, `lazy()`). `Component` has no implicit `children`; use `ParentProps`, `VoidProps` (forbids
  children) or `FlowProps<P, C>` (requires children of type `C`). Reuse props with `ComponentProps<typeof X>`; the
  `@solidjs/web` version also accepts a tag name, `ComponentProps<'button'>`.
- **Elements.** `JSX.Element` from `@solidjs/web` for markup props; the renderer-neutral types (`Component`, `Element`,
  `Accessor`, `Setter`, `Store`) come from `solid-js`.
- **Signals.** `createSignal<T>()` without a value is `Signal<T | undefined>`. An async memo is typed by its settled
  value. `Setter<T>` for a setter passed down.
- **Stores.** `Store<T>` is `T`, so a store passes where `T` is expected; the draft is typed `T`, so bad writes fail
  at the line. `createStore(fn, seed)` needs a complete seed.
- **Events.** Inline handlers are typed from their element; read `event.currentTarget`. Out-of-line handlers use
  `JSX.EventHandler<HTMLButtonElement, MouseEvent>` or `JSX.InputEventHandler<…>`; forwarded handler props use
  `JSX.EventHandlerUnion`.
- **Refs.** `let el!: HTMLInputElement` when every read is in a handler or `onSettled`; a component that exposes its
  element takes `Ref<T>` from `solid-js` and passes it to `ref`.

Source for this section: [TypeScript guide](https://docs.solidjs.com/guides/typescript) unless noted.

## Testing

**Rule.** Test what the user sees. Call `flush()` after an event or a setter and before asserting; await `resolve(() =>
x())` (or an async query) for async values, because `flush()` does not wait for promises. Run reactive code outside
components under `createRoot((dispose) => …)` and dispose it. Test in development mode, and fix diagnostics rather
than silence them.

**Why.** Writes are staged until the microtask; primitives without an owner leak
([Testing](https://docs.solidjs.com/guides/testing), [From Solid 1.x, "Update tests"](https://docs.solidjs.com/migration/from-solid-1), CS).

```ts
createRoot((dispose) => {
  const [count, setCount] = createSignal(0);
  setCount(1);
  flush();
  expect(count()).toBe(1);
  dispose();
});
```

What Solid recommends for components: Vitest with jsdom, `@solidjs/testing-library@next` (1.0.0-rc.2 on 2026-11-19,
peer `solid-js >=2.0.0-0`; `latest` 0.8.x is the 1.x line), `render(() => <C />)`, `fireEvent`, `flush()`,
`afterEach(cleanup)`; Vitest browser mode when layout, focus or browser APIs matter. `@solidjs/diagnostics`
(`captureArtifact`, `expectNoDiagnostics`, `expectRerunBudget`) turns "this re-runs only once" into a test
([AI tools](https://docs.solidjs.com/guides/ai-tools)). **This repository differs:** tests run under `bun test`, which
picks Solid's server build, and markup tests call `renderToString` ([shell spec](../specs/game/shell.md#solid)). Solid's
docs do not cover Bun. Server-build markup tests cannot exercise effects, `onSettled`, refs or events, so
interaction behaviour needs the e2e harness or a DOM test setup.

## ESLint

`@botzin/eslint-config/solid` applies `eslint-plugin-solid/configs/v2` to `*.{jsx,tsx}` (settings `{ solid: { version:
2 } }`). What the installed 0.20.0 `v2` preset turns on:

| Rule                                                                                                        | Level | Catches                                                                          |
| ----------------------------------------------------------------------------------------------------------- | ----- | -------------------------------------------------------------------------------- |
| `removed-api`                                                                                               | error | 1.x APIs that no longer exist (`batch`, `createResource`, `Index`, `onMount`, …) |
| `no-single-arg-create-effect`                                                                               | error | `createEffect(fn)`                                                               |
| `no-accessor-as-prop`                                                                                       | error | `<C value={count} />`                                                            |
| `no-destructure`                                                                                            | error | destructured props                                                               |
| `no-store-mutation-outside-setter`                                                                          | error | `store.x = 1`                                                                    |
| `no-write-in-pure-computation`                                                                              | error | writes in memos, effect computes, bodies                                         |
| `reactivity`                                                                                                | warn  | reads outside tracking scopes, lost reactivity                                   |
| `prefer-for`                                                                                                | error | `.map()` in JSX                                                                  |
| `event-handlers`, `no-react-specific-props`, `no-unknown-namespaces`                                        | error | `onclick`, `className`, `htmlFor`, `use:`/`attr:`                                |
| `no-boolean-enumerated-attribute`                                                                           | error | `aria-pressed={true}` and similar                                                |
| `prefer-structured-class`, `style-prop`                                                                     | warn  | class strings, camelCase or unitless style keys                                  |
| `no-unused-signal`, `components-return-once`, `imports`, `self-closing-comp`                                | warn  |                                                                                  |
| `no-innerhtml`, `jsx-no-script-url`, `validate-jsx-nesting`, `jsx-no-duplicate-props`, `no-unassigned-vars` | error |                                                                                  |
| server-function rules (`valid-use-server`, …)                                                               | error | not used here                                                                    |

`v2-strict` adds `no-module-scope-reactive-primitive` and `no-restated-default-options` (errors) and
`prefer-onSettled-for-side-effects` (warn), and promotes `no-unused-signal` and `prefer-structured-class` to errors.
Rules read from the installed `eslint-plugin-solid/configs/v2` and `v2-strict`; the
[AI tools guide](https://docs.solidjs.com/guides/ai-tools) describes the same split. Never turn a rule `off`; a
suppression carries a reason ([`typescript.md`](typescript.md)).

## Open questions

- **`<Loading on>` re-arming** is marked as still changing: "how a re-armed boundary treats data an earlier change
  still holds is deferred to a separate change" (CS, dated 2026-10-06).
- **`@solidjs/testing-library` for 2.0** is a release candidate (`1.0.0-rc.2`), and Solid's docs say nothing about
  Bun's test runner.
- **Astro.** Solid's docs do not mention Astro; the official Astro integration supports Solid 2 from version 8,
  installed here from Astro's `main` before its npm release (ADR 0041).
- **`@solidjs/signals` from app code.** Its README presents it as standalone, Solid's docs never import it from apps;
  this page's rule (import from `solid-js`) is an inference from that and from the single-instance diagnostic.
- **CSS-variable guidance** is this project's, built on the documented style-object behaviour, not a Solid rule.

## React and Solid 1.x habits that are wrong in Solid 2

- [ ] Destructuring props, or passing `count` instead of `count()` as a prop.
- [ ] Reading a signal or prop in the component body and expecting it to update; silencing that with `untrack`.
- [ ] One-argument `createEffect`, `on(...)`, or a dependency array.
- [ ] Copying a value into a signal from an effect (`useEffect` + `setState`); use a function, memo or `createSignal(fn)`.
- [ ] Reading a signal on the line after setting it; asserting in a test without `flush()`.
- [ ] Writing state in a memo, component body or effect compute.
- [ ] `onMount`, or `onCleanup` for component setup; use `onSettled` with a returned cleanup.
- [ ] Creating an effect inside an event handler.
- [ ] `batch`, `startTransition`, `useTransition`, `createResource`, `.loading`, `Suspense`, `ErrorBoundary`.
- [ ] `setStore('path', …)`, `produce`, `createMutable`, mutating a store outside its setter, or spreading new objects
      into a store (`map(x => ({ ...x }))`) instead of editing the draft.
- [ ] `.map()` in JSX; `<Index>`; reading a `<For>`/`<Show>` accessor at the top of its callback.
- [ ] `useRef`-style ref objects; `use:` directives; effects or `onCleanup` inside a ref callback.
- [ ] `className`, `classList`, class strings built with ternaries or `join`; camelCase style keys; unitless lengths.
- [ ] `tabIndex` and other camelCase attributes; `aria-*={true}` (boolean = presence); `on:`/`attr:`/`bool:`.
- [ ] `onClick={cond() ? a : b}` (handlers bind once).
- [ ] `<Ctx.Provider>`; a `useX()` wrapper that re-throws on a missing provider.
- [ ] Signals or stores at module scope.
- [ ] `useMemo`/`useCallback`/`React.memo` reflexes: components don't re-render, so stable callbacks need nothing.
- [ ] `import … from 'solid-js/web'` or `'solid-js/store'`; `jsxImportSource: "solid-js"`.

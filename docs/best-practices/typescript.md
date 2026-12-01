# TypeScript

> **Status:** Built

How TypeScript is written in this repository. Read it before writing or reviewing a change. ESLint
(`@botzin/eslint-config`) enforces much of it; run `pnpm lint` before reviewing by eye.

When guidance conflicts, trust in this order: (1) this page, (2) the workspace's docs page, (3) the surrounding
file's existing idiom, (4) your judgement. Be pragmatic: the goal is a codebase that reads as if one person wrote
it, not zero nits.

## Principles

1. **Modern TypeScript.** Use the newest language and platform features (`??=`, `satisfies`, `const` type
   parameters, `using`, top-level `await`, iterator helpers) before hand-rolling equivalents. We target modern
   browsers and runtimes only.
2. **Functions first.** Functions and modules are the default unit. Classes are only for genuine lifecycle or
   identity: `Error` subclasses, and third-party base classes we must extend (a three.js `Material` or `Node`).
3. **Immutable by default, mutable where performance needs it.** A function doesn't mutate what it was given; it
   returns a new value. Hot paths are the exception (see [Immutability](#immutability)).
4. **Inference first.** Don't annotate what TypeScript can infer: not locals, not return types.
5. **Name a type only when it is reused** as a contract across modules.
6. **Don't manufacture asynchrony.** Return synchronous values and existing promises directly.
7. **Expected errors are values,** not exceptions.

## Functions first

### Factories, not classes

The unit of composition is a `create*` factory. It keeps private state in its closure and returns a plain object
of methods. Everything outside code may use is on the returned object; everything else stays in the closure.

```ts
/** Creates an idempotent last-in-first-out disposer. */
export const createDisposer = () => {
  const teardowns: Teardown[] = [];
  let disposed = false;

  /** Registers a teardown to run on dispose. */
  const add = (teardown: Teardown) => {
    /* ... */
  };

  /** Runs every teardown once, newest first. */
  const dispose = () => {
    /* ... */
  };

  const disposer = { add, dispose };

  return disposer satisfies Disposable;
};
```

Why: there is no `this` to lose when a method is passed as a callback; closed-over state is really private; and a
side-effect-free `const` factory is tree-shaken when unused. Never introduce a class just to group functions or
hold state.

### One-line intent JSDoc on every function

Each function and method carries a one-line JSDoc that states its intent or the invariant it keeps, not the types
of its parameters. ESLint requires it.

```ts
/** Coalesces high-frequency moves into one sample per animation frame. */
const handleMove = (event: PointerEvent) => {
  client.set(event.clientX, event.clientY);
  frameRequest ??= requestAnimationFrame(flush);
};
```

### Expressions over statements

Use the short operators (`??=`, `||=`, `&&=`, `?.`, `?.()`) instead of their `if` forms. Return the result of an
expression rather than assigning a `let` in branches, when the expression is just as clear:

```ts
const next = typeof patch === 'function' ? patch(state) : patch;
```

### Lookup maps over long branches

Once there are three or more cases on the same value and the set can grow, branch with a map, not a `switch` or an
`if` chain. This matters most when the value comes from outside the code: a file-format tag, a packet type, a
TorqueScript opcode, a URL parameter. With `satisfies Record<Union, …>`, a new union member fails the build until it
is handled.

```ts
const SHAPE_LOADERS = {
  dif: loadInterior,
  dts: loadShape,
  ter: loadTerrain
} as const satisfies Record<AssetKind, AssetLoader>;
```

An external value is a `string` until proven otherwise. Narrow it before indexing, with
`Object.hasOwn(MAP, value)` (not `value in MAP`, which also matches `toString`) or a Zod schema, and decide the
fallback explicitly. Plain conditionals stay for one or two branches, conditions on different variables, and
early-return guards.

## Immutability

### Never blindly mutate an argument

Produce the next value instead of changing the one you were given:

```ts
/** Applies a patch and notifies subscribers when a value changed. */
const set = (patch: StorePatch<TState>) => {
  const next = typeof patch === 'function' ? patch(state) : patch;

  state = { ...state, ...next };

  for (const listener of listeners) {
    listener(state);
  }
};
```

Reassigning the factory's own private `state` binding is fine. Mutating the caller's `patch`, or a `state` object a
subscriber may still hold, is not.

### `readonly` at boundaries

Data that crosses a module boundary (a public type, a message, a snapshot, a parsed asset) is `readonly`, so the
compiler enforces "don't mutate what you received". Update with spreads.

### The performance exception

**Performance outranks readability.** When immutability would cost measurable performance, mutate in place and say
so. In this project that means:

- per-frame work in the render loop (reuse vectors, matrices and arrays);
- views over WebAssembly memory and large typed arrays (snapshot buffers, vertex data);
- per-tick simulation math.

Leave a comment stating the invariant the mutation imposes:

```ts
/**
 * Reads the frame snapshot. The returned view aliases WASM memory and is
 * overwritten next tick, so consumers must read it synchronously.
 */
```

An undocumented mutation off a hot path is a defect. Use the exception only where it would show up in a profile.

## Inference first

### Don't annotate what inference supplies

No return type on a factory or function, no type on a local whose initializer says it all. Callers still get full
type safety; the shape is computed from the implementation and can't drift from it.

```ts
// Wrong: adds nothing and can drift.
const flush = (): void => {
  /* ... */
};

// Right.
const flush = () => {
  /* ... */
};
```

Error unions especially are inferred. An explicit `Promise<Foo | SomeError>` hides a new failure branch when the
implementation grows.

### Deferred assignments: derive the annotation

A binding declared first and assigned later (in a `try`, loop or branch) has nothing to infer from. Annotate it,
and derive the type from its source rather than restating it:

```ts
let renderer: Awaited<ReturnType<typeof createWebGPURenderer>> | undefined;

try {
  renderer = await createWebGPURenderer(canvas);
} catch {
  ui.set({ status: 'unsupported' });

  return unavailableHandle;
}
```

Prefer `ReturnType`, `Awaited`, `Parameters`, `typeof` and indexed access over a hand-written shape.

## Naming types

### Don't name a type only to annotate a factory's own methods

Declaring a master type and then annotating each method against it (`const onLeave: Pointer['onLeave'] = …`)
declares every signature twice, so the two can drift. Write the methods plainly, assemble the object, return it, and
let inference produce the type.

### Name a type when it is a shared contract

When more than one module implements or consumes the same shape, define it once and check each implementation with
`satisfies`:

```ts
/** A runtime handle that releases every resource it owns. */
export type Disposable = {
  readonly dispose: () => void;
};

export const createPointer = (canvas: HTMLCanvasElement) => {
  /* ... */
  const source = { dispose, pointer };

  return source satisfies Disposable;
};
```

Compose contracts with intersections (`type CameraController = Behaviour & Disposable`).

**Decision rule:** will another module reference this shape by name? If not, infer it. If so, name it once and
`satisfies` it at each implementation.

### `satisfies` over annotations and `as`

`satisfies` checks the contract and keeps the full inferred type. An annotation (`const x: T = …`) widens the value
and hides its extra members. Use `as` only for narrowing you can prove and the compiler can't, with a comment. Never
use `as` on untrusted data.

## Asynchronous code

- **Return values and existing promises directly.** Don't wrap a synchronous result in `Promise.resolve`, and
  don't add `async` to a function that only forwards a promise.
- **Use `async`/`await` with `try`/`catch`/`finally`** when a function sequences or handles asynchronous work, not
  `.then()`/`.catch()` chains.
- **Keep the `Promise` global narrow:** `Promise.all`, `allSettled`, `any` and `race` to coordinate work, and a small
  `new Promise` adapter for a callback or event API. Any other use needs a documented reason.

```ts
/** Waits for the data channel to open. */
const waitForOpen = (channel: RTCDataChannel) =>
  new Promise<void>((resolve, reject) => {
    channel.addEventListener('open', () => resolve(), { once: true });
    channel.addEventListener('error', reject, { once: true });
  });
```

## Errors as values

### One success shape, domain error instances

Success is `{ ok: true as const, ...data }`. Failure is an instance of a custom `Error` subclass. Never return
`{ ok: false }`, put `ok` on an error, or use a plain `Error` for an expected failure.

```ts
/** Indicates that a DTS file uses a version this loader doesn't read. */
class UnsupportedShapeVersionError extends Error {
  readonly name = 'UnsupportedShapeVersionError';
  readonly code = 'unsupported-version' as const;

  /** Creates the failure for one version number. */
  constructor(readonly version: number) {
    super(`DTS version ${version} is not supported`);
  }
}

/** Parses a DTS header as an inferred success-or-failure union. */
const readShapeHeader = (view: DataView) => {
  const version = view.getUint16(0, true);

  if (!SUPPORTED_DTS_VERSIONS.has(version)) {
    return new UnsupportedShapeVersionError(version);
  }

  return { ok: true as const, version };
};
```

- Each error extends `Error` and sets a literal `name`. Add a literal `code` when callers need a stable reason, and
  a literal `statusCode` when an HTTP layer will map it.
- Define each error in the file of the operation that creates it, not in a separate exceptions module.
- Let TypeScript infer the union.

### Narrow and propagate

Narrow by the presence of `ok`, and return failures unchanged:

```ts
const header = readShapeHeader(view);

if (!('ok' in header)) {
  return header;
}
```

Lower layers return expected failures; they don't throw them, swallow them, or turn them into `null`, `undefined` or
a string. Only the outermost adapter (a UI boundary, an HTTP handler, a CLI's `main`) throws, displays or maps them.
Catch infrastructure exceptions as `unknown`, narrow them, and turn them into a domain error.

## Untrusted data

- **No `any`, ever.** Untrusted input is `unknown` and narrowed at the boundary, usually with Zod, or with
  `instanceof Error` in a `catch (error: unknown)`.
- **Binary data is untrusted.** Asset files, dumps and network packets are parsed through bounds-checked readers
  that return errors as values. Never cast a buffer region to a shape.
- **No `as` on network, file or database data.** Parse it.

## Security, concurrency and teardown

- **Fail closed at trust boundaries.** Missing configuration, failed authentication and failed security writes
  never authorize an operation. An explicit development mode is the only protection bypass. Keep database
  transitions conditional and atomic; an earlier read is not a lock.
- **Bind ranked metadata.** Signatures prove input authorship, not the room's setup. Use directory-launched bot
  count, ordered seat ids, account, level and team when checking outcomes; reject scenario overrides in ranked
  setup. See [match validator](../specs/networking/match-validator.md).
- **Separate retryable I/O from invalid data.** A rejected fetch or failed body read must reach the retry path,
  not become a negative validation verdict. Parse successfully read bytes separately.
- **Bound work and storage reads.** Cap messages and streamed bodies before decoding; limit concurrent admissions,
  queue messages and bytes, and deadlines. Read the Durable Object keys or prefixes needed by the operation,
  not every collection on every request. Cancel stalled work when its owner closes or is kicked.
- **Guard cleanup steps independently.** Clear ownership once, then attempt every release in order, even if
  another disposer throws. Preserve both the primary and cleanup errors; a scene disposer must never prevent
  scope or store disposal. Test throwing disposers and superseded transitions.

## Project rules for this port

- **Simulation code is deterministic.** It takes time, tick count and random seeds as arguments. No `Date.now()`,
  `performance.now()`, `Math.random()` or timers; `@botzin/eslint-config/simulation` enforces this.
- **Renderer code imports from `three/webgpu`** and writes shaders in TSL (INV-PLATFORM-001).
- **Tests that read original data (`work/`) skip visibly (T-255).** Use `test.skipIf(!existsSync(path))` or
  `describe.skipIf(...)`, never `if (!existsSync(path)) return;` inside a test (it reports a pass with nothing checked).
  Bun runs a skipped `describe` body too, so read the files only when the data is there.
- **Packages are runtime-neutral or clearly one side.** Never mix browser-only and Node-only code in one module.

## General rules

- **Bun tests, beside their source.** Tests import from `bun:test`. A test for one module sits next to it with the
  same name (`dts-reader.test.ts` beside `dts-reader.ts`). A dedicated test folder is only for tests that span many
  modules. Never weaken, skip or delete a test to get green.
- **`type`, not `interface`,** unless declaration merging or extending a third-party interface requires it.
- **No `enum`.** Use an `as const` object or a literal union.
- **Inline, sorted type imports:** `import { type Disposable } from './lifecycle'`.
- **No barrel files.** Import granular modules so consumers stay tree-shakeable.
- **Reducers are pure:** `(state, action) => nextState`, deterministic, exhaustive over the action union, no I/O.

## Code hygiene

- **Comments say why, not what.** Explain the constraint behind a surprising line: the binary quirk it mirrors, the
  bug it prevents, the address it came from. A comment that restates the code is noise.
- **Every TODO names an owner, a task or a condition:** `// TODO(T-004): read DTS v26 once a sample exists`.
- **Better Comments markers:** `// !` warning, `// ?` open question, `// *` important note.
- **Named constants for thresholds and magic numbers:** tick lengths, buffer sizes, retry counts, format versions,
  offsets. The name records the rule and gives it one place to change.
- **Environment variables:** each app commits a `.env.example` listing every variable it reads, with what it is and
  where to get it. Real values go in `.env.local`. A new variable is also added to the task's `env` list in
  `turbo.json`.
- **Lint suppressions are a last resort:** fix the code first. When a suppression is right, use
  `eslint-disable-next-line <rule> -- <reason>`. Never disable a rule for a whole file outside generated code, and
  never turn a rule `off` in config to get green.

## Review checklist

- [ ] Fail closed; atomic state changes have stale/concurrent and error-path checks.
- [ ] Ranked outcomes use trusted launched metadata; transport failures are retryable, invalid data is not.
- [ ] Untrusted streams, queues and operations have bounded resource use; DO reads are scoped.
- [ ] Teardown attempts all owned releases and reports errors without losing the primary failure.
- [ ] New composable units are `create*` factories; classes only for `Error` subclasses and third-party bases.
- [ ] No annotation that inference would supply; deferred assignments use a derived type.
- [ ] A named type exists only for a cross-module contract; implementations use `satisfies`.
- [ ] Arguments aren't mutated; any in-place mutation is on a real hot path and has a comment stating its invariant.
- [ ] `satisfies` over `as`; `as` only for provable narrowing, with a comment, never on untrusted data.
- [ ] No `any`, no `enum`, no `interface` for a plain shape; untrusted input is `unknown` and narrowed.
- [ ] Every function has a one-line intent JSDoc.
- [ ] Three or more cases on an external value use a `satisfies Record<…>` map, narrowed before indexing.
- [ ] No manufactured promises; `async`/`await` over chains; `Promise` global only for combinators and adapters.
- [ ] Results are `{ ok: true as const, … }` or a domain `Error`; failures propagate unchanged.
- [ ] Simulation code has no wall-clock time, timers or unseeded randomness.
- [ ] Tests run on Bun, sit beside their source, and none were weakened.
- [ ] TODOs have an owner; thresholds are named; suppressions have a reason.

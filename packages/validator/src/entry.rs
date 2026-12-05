//! The `.wasm` validator entry: C-ABI exports over [`crate::validate::validate`] with the sim linked in
//! ([`NativeEngine::embedded`], its build id the hash of the shipped sim `.wasm` it was built with).
//!
//! The host (a Workers isolate, `wasmtime`, Bun) allocates buffers with [`botzin_validator_alloc`], fills them with
//! the manifest, the three derived documents and the replay, calls [`botzin_validator_validate`], and reads the
//! outcome: the return value (0 valid, else [`crate::verdict::Reason::code`], or 12 for a manifest that does not
//! parse), [`botzin_validator_tick`], and the one-line report at [`botzin_validator_report_ptr`]. A session lives
//! only inside one call; nothing is kept between calls except the last report.
//!
//! The stepped calls (T-528, T-530) spread one validation over many calls of bounded CPU:
//! [`botzin_validator_open`] (fresh, or from a persisted state), [`botzin_validator_step`] with a budget of work units,
//! and [`botzin_validator_export`] to persist the whole state between steps, so an instance that lost its memory
//! resumes where the last step ended.
//!
//! The `_recovered` calls (T-555, `docs/research/replay-format.md#ranked-recovery-t-555`) take one more buffer, the directory's absence
//! evidence for the match ([`crate::evidence`]), so a ranked match a seat was absent from and came back to validates.

use core::cell::RefCell;

use crate::docs::{Documents, HeldDocuments, Manifest};
use crate::engine::{BUILD_ID, NativeEngine};
use crate::evidence::Evidence;
use crate::validate::{Validation, validate, validate_ranked, validate_ranked_with_evidence};
use crate::verdict::{Reason, Verdict};

/// The code returned when the manifest does not parse.
const MANIFEST: u32 = 12;
/// The code [`botzin_validator_step`] returns when no stepped validation is running.
pub const NOT_STARTED: u32 = 21;
/// The code the stepped calls return while ticks remain.
pub const RUNNING: u32 = u32::MAX;
/// The code [`botzin_validator_open`] returns when the persisted state cannot be resumed (the report line says why):
/// the host starts the replay again without a state.
pub const NOT_RESUMED: u32 = 22;
/// The code [`botzin_validator_export`] returns when there is no state to write.
pub const NO_STATE: u32 = 23;

thread_local! {
    /// The last call's report line.
    static REPORT: RefCell<String> = const { RefCell::new(String::new()) };
    /// The last call's tick.
    static TICK: RefCell<u32> = const { RefCell::new(0) };
    /// The last valid verdict's outcome as JSON; empty after an invalid one.
    static OUTCOME: RefCell<String> = const { RefCell::new(String::new()) };
    /// The stepped validation in progress and its engine.
    static STEPPED: RefCell<Option<(NativeEngine, Validation)>> = const { RefCell::new(None) };
    /// Units the last step spent.
    static SPENT: RefCell<u32> = const { RefCell::new(0) };
    /// The last state [`botzin_validator_export`] wrote.
    static STATE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Keeps a verdict's tick, report line and outcome for the host to read; returns its code.
fn keep(verdict: &Verdict) -> u32 {
    TICK.with(|cell| *cell.borrow_mut() = verdict.tick());
    REPORT.with(|cell| *cell.borrow_mut() = verdict.to_string());
    OUTCOME.with(|cell| {
        *cell.borrow_mut() = match verdict {
            Verdict::Valid(outcome) => outcome.to_json(),
            Verdict::Invalid { .. } => String::new(),
        };
    });
    verdict.code()
}

/// Rebuilds the slice the host wrote into a buffer from [`botzin_validator_alloc`].
///
/// # Safety
/// `ptr` must point to `len` readable bytes, or `len` must be zero.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the host's pointers"
)]
unsafe fn input<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        return &[];
    }
    // SAFETY: the caller guarantees `ptr` addresses `len` readable bytes and it is non-null here.
    unsafe { core::slice::from_raw_parts(ptr, len) }
}

/// Allocates a buffer of `len` bytes for the host to fill, not initialised: the host writes all of it before it passes
/// the buffer to an export. Release it with [`botzin_validator_dealloc`].
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_alloc(len: usize) -> *mut u8 {
    // Not zeroed: the host writes every byte before passing the buffer on (T-530: zeroing the 4 MB of documents a
    // resume copies in took about 1.5 ms of its 10 ms CPU limit).
    Box::into_raw(Box::<[u8]>::new_uninit_slice(len)).cast::<u8>()
}

/// Releases a buffer from [`botzin_validator_alloc`].
///
/// # Safety
/// `ptr` and `len` must be exactly the pointer and length of one live [`botzin_validator_alloc`] buffer, and the
/// buffer must not be used afterwards.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() {
        return;
    }
    // SAFETY: the caller passes the pointer and length of a boxed slice made by `botzin_validator_alloc`; it is
    // released as the uninitialised bytes it was made as.
    drop(unsafe {
        Box::from_raw(core::ptr::slice_from_raw_parts_mut(
            ptr.cast::<core::mem::MaybeUninit<u8>>(),
            len,
        ))
    });
}

/// Re-simulates a replay. Arguments are pointer and length pairs: the manifest JSON, the content pack, the
/// derived terrain, the derived shape blob and the replay. Returns 0 for a valid replay, else the reason code.
///
/// # Safety
/// Each pointer must address its length of readable bytes (buffers from [`botzin_validator_alloc`] the host
/// filled), or the length must be zero.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_validate(
    manifest_ptr: *const u8,
    manifest_len: usize,
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    replay_ptr: *const u8,
    replay_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe {
        run(
            false,
            [
                (manifest_ptr, manifest_len),
                (content_ptr, content_len),
                (terrain_ptr, terrain_len),
                (shapes_ptr, shapes_len),
                (replay_ptr, replay_len),
            ],
        )
    }
}

/// [`botzin_validator_validate`] for a ranked match (`crate::validate::validate_ranked`): a valid replay that is not
/// signed by every seat, or whose seed is not the seats' commit-reveal, returns 15 (INV-NET-007, INV-NET-009). The
/// report line of a valid replay carries the per-seat values ADR 0062 awards from.
///
/// # Safety
/// As [`botzin_validator_validate`].
// INV-NET-007, INV-NET-009, ADR 0062
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_validate_ranked(
    manifest_ptr: *const u8,
    manifest_len: usize,
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    replay_ptr: *const u8,
    replay_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    unsafe {
        run(
            true,
            [
                (manifest_ptr, manifest_len),
                (content_ptr, content_len),
                (terrain_ptr, terrain_len),
                (shapes_ptr, shapes_len),
                (replay_ptr, replay_len),
            ],
        )
    }
}

/// [`botzin_validator_validate_ranked`] with the directory's absence evidence (JSON, `crate::evidence`) as a sixth
/// pointer and length pair; an empty buffer means none. Returns 0, the reason code (30 when the evidence does not parse
/// or names another match), or 12 for a manifest that does not parse.
///
/// # Safety
/// As [`botzin_validator_validate`], with `evidence_ptr` addressing `evidence_len` readable bytes too.
// INV-NET-007, ADR 0062
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_validate_recovered(
    manifest_ptr: *const u8,
    manifest_len: usize,
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    replay_ptr: *const u8,
    replay_len: usize,
    evidence_ptr: *const u8,
    evidence_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let [manifest, content, terrain, shapes, replay, evidence] = [
        (manifest_ptr, manifest_len),
        (content_ptr, content_len),
        (terrain_ptr, terrain_len),
        (shapes_ptr, shapes_len),
        (replay_ptr, replay_len),
        (evidence_ptr, evidence_len),
    ]
    .map(|(ptr, len)| unsafe { input(ptr, len) });
    let manifest = match Manifest::parse(manifest) {
        Ok(manifest) => manifest,
        Err(error) => return manifest_error(&error),
    };
    let evidence = match parse_evidence(evidence) {
        Ok(evidence) => evidence,
        Err(verdict) => return keep(&verdict),
    };
    let docs = Documents {
        content,
        terrain,
        shapes,
    };
    let mut engine = NativeEngine::embedded();

    keep(&validate_ranked_with_evidence(
        &mut engine,
        &manifest,
        &docs,
        replay,
        &[],
        None,
        evidence.as_ref(),
    ))
}

/// The evidence of a buffer: `None` when empty, else the parsed document, or the invalid verdict.
fn parse_evidence(bytes: &[u8]) -> Result<Option<Evidence>, Verdict> {
    if bytes.is_empty() {
        return Ok(None);
    }
    Evidence::parse(bytes)
        .map(Some)
        .map_err(|_| Verdict::Invalid {
            tick: 0,
            reason: Reason::EvidenceMismatch,
        })
}

/// Validates the manifest, documents and replay the host passed (in that order), keeps the tick and the report
/// line, and returns the code.
///
/// # Safety
/// Each pointer must address its length of readable bytes, or the length must be zero.
#[expect(
    unsafe_code,
    reason = "unsafe helper at the FFI boundary: it rebuilds references from the host's pointers"
)]
unsafe fn run(ranked: bool, buffers: [(*const u8, usize); 5]) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let [manifest, content, terrain, shapes, replay] =
        buffers.map(|(ptr, len)| unsafe { input(ptr, len) });

    match Manifest::parse(manifest) {
        Ok(manifest) => {
            let docs = Documents {
                content,
                terrain,
                shapes,
            };
            let mut engine = NativeEngine::embedded();
            let verdict = if ranked {
                validate_ranked(&mut engine, &manifest, &docs, replay, &[], None)
            } else {
                validate(&mut engine, &manifest, &docs, replay)
            };

            keep(&verdict)
        }
        Err(error) => manifest_error(&error),
    }
}

/// Keeps the report of a manifest that does not parse; returns [`MANIFEST`].
fn manifest_error(error: &str) -> u32 {
    TICK.with(|cell| *cell.borrow_mut() = 0);
    REPORT.with(|cell| *cell.borrow_mut() = format!("INVALID tick=0 manifest: {error}"));
    OUTCOME.with(|cell| cell.borrow_mut().clear());
    MANIFEST
}

/// Starts a stepped validation (T-528) of the replay over the manifest and documents (the arguments of
/// [`botzin_validator_validate`], after `ranked`: non-zero for [`botzin_validator_validate_ranked`]'s rules). Makes
/// every check that needs no simulation and creates the match; the documents may be released afterwards. Returns
/// [`RUNNING`], or the verdict's code when a check already failed (then nothing is kept running). A validation
/// already running is dropped.
///
/// # Safety
/// As [`botzin_validator_validate`].
// ADR 0020, ADR 0062
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_begin(
    ranked: u32,
    manifest_ptr: *const u8,
    manifest_len: usize,
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    replay_ptr: *const u8,
    replay_len: usize,
) -> u32 {
    STEPPED.with(|cell| *cell.borrow_mut() = None);
    // SAFETY: forwarded from this function's contract.
    let [manifest, content, terrain, shapes, replay] = [
        (manifest_ptr, manifest_len),
        (content_ptr, content_len),
        (terrain_ptr, terrain_len),
        (shapes_ptr, shapes_len),
        (replay_ptr, replay_len),
    ]
    .map(|(ptr, len)| unsafe { input(ptr, len) });
    let manifest = match Manifest::parse(manifest) {
        Ok(manifest) => manifest,
        Err(error) => return manifest_error(&error),
    };
    let docs = Documents {
        content,
        terrain,
        shapes,
    };
    let mut engine = NativeEngine::embedded();

    match Validation::begin(
        &mut engine,
        &manifest,
        &docs,
        replay,
        &[],
        None,
        ranked != 0,
    ) {
        Ok(validation) => {
            TICK.with(|cell| *cell.borrow_mut() = 0);
            STEPPED.with(|cell| *cell.borrow_mut() = Some((engine, validation)));
            RUNNING
        }
        Err(verdict) => keep(&verdict),
    }
}

/// Does at most `budget` more units of work of the stepped validation (one unit is one re-simulated tick; the checks
/// before the re-simulation and the creation of the match are counted in the same unit, `crate::validate`):
/// [`RUNNING`] while work remains, else the verdict's code (the validation then ends; read the tick, report and
/// outcome), or [`NOT_STARTED`] when none runs. [`botzin_validator_spent`] then gives the units spent.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_step(budget: u32) -> u32 {
    let verdict = STEPPED.with(|cell| {
        let mut slot = cell.borrow_mut();
        let (engine, validation) = slot.as_mut()?;
        let verdict = validation.step(engine, budget);

        SPENT.with(|cell| *cell.borrow_mut() = validation.spent());
        if verdict.is_some() {
            *slot = None;
        } else {
            let tick = validation.tick();

            TICK.with(|cell| *cell.borrow_mut() = tick);
        }
        Some(verdict)
    });

    match verdict {
        None => NOT_STARTED,
        Some(None) => RUNNING,
        Some(Some(verdict)) => keep(&verdict),
    }
}

/// Units the last [`botzin_validator_step`] spent: at most its budget, except that a step always does its first
/// piece of work.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_spent() -> u32 {
    SPENT.with(|cell| *cell.borrow())
}

/// 1 when the running validation has created its match (its next step re-simulates; a resume then recreated it),
/// else 0.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_simulating() -> u32 {
    STEPPED.with(|cell| {
        cell.borrow()
            .as_ref()
            .map_or(0, |(_, validation)| u32::from(validation.simulating()))
    })
}

/// Opens a stepped validation (T-530) over the manifest, documents and replay (the arguments of
/// [`botzin_validator_begin`]), from the start when `state_len` is 0, else from a state [`botzin_validator_export`]
/// wrote for the same replay and documents. A fresh open decodes the replay and makes the cheap header checks only;
/// the document hashes, the signatures and the creation of the match run in [`botzin_validator_step`]s. A resume
/// recreates the match when it was created and installs the persisted sim state. The validator keeps copies of the
/// documents it still needs (a resume in the re-simulation needs none): the host may release its buffers. Returns [`RUNNING`]; on a fresh open, the verdict's
/// code when a header check fails; [`NOT_RESUMED`] when the state cannot be resumed (start again without it). A
/// validation already running is dropped.
///
/// # Safety
/// As [`botzin_validator_validate`], with `state_ptr` addressing `state_len` readable bytes too.
// ADR 0020, ADR 0062
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_open(
    ranked: u32,
    manifest_ptr: *const u8,
    manifest_len: usize,
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    replay_ptr: *const u8,
    replay_len: usize,
    state_ptr: *const u8,
    state_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let buffers = [
        (manifest_ptr, manifest_len),
        (content_ptr, content_len),
        (terrain_ptr, terrain_len),
        (shapes_ptr, shapes_len),
        (replay_ptr, replay_len),
        (state_ptr, state_len),
    ]
    .map(|(ptr, len)| unsafe { input(ptr, len) });

    open(ranked != 0, buffers, None)
}

/// [`botzin_validator_open`] with the directory's absence evidence (JSON, `crate::evidence`) as a last pointer and
/// length pair (T-555); an empty buffer means none. Pass the same evidence bytes on every resume: the persisted state
/// binds them, and other evidence returns [`NOT_RESUMED`]. A fresh open returns 30 when the evidence does not parse.
///
/// # Safety
/// As [`botzin_validator_open`], with `evidence_ptr` addressing `evidence_len` readable bytes too.
// INV-NET-007, ADR 0062
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn botzin_validator_open_recovered(
    ranked: u32,
    manifest_ptr: *const u8,
    manifest_len: usize,
    content_ptr: *const u8,
    content_len: usize,
    terrain_ptr: *const u8,
    terrain_len: usize,
    shapes_ptr: *const u8,
    shapes_len: usize,
    replay_ptr: *const u8,
    replay_len: usize,
    state_ptr: *const u8,
    state_len: usize,
    evidence_ptr: *const u8,
    evidence_len: usize,
) -> u32 {
    // SAFETY: forwarded from this function's contract.
    let [manifest, content, terrain, shapes, replay, state, evidence] = [
        (manifest_ptr, manifest_len),
        (content_ptr, content_len),
        (terrain_ptr, terrain_len),
        (shapes_ptr, shapes_len),
        (replay_ptr, replay_len),
        (state_ptr, state_len),
        (evidence_ptr, evidence_len),
    ]
    .map(|(ptr, len)| unsafe { input(ptr, len) });

    STEPPED.with(|cell| *cell.borrow_mut() = None);
    SPENT.with(|cell| *cell.borrow_mut() = 0);
    match parse_evidence(evidence) {
        Ok(evidence) => open(
            ranked != 0,
            [manifest, content, terrain, shapes, replay, state],
            evidence,
        ),
        Err(verdict) => keep(&verdict),
    }
}

/// Opens a stepped validation over the buffers `[manifest, content, terrain, shapes, replay, state]` with `evidence`
/// ([`botzin_validator_open`]).
fn open(ranked: bool, buffers: [&[u8]; 6], evidence: Option<Evidence>) -> u32 {
    STEPPED.with(|cell| *cell.borrow_mut() = None);
    SPENT.with(|cell| *cell.borrow_mut() = 0);
    let [manifest, content, terrain, shapes, replay, state] = buffers;
    let manifest = match Manifest::parse(manifest) {
        Ok(manifest) => manifest,
        Err(error) => return manifest_error(&error),
    };
    let docs = Documents {
        content,
        terrain,
        shapes,
    };
    let mut engine = NativeEngine::embedded();
    let opened = if state.is_empty() {
        Validation::open_with_evidence(
            &engine,
            manifest,
            HeldDocuments::copy(&docs),
            replay,
            &[],
            None,
            ranked,
            evidence,
        )
        .map_err(|verdict| keep(&verdict))
    } else {
        Validation::resume_with_evidence(&mut engine, manifest, &docs, replay, state, evidence)
            .map_err(|error| {
                TICK.with(|cell| *cell.borrow_mut() = 0);
                REPORT.with(|cell| *cell.borrow_mut() = format!("NOT RESUMED {error}"));
                OUTCOME.with(|cell| cell.borrow_mut().clear());
                NOT_RESUMED
            })
    };

    match opened {
        Ok(validation) => {
            let tick = validation.tick();

            TICK.with(|cell| *cell.borrow_mut() = tick);
            STEPPED.with(|cell| *cell.borrow_mut() = Some((engine, validation)));
            RUNNING
        }
        Err(code) => code,
    }
}

/// Writes the running validation's whole resumable state (`crate::validate::Validation::export`) for the host to
/// persist; read it at [`botzin_validator_state_ptr`]. Returns 0, or [`NO_STATE`] when no validation runs or the
/// engine cannot write its state.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_export() -> u32 {
    STEPPED.with(|cell| {
        let mut slot = cell.borrow_mut();
        let Some((engine, validation)) = slot.as_mut() else {
            return NO_STATE;
        };

        STATE.with(
            |state| match validation.export(engine, &mut state.borrow_mut()) {
                Ok(()) => 0,
                Err(_) => NO_STATE,
            },
        )
    })
}

/// The address of the state the last [`botzin_validator_export`] wrote; valid until the next export.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_state_ptr() -> *const u8 {
    STATE.with(|cell| cell.borrow().as_ptr())
}

/// The length of the state the last [`botzin_validator_export`] wrote.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_state_len() -> usize {
    STATE.with(|cell| cell.borrow().len())
}

/// The address of the last valid verdict's outcome JSON (UTF-8; empty after an invalid verdict); valid until the
/// next call.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_outcome_ptr() -> *const u8 {
    OUTCOME.with(|cell| cell.borrow().as_ptr())
}

/// The length of the last valid verdict's outcome JSON.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_outcome_len() -> usize {
    OUTCOME.with(|cell| cell.borrow().len())
}

/// The tick of the last verdict: where an invalid replay first fails, the tick count of a valid one; while a stepped
/// validation runs, the last tick it simulated.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_tick() -> u32 {
    TICK.with(|cell| *cell.borrow())
}

/// The address of the last verdict's one-line report (UTF-8); valid until the next call.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_report_ptr() -> *const u8 {
    REPORT.with(|cell| cell.borrow().as_ptr())
}

/// The length of the last verdict's report.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_report_len() -> usize {
    REPORT.with(|cell| cell.borrow().len())
}

/// The address of the sim build id (the `SHA-256` of the shipped sim `.wasm`) this validator embeds.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_build_ptr() -> *const u8 {
    BUILD_ID.as_ptr()
}

/// The length of the embedded sim build id.
#[expect(
    unsafe_code,
    reason = "`no_mangle` keeps the export name stable for the host (FFI boundary)"
)]
#[unsafe(no_mangle)]
pub extern "C" fn botzin_validator_build_len() -> usize {
    BUILD_ID.len()
}

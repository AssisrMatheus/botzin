//! Golden-trace capture from the original game running under Proton, and the verifier for its output.
//!
//! The capture drives GDB against the `WineDbg` GDB proxy ([`gdb`]), turns breakpoint stops into trace records
//! ([`recorder`]) and writes them in the canonical text format ([`trace`]); [`verify`] checks the conditions of
//! the T-042 oracle on a stored run, with [`flight`] (trajectory), [`explosion`] (coverage, push and motion records) and [`scenario`] (the `--scenario` check), and [`events`] with [`event_checks`] (the run-wide `events.txt` of T-005: mounts, ammunition, locked triggers, frame and event order).
//! T-082 adds `moves.txt` ([`moves`] the records, [`moverec`] the recorder, [`mvcapture`] the driver, [`move_checks`] the checks) for the client-move pipeline.
//! [`amend`] rebuilds the records an older capture lacked from its stored GDB transcript ([`gdblog`]), without
//! touching the original files. Addresses and offsets with their decompilation evidence are in [`addr`].

pub mod addr;
pub mod amend;
pub mod capture;
pub mod evcapture;
pub mod event_checks;
pub mod events;
pub mod evrec;
pub mod explosion;
pub mod flight;
pub mod gdb;
pub mod gdblog;
pub mod move_checks;
pub mod moverec;
pub mod moves;
pub mod mvcapture;
pub mod recorder;
pub mod scenario;
pub mod trace;
pub mod verify;

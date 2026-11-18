//! Command-line front end of `mutate`: wires the signal handler to the library's stop flag (T-397). The logic and
//! its tests live in [`mutate::cli`].

use std::io::{self, Write};
use std::process::ExitCode;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use mutate::cli::{execute, parse_args};

/// Program entry point.
fn main() -> ExitCode {
    let stop = Arc::new(AtomicBool::new(false));
    // A signal (Ctrl-C, SIGTERM, SIGHUP) only sets the flag: the loop ends the check child, restores the live
    // mutant and exits, so no signal ever leaves a mutant in a file.
    let flag = Arc::clone(&stop);
    if let Err(error) = ctrlc::set_handler(move || flag.store(true, Ordering::SeqCst)) {
        let _ = writeln!(
            io::stderr(),
            "mutate: cannot install the signal handler: {error}"
        );
        return ExitCode::from(2);
    }
    match parse_args(std::env::args().skip(1)) {
        Ok(request) => ExitCode::from(execute(request, &stop, Box::new(io::stdout()))),
        Err(error) => {
            let _ = writeln!(io::stderr(), "mutate: {error}\n\nmutate --help for usage");
            ExitCode::from(2)
        }
    }
}

//! Replay the recorded log in wasmtime and compare it with the Chrome trace.

#[cfg(not(target_arch = "wasm32"))]
mod native {
    //! Host-only wasmtime oracle.
    use std::{error::Error, fs, io, path::Path};
    use wasmtime::{Engine, ExternType, Func, Linker, Module, Store};

    /// Known Emscripten runtime and WASI imports; none is a JavaScript math function.
    const IMPORTS: &[(&str, &str)] = &[
        ("env", "_abort_js"),
        ("env", "emscripten_resize_heap"),
        ("env", "__syscall_getcwd"),
        ("wasi_snapshot_preview1", "fd_close"),
        ("wasi_snapshot_preview1", "fd_write"),
        ("wasi_snapshot_preview1", "fd_seek"),
        ("wasi_snapshot_preview1", "environ_sizes_get"),
        ("wasi_snapshot_preview1", "environ_get"),
    ];

    /// Execute the exact built module against the log, rejecting any unexpected import.
    fn replay(wasm: &Path, inputs: &[i32]) -> Result<Vec<u32>, Box<dyn Error>> {
        let engine = Engine::default();
        let module = Module::from_file(&engine, wasm)
            .map_err(|error| io::Error::other(format!("{error:?}")))?;
        let mut store = Store::new(&engine, ());
        let mut linker = Linker::new(&engine);
        for import in module.imports() {
            let name = import.name();
            let namespace = import.module();
            if !IMPORTS.contains(&(namespace, name)) {
                return Err(
                    io::Error::other(format!("unexpected import {namespace}.{name}")).into(),
                );
            }
            let ExternType::Func(ty) = import.ty() else {
                return Err(io::Error::other("non-function import").into());
            };
            println_import(namespace, name);
            let import_name = format!("{namespace}.{name}");
            let stub = Func::new(&mut store, ty, move |_caller, _args, _results| {
                Err(wasmtime::Error::msg(format!(
                    "unexpected host call: {import_name}"
                )))
            });
            let _ = linker.define(&store, namespace, name, stub)?;
        }
        let instance = linker.instantiate(&mut store, &module)?;
        instance
            .get_typed_func::<(), ()>(&mut store, "emscripten_stack_init")?
            .call(&mut store, ())?;
        instance
            .get_typed_func::<(), ()>(&mut store, "__wasm_call_ctors")?
            .call(&mut store, ())?;
        let create = instance.get_typed_func::<(), i32>(&mut store, "botzin_determinism_new")?;
        let step =
            instance.get_typed_func::<(i32, i32), u32>(&mut store, "botzin_determinism_step")?;
        let free = instance.get_typed_func::<i32, ()>(&mut store, "botzin_determinism_free")?;
        let state = create.call(&mut store, ())?;
        let hashes = inputs
            .iter()
            .map(|&input| step.call(&mut store, (state, input)))
            .collect::<Result<Vec<_>, _>>()?;
        free.call(&mut store, state)?;
        Ok(hashes)
    }

    /// Print the import inventory as part of the oracle evidence.
    #[expect(
        clippy::print_stdout,
        reason = "the oracle prints the inspected imports"
    )]
    fn println_import(namespace: &str, name: &str) {
        println!("import: {namespace}.{name}");
    }

    /// Compare both complete traces and report the earliest difference.
    #[expect(clippy::print_stdout, reason = "the oracle prints its result")]
    pub(super) fn run() -> Result<(), Box<dyn Error>> {
        let args = std::env::args_os().skip(1).collect::<Vec<_>>();
        let [wasm, log, chrome] = args.as_slice() else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "expected wasm, input log and Chrome trace",
            )
            .into());
        };
        let inputs = fs::read_to_string(log)?
            .lines()
            .map(str::parse)
            .collect::<Result<Vec<i32>, _>>()?;
        let observed = fs::read_to_string(chrome)?
            .lines()
            .map(str::parse)
            .collect::<Result<Vec<u32>, _>>()?;
        if inputs.len() != 10_000 || observed.len() != inputs.len() {
            return Err(io::Error::other("expected 10000 inputs and Chrome hashes").into());
        }
        let expected = replay(Path::new(wasm), &inputs)?;
        for (tick, (left, right)) in observed.iter().zip(expected.iter()).enumerate() {
            if left != right {
                println!(
                    "FAIL T-029: first divergent tick {} chrome={left} wasmtime={right}",
                    tick + 1
                );
                return Err(io::Error::other("state hashes differ").into());
            }
        }
        println!("PASS T-029: 10000 ticks equal in Chrome and wasmtime");
        Ok(())
    }
}

/// Run the oracle only on the host.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    native::run()
}

/// The host oracle does not run inside WebAssembly.
#[cfg(target_arch = "wasm32")]
fn main() {}

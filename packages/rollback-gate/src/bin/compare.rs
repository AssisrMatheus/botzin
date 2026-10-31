//! Native timing, whole-log sync test and Chrome/wasmtime comparison.
#[cfg(not(target_arch = "wasm32"))]
mod native {
    //! Host comparison driver.
    use botzin_rollback_gate::Gate;
    use botzin_sim::{flight::BallisticFlight, rollback::sync_test};
    use std::{error::Error, fs, time::Instant};
    use wasmtime::{Engine, Instance, Module, Store};

    /// Pick a percentile from sorted durations.
    fn percentile(values: &mut [f64], numerator: usize) -> Result<f64, Box<dyn Error>> {
        values.sort_by(f64::total_cmp);
        values
            .get(values.len() * numerator / 100)
            .copied()
            .ok_or_else(|| "no timing samples".into())
    }
    /// Run the native reference and compare every WebAssembly hash.
    #[expect(
        clippy::print_stdout,
        clippy::too_many_lines,
        reason = "the gate reports measurements and runs both runtime comparisons together"
    )]
    pub(super) fn run() -> Result<(), Box<dyn Error>> {
        let args = std::env::args_os().skip(1).collect::<Vec<_>>();
        let wasm = args.first().ok_or("expected wasm")?;
        let trace = args.get(1).ok_or("expected Chrome trace")?;
        let bundle = args.get(2).map(fs::read).transpose()?;
        let chrome: Vec<String> = serde_json::from_str(&fs::read_to_string(trace)?)?;
        if chrome.len() != 10_000 {
            return Err("expected 10000 Chrome hashes".into());
        }
        let mut gate = if let Some(bytes) = &bundle {
            Gate::world1(bytes)?
        } else {
            Gate::new()?
        };
        let report = sync_test(
            &gate.fixture.content,
            &gate.fixture.initial,
            &gate.inputs,
            1,
            &gate.fixture.world,
            &BallisticFlight,
        )?;
        if report.resimulated_ticks != 10_000 {
            return Err("incomplete sync test".into());
        }
        println!(
            "PASS sync native: {} ticks, state fields and events equal",
            report.resimulated_ticks
        );
        let mut saves = Vec::new();
        let mut rolls = Vec::new();
        for index in 0..10_000 {
            gate.advance()?;
            let now = Instant::now();
            gate.save();
            saves.push(now.elapsed().as_secs_f64() * 1000.0);
            if index >= 7 {
                let expected = gate.hash();
                let now = Instant::now();
                gate.rollback()?;
                rolls.push(now.elapsed().as_secs_f64() * 1000.0);
                if gate.hash() != expected {
                    return Err(format!("native rollback mismatch at {}", index + 1).into());
                }
            }
        }
        let save50 = percentile(&mut saves, 50)?;
        let save95 = percentile(&mut saves, 95)?;
        let roll50 = percentile(&mut rolls, 50)?;
        let roll95 = percentile(&mut rolls, 95)?;
        println!(
            "{} native timing: save p50={save50:.6} p95={save95:.6} ms; rollback p50={roll50:.6} p95={roll95:.6} ms; samples={}",
            if save95 <= 1.0 && roll95 <= 16.0 {
                "PASS"
            } else {
                "FAIL"
            },
            rolls.len()
        );
        let engine = Engine::default();
        let module = Module::from_file(&engine, wasm)?;
        if module.imports().next().is_some() {
            return Err("unexpected WebAssembly import".into());
        }
        let mut store = Store::new(&engine, ());
        let instance = Instance::new(&mut store, &module, &[])?;
        let init = instance.get_typed_func::<(), i32>(&mut store, "botzin_gate_init")?;
        let advance = instance.get_typed_func::<(), i32>(&mut store, "botzin_gate_advance")?;
        let hash = instance.get_typed_func::<(), u64>(&mut store, "botzin_gate_hash")?;
        let status = if let Some(bytes) = &bundle {
            let len = i32::try_from(bytes.len())?;
            let alloc = instance.get_typed_func::<i32, i32>(&mut store, "botzin_gate_alloc")?;
            let init_world =
                instance.get_typed_func::<(i32, i32), i32>(&mut store, "botzin_gate_init_world")?;
            let dealloc =
                instance.get_typed_func::<(i32, i32), ()>(&mut store, "botzin_gate_dealloc")?;
            let ptr = alloc.call(&mut store, len)?;
            let memory = instance
                .get_memory(&mut store, "memory")
                .ok_or("missing memory")?;
            memory.write(&mut store, usize::try_from(ptr)?, bytes)?;
            let result = init_world.call(&mut store, (ptr, len))?;
            dealloc.call(&mut store, (ptr, len))?;
            result
        } else {
            init.call(&mut store, ())?
        };
        if status != 0 {
            return Err("wasmtime init failed".into());
        }
        for (index, expected) in chrome.iter().enumerate() {
            if advance.call(&mut store, ())? != 0 {
                return Err("wasmtime advance failed".into());
            }
            let actual = format!("{:016x}", hash.call(&mut store, ())?);
            if &actual != expected {
                return Err(format!(
                    "Chrome versus wasmtime divergence tick {}: {expected} vs {actual}",
                    index + 1
                )
                .into());
            }
        }
        println!("PASS replay: Chrome = wasmtime for all 10000 ticks; same module, zero imports");
        Ok(())
    }
}
/// Run on the host.
#[cfg(not(target_arch = "wasm32"))]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    native::run()
}
/// The host comparison does not run in WebAssembly.
#[cfg(target_arch = "wasm32")]
fn main() {}

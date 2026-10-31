/** Collects reference-clock samples without changing the GPU state. */
export const collectClocks = () => {
  const samples: {
    graphics: number;
    maxMemory: number;
    memory: number;
    pstate: string;
    time: number;
  }[] = [];
  const errors: string[] = [];
  let child: ReturnType<typeof Bun.spawn> | undefined;
  try {
    child = Bun.spawn(
      [
        'nvidia-smi',
        '--query-gpu=timestamp,pstate,clocks.gr,clocks.mem,clocks.max.mem',
        '--format=csv,noheader,nounits',
        '-lms',
        '200'
      ],
      { stderr: 'pipe', stdout: 'pipe' }
    );
  } catch (error: unknown) {
    errors.push(`nvidia-smi unavailable: ${String(error)}`);
  }
  /** Parses each local timestamp strictly and checks its mapping on receipt. */
  const accept = (line: string) => {
    const fields = line.split(',').map((field) => field.trim());
    const match =
      /^(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})$/.exec(
        fields[0] ?? ''
      );
    if (!match) {
      errors.push(`unparseable nvidia-smi timestamp: ${line}`);
      return;
    }
    const parts = match.slice(1).map(Number);
    const [
      year = 0,
      month = 0,
      day = 0,
      hour = 0,
      minute = 0,
      second = 0,
      ms = 0
    ] = parts;
    const date = new Date(year, month - 1, day, hour, minute, second, ms);
    const time = date.getTime();
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day ||
      date.getHours() !== hour ||
      date.getMinutes() !== minute ||
      date.getSeconds() !== second ||
      date.getMilliseconds() !== ms
    ) {
      errors.push(`invalid nvidia-smi timestamp: ${line}`);
      return;
    }
    if (Math.abs(Date.now() - time) > 1000)
      errors.push(
        `nvidia-smi timestamp receipt difference exceeds 1000 ms: ${line}`
      );
    const graphics = Number(fields[2]);
    const memory = Number(fields[3]);
    const maxMemory = Number(fields[4]);
    if (
      fields.length !== 5 ||
      !fields[1] ||
      !fields[2] ||
      !fields[3] ||
      !fields[4] ||
      !Number.isFinite(graphics) ||
      !Number.isFinite(memory) ||
      !Number.isFinite(maxMemory) ||
      maxMemory <= 0
    ) {
      errors.push(`invalid nvidia-smi clock sample: ${line}`);
      return;
    }
    samples.push({ graphics, maxMemory, memory, pstate: fields[1], time });
  };
  /** Drains stdout as lines so receipt time is measured before buffering can conceal delays. */
  const read = async () => {
    const stdout = child?.stdout;
    if (!stdout || typeof stdout === 'number') return;
    const reader = stdout.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    let chunk = await reader.read();
    while (!chunk.done) {
      pending += chunk.value;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) accept(line.trim());
      chunk = await reader.read();
    }
    if (pending.trim()) accept(pending.trim());
  };
  const reading = read();
  /** Stops sampling and evaluates clocks and gaps against page wall-clock edges. */
  const finish = async (start: number, end: number) => {
    if (child) {
      const exited = child.exitCode;
      if (exited !== null)
        errors.push(`nvidia-smi exited early (${String(exited)})`);
      child.kill();
      await reading;
    }
    const windowSamples = samples
      .filter((sample) => sample.time >= start && sample.time <= end)
      .sort((a, b) => a.time - b.time);
    if (windowSamples.length === 0)
      errors.push('no nvidia-smi samples in window');
    if (
      windowSamples.some(
        (sample) => sample.graphics < 1500 || sample.graphics > 1725
      )
    )
      errors.push('graphics clock outside [1500, 1725] MHz');
    if (windowSamples.some((sample) => sample.memory < 0.9 * sample.maxMemory))
      errors.push('memory clock below 90% of maximum');
    const points = [start, ...windowSamples.map((sample) => sample.time), end];
    const maxGap = Math.max(
      ...points.slice(1).map((point, i) => point - (points[i] ?? point))
    );
    if (maxGap > 300)
      errors.push(
        `nvidia-smi window sample gap ${maxGap.toFixed(1)} ms exceeds 300 ms`
      );
    return { errors, maxGap, samples: windowSamples };
  };
  /** Releases the sampler even when browser collection fails. */
  const stop = () => {
    if (child?.exitCode === null) child.kill();
  };
  return { finish, stop };
};

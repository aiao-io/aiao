/**
 * 一次性隔离栈：起栈 → 按调用方给的安装集装 SQL → 跑验收 → 删除。不依赖共享测试库，跑完无残留：成功、步骤失败、起栈失败
 * 与收到 SIGINT / SIGTERM 时都会删栈（只删一次）。起栈、安装与验收的具体做法（docker compose、Supabase CLI、psql、Playwright）
 * 都由调用方给出。
 */

/** 一个步骤：安装、验收或核对。 */
export interface StackStep {
  /** 步骤名，出现在失败原因里。 */
  name: string;
  /** 执行；抛出即失败。 */
  run: () => Promise<void>;
  /** 必需步骤（如装迁移）失败时，后面的步骤不再执行；非必需步骤失败时其余步骤照常执行、一次报全。 */
  required?: boolean;
}

/** 接收停止信号的对象（默认 `process`）。 */
export interface StackSignals {
  once(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
  off(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
}

/** {@link runIsolatedStack} 的设置。 */
export interface IsolatedStackOptions {
  /** 起栈（每次一个新的栈标识）；失败时同样会删栈，清掉起到一半的容器。 */
  up: () => Promise<void>;
  /** 删栈（连数据卷）；必须幂等。 */
  down: () => Promise<void>;
  /** 起栈之后依次执行的步骤。 */
  steps: readonly StackStep[];
  /** 接收停止信号的对象，默认 `process`。 */
  signals?: StackSignals;
  /** 收到信号、删栈之后的退出方式，默认 `process.exit`（SIGINT 130、SIGTERM 143）。 */
  exit?: (code: number) => void;
}

/** 一次运行的结果：全部通过，或逐条列出失败的步骤与原因。 */
export interface IsolatedStackResult {
  ok: boolean;
  failures: string[];
}

const signalCodes = { SIGINT: 130, SIGTERM: 143 } as const;
const reason = (name: string, error: unknown) => `${name}: ${error instanceof Error ? error.message : String(error)}`;

async function runSteps(steps: readonly StackStep[], failures: string[]): Promise<void> {
  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      failures.push(reason(step.name, error));
      if (step.required) return;
    }
  }
}

/**
 * 在一个一次性的隔离栈上执行步骤，结束后（无论成败）删栈。
 *
 * @param options - 起栈、删栈与步骤
 * @returns 是否全部通过与失败原因；删栈失败同样算失败
 *
 * @example
 * ```ts
 * const result = await runIsolatedStack({
 *   up: () => run('docker', ['compose', '-p', id, 'up', '-d', '--wait']),
 *   down: () => run('docker', ['compose', '-p', id, 'down', '-v']),
 *   steps: [
 *     { name: 'install', required: true, run: () => applyMigrations(url) },
 *     { name: 'e2e', run: () => run('playwright', ['test']) }
 *   ]
 * });
 * process.exitCode = result.ok ? 0 : 1;
 * ```
 */
export async function runIsolatedStack(options: IsolatedStackOptions): Promise<IsolatedStackResult> {
  const { signals = process, exit = code => process.exit(code) } = options;
  const failures: string[] = [];
  let teardown: Promise<void> | undefined;
  const down = () =>
    (teardown ??= options.down().catch(error => {
      failures.push(reason('down', error));
    }));
  // 第一个信号即接管：不再监听别的信号，删栈后按该信号退出（只退一次）
  const handlers = (['SIGINT', 'SIGTERM'] as const).map(signal => {
    const handler = () => {
      release();
      void down().then(() => exit(signalCodes[signal]));
    };
    signals.once(signal, handler);
    return [signal, handler] as const;
  });
  function release() {
    for (const [signal, handler] of handlers) signals.off(signal, handler);
  }
  try {
    await options.up();
    await runSteps(options.steps, failures);
  } catch (error) {
    failures.push(reason('up', error));
  } finally {
    release();
    await down();
  }
  return { ok: failures.length === 0, failures };
}

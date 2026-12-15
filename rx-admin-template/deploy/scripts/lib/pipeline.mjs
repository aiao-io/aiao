/**
 * 发布流水线的执行器（ADMIN-US-217 AC#2）：按顺序执行步骤，任一步失败即停止，不再执行后面的步骤；已经生效的步骤登记的补偿动作
 * 按相反顺序执行（例如第 3 步已把新函数上线，就把上一份函数产物换回去），线上保持上一个发布。
 *
 * 失败注入：`failStep` 为 N 时，第 N 步在它的注入点（`context.checkpoint()`）抛错。各步骤把注入点放在「这一步的工作已经做完、
 * 结果还没被后面依赖」的位置；切换 current 的那一步（第 8 步）的主注入点放在 rename 之前，另有命名的注入点 `switched`
 * 放在 rename 之后、核对三端之前（`failPoint` 为 `switched` 时在那里抛错）：演练「切换之后的真实失败」，该步登记的补偿
 * 会把 current 换回切换前的发布（见 `releases.mjs` 的 `switchCurrent`）。
 */

/** 发布流水线（`deploy-local.mjs`）各步在主注入点之外声明的命名注入点：步骤号 → 注入点名。 */
export const deployFailPoints = Object.freeze({ 8: Object.freeze(['switched']) });

/**
 * @typedef {object} StepContext
 * @property {(point?: string) => Promise<void>} checkpoint 失败注入点：本步被指定失败时在这里抛错；带名字的注入点只在指定了同名的 `failPoint` 时抛错
 * @property {(name: string, undo: () => Promise<void>) => void} onRollback 登记补偿动作：之后任一步失败时执行
 * @property {(line: string) => void} log
 */
/**
 * @typedef {object} Step
 * @property {number} n 序号（从 1 开始，与运维手册一致）
 * @property {string} name
 * @property {(context: StepContext) => Promise<void>} run
 */
/**
 * @typedef {object} StepResult
 * @property {number} n
 * @property {string} name
 * @property {'ok' | 'failed' | 'skipped'} status
 * @property {number} durationMs
 * @property {string} [error]
 */

/** 注入的失败：与真实失败走同一条停止与补偿路径，消息里标明是注入的。 */
export class InjectedFailure extends Error {
  constructor(step, point = null) {
    super(
      point === null ?
        `注入的失败：第 ${step} 步（ADMIN_DEPLOY_FAIL_STEP=${step}）`
      : `注入的失败：第 ${step} 步的 ${point} 注入点（ADMIN_DEPLOY_FAIL_STEP=${step}，ADMIN_DEPLOY_FAIL_POINT=${point}）`
    );
    this.name = 'InjectedFailure';
  }
}

/**
 * 解析失败注入的设置：没设为 null；设了就必须是 1～`steps` 之间的整数，写错时直接报错（不悄悄当成没设）。
 * @param {string | undefined} value
 * @param {number} steps
 */
export function parseFailStep(value, steps) {
  if (value === undefined || value === '') return null;
  const step = Number(value);
  if (!Number.isInteger(step) || step < 1 || step > steps)
    throw new Error(`ADMIN_DEPLOY_FAIL_STEP 必须是 1～${steps} 的整数`);
  return step;
}

/** 把注入点登记表写成 `8:switched` 这样的清单，用在报错里。 */
const listPoints = points =>
  Object.entries(points)
    .flatMap(([step, names]) => names.map(name => `${step}:${name}`))
    .join('、');

/**
 * 解析命名注入点的设置（`ADMIN_DEPLOY_FAIL_POINT`）：没设为 null（用主注入点）；设了就必须同时指定失败的步骤，且是那一步声明过的
 * 注入点，写错时直接报错（不悄悄当成没设）。
 * @param {string | undefined} value
 * @param {number | null} failStep
 * @param {Readonly<Record<number, readonly string[]>>} points
 */
export function parseFailPoint(value, failStep, points) {
  if (value === undefined || value === '') return null;
  if (failStep === null || !(points[failStep] ?? []).includes(value))
    throw new Error(
      `ADMIN_DEPLOY_FAIL_POINT 要与 ADMIN_DEPLOY_FAIL_STEP 一起设置，且是该步声明的注入点（${listPoints(points)}）`
    );
  return value;
}

/**
 * 解析 failure-drill 的 `--steps`：逗号分隔的演练，每项是步骤号（`7`，在主注入点失败）或「步骤号:注入点」（`8:switched`）。
 * 没写 `--steps`（`value` 为 undefined）时演练 1～`steps` 的每一步，再加上各步声明的注入点；写错时直接报错。
 * @param {string | undefined} value
 * @param {number} steps
 * @param {Readonly<Record<number, readonly string[]>>} points
 * @returns {{ step: number, point: string | null }[]}
 */
export function parseDrills(value, steps, points) {
  if (value === undefined)
    return [
      ...Array.from({ length: steps }, (_, index) => ({ step: index + 1, point: null })),
      ...Object.entries(points).flatMap(([step, names]) => names.map(point => ({ step: Number(step), point })))
    ];
  return value.split(',').map(token => {
    const [stepText, point = null, ...rest] = token.split(':');
    const step = Number(stepText);
    const known = Number.isInteger(step) && step >= 1 && step <= steps;
    if (stepText === '' || rest.length > 0 || !known || (point !== null && !(points[step] ?? []).includes(point)))
      throw new Error(
        `--steps 需要逗号分隔的演练：步骤号（1～${steps}）或「步骤号:注入点」（${listPoints(points)}），例如 --steps 3,7,8:switched`
      );
    return { step, point };
  });
}

/** 错误只留消息的第一行，且截断到 300 个字符：发布记录里不放堆栈与命令输出。 */
const summary = error => (error instanceof Error ? error.message : String(error)).split('\n')[0].slice(0, 300);

/**
 * 依次执行步骤。返回每一步的结果、失败的步骤（成功时为 null）与补偿动作的执行情况；不抛错，由调用方决定退出码。
 * @param {Step[]} steps
 * @param {{ failStep?: number | null, failPoint?: string | null, log?: (line: string) => void, now?: () => number }} [options]
 */
export async function runPipeline(steps, options = {}) {
  const log = options.log ?? (line => console.info(line));
  const now = options.now ?? (() => Date.now());
  /** @type {{ name: string, undo: () => Promise<void> }[]} */
  const rollbacks = [];
  /** @type {StepResult[]} */
  const results = [];
  let failed = null;
  for (const step of steps) {
    if (failed) {
      results.push({ n: step.n, name: step.name, status: 'skipped', durationMs: 0 });
      continue;
    }
    const started = now();
    let checked = false;
    const context = {
      // 主注入点（不带名字）与命名注入点各自独立：`failPoint` 为 null 只在主注入点失败，否则只在同名的注入点失败
      checkpoint: async (point = null) => {
        checked = true;
        if (options.failStep === step.n && (options.failPoint ?? null) === point)
          throw new InjectedFailure(step.n, point);
      },
      onRollback: (name, undo) => rollbacks.push({ name, undo }),
      log: line => log(`  [${step.n}/${steps.length} ${step.name}] ${line}`)
    };
    log(`▶ 第 ${step.n} 步：${step.name}`);
    try {
      await step.run(context);
      if (!checked) throw new Error(`第 ${step.n} 步没有经过失败注入点`);
      // 指定了命名注入点却没经过它（它一旦经过就已经抛了注入的失败）：不能让这一步悄悄成功，演练会真的发布出去
      if (options.failStep === step.n && options.failPoint)
        throw new Error(`第 ${step.n} 步没有经过注入点 ${options.failPoint}`);
      results.push({ n: step.n, name: step.name, status: 'ok', durationMs: now() - started });
    } catch (error) {
      failed = { n: step.n, name: step.name, error: summary(error), injected: error instanceof InjectedFailure };
      results.push({ n: step.n, name: step.name, status: 'failed', durationMs: now() - started, error: failed.error });
      log(`✖ 第 ${step.n} 步失败：${failed.error}`);
    }
  }
  const compensations = [];
  if (failed)
    for (const { name, undo } of rollbacks.reverse()) {
      try {
        await undo();
        compensations.push({ name, status: 'ok' });
        log(`↺ 已补偿：${name}`);
      } catch (error) {
        compensations.push({ name, status: 'failed', error: summary(error) });
        log(`✖ 补偿失败：${name}：${summary(error)}`);
      }
    }
  return { ok: failed === null, failed, steps: results, compensations };
}

/**
 * 用例构建（Nx 目标 `build-e2e`，`project.json` 里 `@angular/build:application` 的 `fileReplacements`）里的夹具开关
 * （ADMIN-US-242 AC#6）：全栈用例在载入之前把这个键写进 localStorage
 * （`packages/collaboration/e2e/shell/space-access-declaration.spec.ts`），应用启动时读一次。正式构建不含本目录。
 */
export const E2E_FIXTURE_KEY = 'admin-e2e.space-access-fixture';

/** 夹具的配置：正确的声明；声明指向不存在的实体；声明里有六项之外的权限名。 */
export type E2EFixtureMode = 'declared' | 'unknown-entity' | 'unknown-permission';

const modes: readonly E2EFixtureMode[] = ['declared', 'unknown-entity', 'unknown-permission'];

/**
 * 读夹具开关。
 *
 * @returns 当前页面载入时的夹具配置；没有写这个键时为 null（用例构建与正式产物的行为相同）
 * @throws Error 键的值不是三种配置之一
 */
export function e2eFixtureMode(): E2EFixtureMode | null {
  const value = localStorage.getItem(E2E_FIXTURE_KEY);
  if (value === null) return null;
  const mode = modes.find(item => item === value);
  if (!mode) throw new Error(`${E2E_FIXTURE_KEY}: unknown fixture mode ${JSON.stringify(value)}`);
  return mode;
}

/** 本次载入时的夹具配置（模块求值时读一次，与 `app.config.json` 一样是启动期常量）。 */
export const E2E_FIXTURE_MODE = e2eFixtureMode();

/**
 * 用例构建里的长期未推送阈值开关（ADMIN-US-234 AC#8）：全栈用例在载入之前把正整数天数写进 localStorage 的这个键，模拟二次开发者把
 * `app.config.json` 的 `staleUnpushedDays` 配置成别的值（`packages/collaboration/e2e/shell/device-only.spec.ts`）。正式构建不含本目录。
 */
export const E2E_STALE_DAYS_KEY = 'admin-e2e.stale-unpushed-days';

/**
 * 读长期未推送阈值开关。
 *
 * @returns 写进去的天数；没有写这个键时为 null（沿用 `app.config.json`）
 * @throws Error 键的值不是正整数
 */
export function e2eStaleDays(): number | null {
  const value = localStorage.getItem(E2E_STALE_DAYS_KEY);
  if (value === null) return null;
  const days = Number(value);
  if (!Number.isInteger(days) || days <= 0)
    throw new Error(`${E2E_STALE_DAYS_KEY}: not a positive integer ${JSON.stringify(value)}`);
  return days;
}

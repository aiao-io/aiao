/**
 * 一次性隔离栈的名字：compose 项目名与数据库容器名，按 `docker/supabase-ci-identity.sh` 在显式给出 `SUPABASE_CI_ID` 时的同一份推导
 * （`rx-supabase-<标识>`、`rx-supabase-db-<标识>`；`tests/isolated-stack.spec.ts` 与身份脚本逐字比对）。编排脚本据此直接
 * `docker exec`，不再经 `bash -c` 去 source 身份脚本（CodeQL js/shell-command-injection-from-environment）。
 */

/**
 * 由一次性栈的标识推出 compose 项目名与数据库容器名。
 * @param {string | undefined} id `SUPABASE_CI_ID`：小写字母或数字开头，只含小写字母、数字、`-` 与 `_`（compose 项目名的写法）
 * @returns {{ project: string, database: string }}
 */
export function isolatedStackNames(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(id))
    throw new Error(`SUPABASE_CI_ID must be lowercase letters, digits, "-" or "_", got ${JSON.stringify(id)}`);
  return { project: `rx-supabase-${id}`, database: `rx-supabase-db-${id}` };
}

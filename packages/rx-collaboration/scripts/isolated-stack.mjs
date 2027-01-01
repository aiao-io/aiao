/**
 * 一次性隔离栈的名字：compose 项目名与容器名，按 `docker/supabase-ci-identity.sh` 在显式给出 `SUPABASE_CI_ID` 时的同一份推导
 * （`rx-supabase-<标识>`、`rx-supabase-<服务>-<标识>`；`tests/isolated-stack.spec.ts` 与身份脚本逐字比对）。编排脚本据此直接
 * `docker exec` 与 `docker logs`，不再经 `bash -c` 去 source 身份脚本（CodeQL js/shell-command-injection-from-environment）。
 */

/**
 * 由一次性栈的标识推出 compose 项目名与数据库、网关（Kong）、PostgREST 的容器名。
 * @param {string | undefined} id `SUPABASE_CI_ID`：小写字母或数字开头，只含小写字母、数字、`-` 与 `_`（compose 项目名的写法）
 * @returns {{ project: string, database: string, gateway: string, rest: string }}
 */
export function isolatedStackNames(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]*$/.test(id))
    throw new Error(`SUPABASE_CI_ID must be lowercase letters, digits, "-" or "_", got ${JSON.stringify(id)}`);
  return {
    project: `rx-supabase-${id}`,
    database: `rx-supabase-db-${id}`,
    gateway: `rx-supabase-kong-${id}`,
    rest: `rx-supabase-rest-${id}`
  };
}

/**
 * 从网关（Kong）的日志里挑出错误级别的行与 5xx 的访问记录，其余的访问记录一轮有上万行，不打印。
 * @param {string} log `docker logs` 的输出
 * @returns {string[]}
 */
export function gatewayFailures(log) {
  return log.split('\n').filter(line => /\[(?:error|crit|alert|emerg)\]|HTTP\/[\d.]+" 5\d\d /.test(line));
}

/**
 * 停函数容器之前把它的日志（至多最后 200 行）写到标准错误：未处理的错误、启动失败与超出资源限额的原因只在那里，浏览器收到的是不带原因的
 * 500、503 或 546。测试服务不知道用例的成败，所以每次都写。取日志失败只写一条，不抛错：后面还要清理。
 * @param {{ container: string, logs(): Promise<string> }} edge `startEdgeFunction` 起的函数容器
 */
export async function printFunctionLog(edge) {
  try {
    const lines = (await edge.logs()).trim().split('\n');
    console.error(`🔎 函数容器 ${edge.container} 的日志（${lines.length} 行，至多打印最后 200 行）`);
    console.error(lines.slice(-200).join('\n'));
  } catch (cause) {
    console.error(`🔴 取不到函数容器的日志：${cause.message}`);
  }
}

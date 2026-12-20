/**
 * 监控演练（`monitor-drill.mjs`）写进 `.state/acceptance/monitor-<时刻>.json` 的报告（`collect-evidence` 原样收进
 * `ac7-monitor.json`）：形状固定，只有判定、本机的元数据与按固定词表归一的摘要。网络上读回的内容（健康检查、命令入口、
 * PostgREST 与错误收集器的响应正文）一律不原样落盘——状态码、健康状态、错误码与 SQLSTATE 先对照词表，词表之外记为 `other`
 * （CodeQL js/http-to-file-access）。演练看的原文只留在内存里用来算判定。
 */
import { secretNames } from './env.mjs';
import { frameworks } from './paths.mjs';

/** 报告里认的 HTTP 状态码。 */
export const httpStatuses = /** @type {const} */ ([200, 400, 401, 403, 404, 409, 500, 502, 503, 504]);
/** 健康检查的整体状态与各项依赖的状态。 */
export const healthStates = /** @type {const} */ (['ok', 'unavailable']);
/** 命令入口的错误码。 */
export const commandErrors = /** @type {const} */ ([
  'internal',
  'unavailable',
  'invalid',
  'forbidden',
  'state',
  'conflict',
  'not_found'
]);
/** 演练触发器抛出的 SQLSTATE（`RAISE EXCEPTION … USING ERRCODE = 'P0001'`）。 */
export const drillSqlStates = /** @type {const} */ (['P0001']);
/** 错误报告的入口。 */
export const reportEntries = /** @type {const} */ (['edge', 'node']);
/** 错误报告的来源。 */
export const reportSources = /** @type {const} */ (['request']);
/** 演练登记的敏感值名字（`monitor-drill.mjs` 的 `sensitive`），另加 `.env.local` 的密钥名。 */
export const drillSensitiveNames = /** @type {const} */ ([
  'accessToken',
  'declinerAccessToken',
  'invitationToken',
  'invitationDigest',
  'decliner',
  'fakeToken',
  'invitee',
  'otp'
]);

/**
 * 把一个取值归到固定词表：与词表里某一项严格相等时交出词表里的那一项，其余（类型不同、词表之外、缺失）一律 `other`。
 * @template {string | number} T
 * @param {unknown} value
 * @param {readonly T[]} vocabulary
 * @returns {T | 'other'}
 */
export function enumerated(value, vocabulary) {
  return vocabulary.find(item => item === value) ?? 'other';
}

/** 本机从容器日志算出的计数：非负安全整数照写，其余记 `null`。 */
const count = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
/** 本机的元数据（时刻、发布 ID）：字符串照写，其余记 `null`。 */
const text = value => (typeof value === 'string' ? value : null);

/** 健康检查的正文：整体状态与数据库、Auth 两项，都按词表归一。 */
function healthState(body) {
  return {
    state: enumerated(body?.status, healthStates),
    database: enumerated(body?.checks?.database?.status, healthStates),
    auth: enumerated(body?.checks?.auth?.status, healthStates)
  };
}
/** 一次健康检查的响应：状态码与正文的状态。 */
const healthResponse = response => ({
  status: enumerated(response?.status, httpStatuses),
  ...healthState(response?.body)
});
/** 经 PostgREST 调平台 RPC 的响应：状态码与 SQLSTATE。 */
const restResponse = response => ({
  status: enumerated(response?.status, httpStatuses),
  code: enumerated(response?.body?.code, drillSqlStates)
});

/**
 * 判定：只有真正的 `true` 记为通过。
 * @param {Record<string, unknown>} checks
 */
const passed = checks => Object.fromEntries(Object.entries(checks).map(([name, value]) => [name, value === true]));

/**
 * 出现过的敏感值：只列演练登记过的名字，按登记顺序。
 * @param {readonly string[]} names
 */
const leakedNames = names => [...drillSensitiveNames, ...secretNames].filter(name => names.includes(name));

/**
 * 一次演练的报告。
 * @param {object} result 演练在内存里的原始结果（`monitor-drill.mjs` 的 `result`）
 * @param {string} result.at 开始时刻
 * @param {string | null} result.release 静态站点当前的发布 ID
 * @param {string} result.functions 函数当前的发布 ID（`none` 表示空函数目录）
 * @param {{ direct: { status: number, body: unknown }, viaSites: Record<string, { status: number, body: unknown }>, leaked: readonly string[] }} result.health
 *   健康检查：函数直连网关与经三端静态站点的改写，以及响应里出现过的密钥名
 * @param {{ database: unknown, auth: unknown, recovered: unknown }} result.outages 停连接池、停 Auth 与恢复后的健康检查正文
 * @param {{ status: number, body: unknown }} result.fault 命令入口未处理错误的响应
 * @param {{ report: unknown }} result.collector 收集器收到的最后一份错误报告
 * @param {{ lines: number }} result.logs 函数日志里错误报告的行数（容器日志，本机）
 * @param {{ invite: { status: number, body: unknown }, decline: { status: number, body: unknown } }} result.memberFaults
 *   经 PostgREST 的邀请与拒绝在故障触发器下的响应
 * @param {{ databaseFaults: number, restLines: number }} result.memberLogs 数据库与 PostgREST 日志的计数（容器日志，本机）
 * @param {Record<string, unknown>} result.checks 判定
 * @param {readonly string[]} result.leaked 出现过的敏感值名字
 */
export function monitorReport(result) {
  const report = result.collector.report;
  return {
    kind: 'monitor',
    at: text(result.at),
    release: text(result.release),
    functions: text(result.functions),
    checks: passed(result.checks),
    leaked: leakedNames(result.leaked),
    health: {
      direct: healthResponse(result.health.direct),
      viaSites: Object.fromEntries(
        frameworks.map(framework => [framework, healthResponse(result.health.viaSites[framework])])
      ),
      leaked: leakedNames(result.health.leaked)
    },
    outages: {
      database: healthState(result.outages.database),
      auth: healthState(result.outages.auth),
      recovered: healthState(result.outages.recovered)
    },
    fault: {
      status: enumerated(result.fault.status, httpStatuses),
      error: enumerated(result.fault.body?.error, commandErrors)
    },
    // 收到几条由判定 collectorReceived 记下：事件数组来自网络，长度也不落盘
    collector: {
      entry: enumerated(report?.entry, reportEntries),
      source: enumerated(report?.source, reportSources),
      code: enumerated(report?.error?.code, drillSqlStates)
    },
    logs: { lines: count(result.logs.lines) },
    memberFaults: {
      invite: restResponse(result.memberFaults.invite),
      decline: restResponse(result.memberFaults.decline)
    },
    memberLogs: {
      databaseFaults: count(result.memberLogs.databaseFaults),
      restLines: count(result.memberLogs.restLines)
    }
  };
}

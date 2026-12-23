import { redact } from './redact.js';

/** 上报时附带的请求信息：方法、路径（查询串在生成报告时去掉）与操作 ID。 */
export interface RequestContext {
  /** HTTP 方法。 */
  method: string;
  /** 请求路径；带查询串时生成报告会去掉。 */
  path: string;
  /** 命令的操作 ID（幂等键），凭它把报告与客户端看到的那次失败对上；请求没有、还没读到或形状不合规时没有这一项。 */
  operationId?: string;
}

/** 一条已脱敏的错误报告：每个文本字段都经过 {@link redact}，可以原样写日志或发给收集器。 */
export interface ErrorReport {
  /** 发生时刻（ISO 串）。 */
  at: string;
  /** 入口（如 `node`、`edge`），由调用方给出。 */
  entry: string;
  /** 发布标识，没有配置时为 null。 */
  release: string | null;
  /** 错误发生的位置（如 `request`、`pool`），由调用方给出。 */
  source: string;
  /** 请求的方法、路径与操作 ID；与请求无关的错误为 null。 */
  request: RequestContext | null;
  /** 错误本身：只有这几项。 */
  error: {
    /** 错误名（只接受标识形状，否则为 `Error`；非 Error 值为 `NonError`）。 */
    name: string;
    /** 脱敏并截断（1000 字符）后的消息。 */
    message: string;
    /** SQLSTATE 或系统错误码（如 `ECONNREFUSED`），不合规时为 null。 */
    code: string | null;
    /** 数据库错误的 DETAIL（常带键值，已脱敏并截断到 1000 字符）。 */
    detail: string | null;
    /** 脱敏并截断（4000 字符）后的堆栈。 */
    stack: string | null;
    /** 被包装的原错误（`Error.cause`），同样脱敏截断；没有或不是 Error 时没有这一项。 */
    cause?: ErrorFacts;
  };
}

/** 一个错误里排障要用的四项，被包装的原错误只带它们。 */
type ErrorFacts = Pick<ErrorReport['error'], 'name' | 'message' | 'code' | 'detail'>;

/** 生成报告时的上下文。 */
export interface ReportContext {
  /** 入口（如 `node`、`edge`）。 */
  entry: string;
  /** 发布标识，没有时为 null。 */
  release: string | null;
  /** 错误发生的位置（如 `request`、`pool`）。 */
  source: string;
  /** 请求的方法、路径与操作 ID（可选）。 */
  request?: RequestContext | null;
  /** 发生时刻，默认当前时间，供测试注入。 */
  now?: Date;
}

/** 文本上限：消息与详情 1000 个字符，堆栈 4000 个字符，超出截断。 */
const limits = { message: 1000, detail: 1000, stack: 4000 } as const;

const clip = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit - 1)}…` : text);
const clean = (value: unknown, limit: number) => (typeof value === 'string' ? clip(redact(value), limit) : null);
/** 错误名（与请求方法）只接受标识形状，其余（可能夹带用户数据）不原样带出。 */
export const safeName = (value: unknown) =>
  typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,60}$/.test(value) ? value : 'Error';
const safeCode = (value: unknown) =>
  typeof value === 'string' && /^(?:[0-9A-Z]{5}|[A-Z][A-Z0-9_]{1,40})$/.test(value) ? value : null;

/** 请求的几项：操作 ID 由客户端生成，只接受标识形状，其余（可能夹带用户数据）不带出。 */
function requestOf({ method, path, operationId }: RequestContext): RequestContext {
  const request = { method: safeName(method), path: redact(path.split('?')[0]) };
  if (operationId === undefined || !/^[A-Za-z0-9_.:-]{1,128}$/.test(operationId)) return request;
  return { ...request, operationId: redact(operationId) };
}

/** 错误里排障要用的四项，消息与详情脱敏截断。 */
function factsOf(error: Error & { code?: unknown; detail?: unknown }): ErrorFacts {
  return {
    name: safeName(error.name),
    message: clip(redact(error.message), limits.message),
    code: safeCode(error.code),
    detail: clean(error.detail, limits.detail)
  };
}

/**
 * 把任意抛出的值转成一条已脱敏的报告：Error 取名称、消息、SQLSTATE、详情与堆栈，包装过的另带原错误（`cause`）的前四项，其余值按
 * 文本处理。报告不带查询串、请求头、请求体、SQL 文本与绑定参数——这些字段即使挂在错误对象上也不会被读取；`cause` 不是 Error 时可能是
 * 业务数据，也不读。
 *
 * @param error - 抛出的值
 * @param context - 入口、发布标识、发生位置与请求（操作 ID 由调用方给出）
 * @returns 已脱敏的报告
 *
 * @example
 * ```ts
 * const report = errorReport(error, { entry: 'node', release: null, source: 'request', request: { method, path } });
 * ```
 */
export function errorReport(error: unknown, context: ReportContext): ErrorReport {
  const base = {
    at: (context.now ?? new Date()).toISOString(),
    entry: context.entry,
    release: context.release,
    source: context.source,
    request: context.request ? requestOf(context.request) : null
  };
  if (!(error instanceof Error))
    return {
      ...base,
      error: {
        name: 'NonError',
        message: clip(redact(String(error)), limits.message),
        code: null,
        detail: null,
        stack: null
      }
    };
  return {
    ...base,
    error: {
      ...factsOf(error),
      stack: clean(error.stack, limits.stack),
      ...(error.cause instanceof Error ? { cause: factsOf(error.cause) } : {})
    }
  };
}

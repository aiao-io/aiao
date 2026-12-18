import { safeName, type ErrorReport } from './report.js';

/** 控制台行的标签：每条报告一行 `AIAO_ERROR <JSON>`，日志汇按这个前缀找行。 */
export const consoleTag = 'AIAO_ERROR';
/** 投递失败时那一行的标签：`AIAO_ERROR_DELIVERY_FAILED <原因>`，原因只有状态码或错误名，从不带收集器地址。 */
export const deliveryFailedTag = 'AIAO_ERROR_DELIVERY_FAILED';

/** 可插拔的上报器：`report` 不抛错，投递失败由上报器自己记录。 */
export interface ErrorReporter {
  /** 交出一条已脱敏的报告。 */
  report(report: ErrorReport): Promise<void>;
}

/**
 * 控制台上报器：每条报告一行 `AIAO_ERROR <JSON>`，由平台或容器的日志汇按行收集。
 *
 * @param write - 写一行的方式，默认 `console.error`
 * @returns 上报器
 */
export function consoleReporter(write: (line: string) => void = line => console.error(line)): ErrorReporter {
  return {
    report: async report => {
      write(`${consoleTag} ${JSON.stringify(report)}`);
    }
  };
}

/** HTTP 收集器的设置。 */
export interface HttpReporterOptions {
  /** 收集器地址；可能带收集器自己的密钥，因此从不写进日志。 */
  url: string;
  /** 投递用的 fetch，默认全局 `fetch`。 */
  fetch?: typeof globalThis.fetch;
  /** 等收集器应答的上限（毫秒），默认 2000：报告常在返回 500 之前发出，不能拖住请求太久。 */
  timeoutMs?: number;
  /** 投递失败时记一行的方式，默认 `console.error`。 */
  onFailure?: (line: string) => void;
}

/**
 * HTTP 上报器：把报告以 JSON POST 给收集器。投递失败（非 2xx、网络错误、超时）只记一行原因，不抛错，也不带收集器地址。
 *
 * @param options - 收集器地址、fetch、超时与失败记录方式
 * @returns 上报器
 */
export function httpReporter(options: HttpReporterOptions): ErrorReporter {
  const request = options.fetch ?? ((input, init) => fetch(input, init));
  const fail = options.onFailure ?? (line => console.error(line));
  return {
    report: async report => {
      const controller = new AbortController();
      const timer = setTimeout(
        () => controller.abort(new DOMException('error report timed out', 'TimeoutError')),
        options.timeoutMs ?? 2000
      );
      try {
        const response = await request(options.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(report),
          signal: controller.signal
        });
        if (!response.ok) fail(`${deliveryFailedTag} status ${response.status}`);
      } catch (error) {
        fail(`${deliveryFailedTag} ${safeName(error instanceof Error ? error.name : undefined)}`);
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

/**
 * 组合上报器：依次交给每一个（每个都不抛错）。
 *
 * @param reporters - 上报器列表
 * @returns 组合后的上报器
 */
export function combineReporters(reporters: readonly ErrorReporter[]): ErrorReporter {
  return {
    report: async report => {
      for (const reporter of reporters) await reporter.report(report);
    }
  };
}

/** {@link createErrorReporter} 的设置。 */
export interface ErrorReporterOptions {
  /** HTTP 收集器地址；不给或为空串时只写控制台。这是服务端设置，前端产物不得出现。 */
  collectorUrl?: string;
  /** 投递用的 fetch。 */
  fetch?: typeof globalThis.fetch;
  /** 控制台写一行的方式（同时用于记录投递失败），默认 `console.error`。 */
  write?: (line: string) => void;
}

/**
 * 常用组合：总是写控制台（日志汇），给了收集器地址时另发 HTTP 收集器。
 *
 * @param options - 收集器地址、fetch 与控制台写入方式
 * @returns 上报器
 *
 * @example
 * ```ts
 * const reporter = createErrorReporter({ collectorUrl: process.env['ERROR_REPORT_URL'] });
 * await reporter.report(errorReport(error, { entry: 'node', release: null, source: 'request' }));
 * ```
 */
export function createErrorReporter(options: ErrorReporterOptions = {}): ErrorReporter {
  const { collectorUrl, fetch, write } = options;
  const reporters = [consoleReporter(write)];
  if (collectorUrl) reporters.push(httpReporter({ url: collectorUrl, fetch, onFailure: write }));
  return combineReporters(reporters);
}

/**
 * @packageDocumentation
 * HTTP transport：**适配器**发请求的唯一实现点（US-212 AC#12、#13、#16、#34）。
 *
 * @remarks
 * handler 只产出 {@link HttpRequestSpec} 与解析响应体，拿不到 `Response`，因此
 * 四条契约只能在这里落地：auth hook 在请求前调用、非 2xx 携带数字 `status`、
 * 传输失败转成 core 的 `NetworkOfflineError`、超时与主动断开产生**可区分**的错误。
 *
 * 阶段 A **不提供** transport 覆盖点（不能换 axios / ky）。留一个可选 `transport`
 * 参数，上面这四句的担保人立刻变成两个，而其中一个不在本包控制之下。
 */

import { NetworkOfflineError } from '@aiao/rx';
import { ConditionalRequestCache, requestFingerprint } from './conditional-cache.js';
import {
  HttpAdapterError,
  HttpDisconnectedError,
  HttpInvalidResponseError,
  HttpRequestBuildError,
  HttpResponseError
} from './errors.js';
import type {
  HttpAuthHook,
  HttpEtagUnreadableHook,
  HttpEtagUnreadableReport,
  HttpRequestSpec
} from './http.interface.js';

/** {@link HttpTransport} 的构造参数。 */
export interface HttpTransportOptions {
  /** 相对 URL 的基地址 */
  baseUrl: string;
  /** 单个请求的超时上限（毫秒），已由 `resolveHttpConfig` 校验为 finite 正整数 */
  requestTimeoutMs: number;
  /** 适配器持有的断开信号，`disconnect()` 时 abort */
  disconnectSignal: AbortSignal;
  auth?: HttpAuthHook;
  /** 附加到所有请求的 header */
  headers?: Record<string, string>;
  /**
   * 条件请求配置；**缺席即禁用**，此时行为与阶段 A 逐字相同（US-212 AC#28）。
   *
   * @remarks
   * 诊断回调挂在**这个对象里**而不是与它并列，US-215 AC#4「开关关着时回调不触发」
   * 因此由结构本身担保：开关关着时整个 `conditional` 不存在，回调无处可取，
   * 不需要在触发点上再判一次开关状态。
   */
  conditional?: { maxEntries: number; onEtagUnreadable?: HttpEtagUnreadableHook };
  /**
   * 每次**实际发出**的请求的结局：成功传 `null`，失败传已 `classify` 过的错误。
   *
   * @remarks
   * 供 local-first 的可达性判定使用，接到 `ReachabilityMonitor.report` 上。
   * 缺席即不上报（非浏览器宿主、独立使用 transport 的场景）。
   *
   * **传的是分类后的错误**：`fetch` 在 node/undici 下抛的裸 `TypeError('fetch failed')`
   * 一条 `isNetworkError` 判据都不命中，原样上报等于永远判不出离线。
   *
   * 请求没发出去的失败（auth hook 抛错、header 非法、body 不可序列化）**不上报**——
   * 那些是本地问题，与远端够不够得着无关，见 {@link HttpTransport.#prepare}。
   */
  reportResult?: (error: unknown | null) => void;
}

/**
 * 条件请求路径上，诊断载荷需要而 {@link PreparedRequest} 里没有的两条事实。
 */
interface ConditionalCallContext {
  /** 操作名，必属 {@link CONDITIONAL_OPERATIONS} */
  operation: string;
  /** 实体名；两个条件操作都由实体驱动，恒有值 */
  entityName?: string;
  /** 请求登记进合流表时的代次；结算时已不是当前代次的响应不进缓存 */
  generation: number;
}

/**
 * 参与条件缓存的操作名。
 *
 * @remarks
 * 只有这两个是**幂等读**：AC#28 的原文就是「重复 `fetchMetadata` / `findByIds`」。
 * `create` / `update` / `version` 同样走 {@link HttpTransport.sendJson}，但缓存它们
 * 没有意义（写没有可复用的表示，`version` 一次连接只问一次）。
 *
 * 用操作名而不是 HTTP 方法来判：本包文档里 `onFetchMetadata` 的范例就用 `POST`
 * 递 `RuleGroup`（查询条件放不进 query string 是 JSON 查询 API 的常态），
 * 按 `GET` 过滤会让最主要的用法一条都命不中。
 *
 * 名字对不上的后果是**退回阶段 A 行为**，不是错误结果——这条 fail-safe 由
 * `transport.spec.ts`「写入口与 version 不参与条件缓存」冻结。
 */
const CONDITIONAL_OPERATIONS: ReadonlySet<string> = new Set(['fetchMetadata', 'findByIds']);

/**
 * 组织诊断文案：只陈述事实与两种可能，**不判定成因**（US-215 D1）。
 *
 * @remarks
 * 客户端在 `headers.get('etag') === null` 上分不开「远端没发」与「跨源没暴露」，
 * 写死其中一种在另一半情况下就是一句假话，会把人送去改一个本来就对的服务端。
 * 所以文案给的是**两条待查线索加一个可观测量**，判断留给拿得到部署拓扑的人。
 *
 * **文案是英文**，与本包其余运行期消息一致：诊断串会进日志聚合与 issue，
 * 混一句中文就让检索按语言分成两半。文档注释不在此列，它们不出现在运行期。
 *
 * @param report - 除 `message` 外的全部事实
 */
const describeEtagUnreadable = (report: Omit<HttpEtagUnreadableReport, 'message'>): string => {
  const subject = report.entityName === undefined ? report.operation : `${report.entityName} ${report.operation}`;
  return (
    `${subject}: conditionalRequests is enabled, but no ETag is readable on this 200 response ` +
    `(${report.url}, Response.type=${report.responseType}); ` +
    `neither this request nor later ones with the same fingerprint will send If-None-Match. ` +
    `Two possibilities, indistinguishable from the client: ` +
    `(1) the server did not send an ETag; ` +
    `(2) the server sent one, but a cross-origin response did not list it in Access-Control-Expose-Headers. ` +
    `A cross-origin response reports Response.type 'cors' in the browser, which is a clue; ` +
    `if your server logs show an ETag that is unreadable here, check (2) first.`
  );
};

/**
 * 拼接请求 URL。
 *
 * @remarks
 * 不用 `new URL(path, base)`：`new URL('items', 'https://x/v1')` 得到 `https://x/items`，
 * 悄悄吃掉 `/v1`，只有 base 带尾斜杠才符合直觉。这里显式按段拼，四种斜杠组合同一结果。
 */
const joinUrl = (baseUrl: string, url: string): string => {
  if (/^https?:\/\//i.test(url)) {
    return url;
  }
  return `${baseUrl.replace(/\/+$/, '')}/${url.replace(/^\/+/, '')}`;
};

/**
 * 宿主解析相对地址用的基准，与 `fetch` / `EventSource` 自己用的是同一个。
 *
 * @remarks
 * 窗口里是文档基准地址（`<base href>` 生效，不是 `location.href`），Worker 里没有 `document`，
 * 基准是脚本地址 `location.href`。两者都没有的宿主（node 等）返回 `undefined`：那里没有「同源」可言。
 */
const hostBaseUrl = (): string | undefined => globalThis.document?.baseURI ?? globalThis.location?.href;

/**
 * 拼接请求地址，并在有页面的宿主里补成绝对地址。
 *
 * @remarks
 * 普通请求与变更通知通道**唯一**的地址出口：两边各判一套「什么地址算合法」，同源相对 `baseUrl`
 * 就会出现「请求能发、开了 SSE 整个适配器构造失败」的分裂。补全之后两边的判据都只剩
 * `URL.canParse(url)` 一条。
 *
 * 已经是绝对地址的原样返回，不经 `new URL()` 规范化：发出去的字节、错误里的地址和条件请求的指纹
 * 都该是接入方写下的那一个。补不全时也原样返回拼接结果，由调用方按各自阶段报错——请求期是
 * `HttpRequestBuildError`，通知通道是构造期的 `HttpConfigError`；这里抛错就得替两边选一个错误类型。
 *
 * @param baseUrl - 适配器配置的基地址
 * @param url - handler 或 `changeFeed` 给的地址：绝对 URL，或相对 `baseUrl` 的路径
 * @returns 绝对地址；当前宿主解析不了时为拼接结果本身
 */
const resolveRequestUrl = (baseUrl: string, url: string): string => {
  const joined = joinUrl(baseUrl, url);
  if (URL.canParse(joined)) {
    return joined;
  }
  const base = hostBaseUrl();
  return base !== undefined && URL.canParse(joined, base) ? new URL(joined, base).href : joined;
};

/** 取错误的可读消息，非 Error 值也要有输出 */
const describeError = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * 读完并丢弃不打算解析的响应体。
 *
 * @remarks
 * 「不解析」不等于「不消费」：node/undici 下未消费的 body 会把底层 socket 一直挂着，
 * 直到该 `Response` 被 GC 才归还连接池。表现是高频调用后请求开始排队，全程没有任何报错，
 * 所以只能在**每一条**不读 body 的返回路径上显式收口——`sendVoid` 的 2xx、
 * `isTableExisted` 的 2xx / 404、条件请求的 304 三处。
 *
 * `cancel()` 的失败吞掉：连接已经出问题时它会 reject，而此时调用方要的那个结果
 * （删除成功 / 表存在）已经由状态码给出了，为一次清理动作把它翻成失败是本末倒置。
 */
const discardBody = async (response: Response): Promise<void> => {
  await response.body?.cancel().catch(() => undefined);
};

/**
 * 读非 2xx 的响应体当错误详情，读不出来就算了——**除非是 `disconnect()` 打断的**。
 *
 * @remarks
 * 两种读失败必须分开，因为「状态码是不是仍算数」的答案相反：
 *
 * - **连接中途断 / 超时**：`409` 是远端给出的真实回答，连接当时是通的。丢掉详情、
 *   保留 `HttpResponseError(409)` 才对——判成离线会让 `offlineFallback` 把一次业务
 *   冲突静默换成陈旧缓存。这条由「拿到状态码的响应即使 body 读不完」一例冻结。
 * - **`disconnect()`**：调用方自己叫停，`HttpResponseError` 就是把「我取消了」报成
 *   「服务端出错了」，两者的处置完全相反。`.catch(() => undefined)` 一把吞掉时，
 *   {@link HttpTransport.classify} 本来分得清，只是永远收不到那个错误。
 *
 * 所以判据是**断开信号**而不是错误的形状：超时与断开的 `AbortError` 长得一模一样。
 *
 * @param response - 已拿到状态码的非 2xx 响应
 * @param disconnectSignal - 适配器的断开信号
 * @returns 响应体文本；读失败且非主动断开时为 `undefined`
 */
export const readErrorBody = async (response: Response, disconnectSignal: AbortSignal): Promise<string | undefined> => {
  try {
    return await response.text();
  } catch (error) {
    if (disconnectSignal.aborted) {
      throw error;
    }
    return undefined;
  }
};

/**
 * 非 2xx 即抛，错误里带**数字** `status`。
 *
 * @remarks
 * 那个数字是 `isNetworkError` 第 2 条判据的命中点：拿到状态码说明连接是通的，
 * 于是 401 / 409 / 422 自动不会被 `offlineFallback` 吞成缓存命中。
 */
const assertOk = async (response: Response, url: string, disconnectSignal: AbortSignal): Promise<void> => {
  if (response.ok) {
    return;
  }
  throw new HttpResponseError(response.status, url, await readErrorBody(response, disconnectSignal));
};

/**
 * 序列化请求体。
 *
 * @remarks
 * 单一出口：发出去的字节与条件请求的指纹必须**同源**。两处各 `JSON.stringify` 一次迟早
 * 分叉，而分叉在这里的表现是「指纹换了」——缓存永远不命中，且没有任何报错说明为什么。
 *
 * 失败包成 {@link HttpRequestBuildError} 而不是放它裸奔：`JSON.stringify` 遇 bigint /
 * 循环引用抛的是 `TypeError`，与 `fetch` 传输失败**完全同型**。裸抛出去只要落进
 * `classify()` 就会变成 `NetworkOfflineError`，被 `offlineFallback` 静默换成陈旧缓存。
 *
 * `JSON.stringify` 对函数 / symbol 返回 `undefined` 也算失败：静默发出一个「声明了
 * `content-type: application/json` 却没有 body」的请求，只会在远端表现为莫名其妙的 400。
 */
const serializeBody = (body: unknown, operation: string): string | undefined => {
  if (body === undefined) {
    return undefined;
  }
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(body);
  } catch (error) {
    throw new HttpRequestBuildError('body', operation, describeError(error));
  }
  if (serialized === undefined) {
    throw new HttpRequestBuildError('body', operation, `JSON.stringify() returned undefined for ${typeof body}`);
  }
  return serialized;
};

/**
 * 按 fetch 规范不得携带请求体的方法。
 *
 * @remarks
 * 判据取自 `Request` 构造器本身，不是 RFC 的语义建议：这两个方法带 body 时
 * `fetch` **同步抛** `TypeError('Request with GET/HEAD method cannot have body.')`。
 * 其余方法（`DELETE` 含在内）fetch 一律放行，本包不替接入方否决。
 */
const BODYLESS_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

/**
 * 方法与请求体必须相容。
 *
 * @remarks
 * 不拦的话，`fetch` 抛的是一个裸 `TypeError`——与传输失败**完全同型**。它落进
 * {@link HttpTransport.classify} 会被包成 `NetworkOfflineError`，于是一次
 * 「模板配错了方法」被报成「远端够不着」，`offlineFallback` 静默换上陈旧缓存，
 * 同时 `reportResult` 把可达性面板翻成离线。这正是 {@link HttpRequestBuildError}
 * 要从传输失败里摘出来的那一类。
 *
 * 大小写归一后再判：`spec.method` 的类型是 `HttpMethod`，但 handler 是接入方的代码，
 * 运行时给一个 `'get'` 不会有任何东西拦住它，而 `fetch` 会把它规范化成 `GET` 再抛。
 */
const assertMethodAllowsBody = (method: string, body: string | undefined, operation: string): void => {
  if (body === undefined || !BODYLESS_METHODS.has(method.toUpperCase())) {
    return;
  }
  throw new HttpRequestBuildError('method', operation, `${method.toUpperCase()} requests cannot carry a body`);
};

/**
 * 拼出来的地址必须解析得了。
 *
 * @remarks
 * 与上面同一条理由，只是入口不同：node 里 `baseUrl: 'api'` 拼出 `api/items`，`fetch` 抛
 * `TypeError('Failed to parse URL from api/items')`，一样被读成离线。构造期的
 * `assertBaseUrl` 只查非空——它拦不住这条，因为**浏览器里相对 `baseUrl` 是合法的**，
 * 一刀切会砍掉同源部署这种最常见的用法。
 *
 * 浏览器里的相对地址已经由 {@link resolveRequestUrl} 按页面补成绝对地址，所以这里只剩
 * 一条判据：补全之后仍不是绝对地址，就是当前宿主里解析不了——两种宿主的答案各自都正确。
 *
 * @param url - {@link resolveRequestUrl} 的产出
 */
const assertResolvableUrl = (url: string, operation: string): void => {
  if (URL.canParse(url)) {
    return;
  }
  throw new HttpRequestBuildError('url', operation, `"${url}" is not a parsable URL`);
};

/**
 * 按 HTTP 语义（大小写不敏感）把一层 header 叠到目标上，后来者覆盖。
 *
 * @remarks
 * 全部小写化再写入：`Headers` 最终也会小写化，提前对齐就不会出现「同一个 header
 * 以两种拼写共存」的中间态。少了这一步，覆盖会静默退化成 RFC 7230 的字段合并
 * （`旧, 新`），而认证 header 上那正是「旧凭据没被换掉」。
 */
const mergeHeaders = (target: Record<string, string>, source?: Record<string, string>): Record<string, string> => {
  for (const [name, value] of Object.entries(source ?? {})) {
    target[name.toLowerCase()] = value;
  }
  return target;
};

/**
 * 借 `Headers` 的解析器校验 header，返回**普通对象**。
 *
 * @remarks
 * 不自己写 RFC 7230 的 token / field-value 规则：多一份实现就多一处会和 `fetch` 分叉的
 * 判定。返回 `Record` 而不是 `Headers` 实例，是因为 wire 上原本就是普通对象，换类型会
 * 让「header 优先级」那组断言换一种写法却测不到新东西。
 *
 * 非法 header 必须在这里就地失败：auth hook 拼出带 CRLF 的 token 时，把请求发出去的
 * 后果是 `fetch` 抛 `TypeError`——又一次和传输失败同型，又一次被当成离线。
 */
const validateHeaders = (headers: Record<string, string>, operation: string): Record<string, string> => {
  try {
    return Object.fromEntries(new Headers(headers));
  } catch (error) {
    throw new HttpRequestBuildError('headers', operation, describeError(error));
  }
};

/** 解码 2xx 响应体；代理返回 `200` + HTML 错误页时给出带 URL 与状态码的错误 */
const decodeJson = async (response: Response, url: string): Promise<unknown> => {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new HttpInvalidResponseError(response.status, url, describeError(error));
  }
};

/**
 * 已构造完毕、可以直接上线的请求。
 *
 * @remarks
 * 存在的意义是把「构造」与「发送」切开：构造在超时窗口**之外**（它不涉及网络，
 * 失败是本地问题），发送在窗口**之内**。切开之后，请求体只序列化一次——条件请求的
 * 指纹与真正发出去的字节读的是同一个 {@link PreparedRequest.body}，从结构上不可能分叉。
 */
interface PreparedRequest {
  /** 已与 baseUrl 拼接完成的绝对地址 */
  url: string;
  method: string;
  /** 已过 `Headers` 解析器校验的 header */
  headers: Record<string, string>;
  /**
   * handler 给的那一组 header，名字已折成小写。
   *
   * @remarks
   * 与 {@link PreparedRequest.headers} **分开留一份**，因为条件请求的指纹只认这一组：
   * 另外两组（适配器级静态配置、auth hook）一个恒定、一个每次轮换，进指纹分别是
   * 白加前缀和全量失效。分组理由见 `conditional-cache.ts` 的模块头。
   *
   * 合完之后再想拆回来是拆不出的——三组叠加后同名键只剩一个值。
   */
  variant: Record<string, string>;
  /** 已序列化的请求体；无 body 时为 `undefined` */
  body?: string;
}

/**
 * 执行 handler 产出的请求描述。
 *
 * @remarks
 * 一次请求一个 `AbortController`：它同时接超时定时器与适配器的断开信号，
 * 但**记录是谁先触发的**——两者都表现为 `AbortError`，而语义相反。
 * 超时可降级（远端暂时够不着），断开不可降级（是调用方自己叫停的）。
 */
export class HttpTransport {
  /** 条件请求的响应缓存；未启用时为 `undefined`，整条 AC#28 路径随之不存在 */
  readonly #conditional?: ConditionalRequestCache;

  constructor(private readonly options: HttpTransportOptions) {
    this.#conditional = options.conditional && new ConditionalRequestCache(options.conditional.maxEntries);
  }

  /**
   * 发请求并解码 JSON 响应体，非 2xx 抛错。
   *
   * @remarks
   * 启用条件请求且 `operation` 属于 {@link CONDITIONAL_OPERATIONS} 时，本方法额外做两件事
   * （US-212 AC#28）：带上 `if-none-match`、把 304 还原成上次 200 的解析结果。
   * 未启用时这两条都不发生，行为与阶段 A 逐字相同。
   *
   * @param spec - handler 产出的请求描述
   * @param operation - 出错时写进错误的操作名，如 `fetchMetadata`
   * @param entityName - 仅用于诊断载荷（US-215）。**不影响任何判定**：传不传都不改变
   *   是否走条件缓存，免得漏传一个诊断参数变成静默丢缓存——那正是本参数要治的病
   * @returns 已 JSON 解码的响应体
   * @throws HttpResponseError 响应状态非 2xx（带数字 `status`）。**未请求校验却收到 304
   *   也走这里**——静默当成空集会让整表判成孤儿
   * @throws HttpInvalidResponseError 状态 2xx 但响应体不是合法 JSON
   * @throws HttpRequestBuildError 请求体不可序列化，或 header 非法（请求不发出）
   * @throws NetworkOfflineError 传输失败或单请求超时
   * @throws HttpDisconnectedError 请求被 `disconnect()` 取消
   */
  async sendJson(spec: HttpRequestSpec, operation: string, entityName?: string): Promise<unknown> {
    const prepared = await this.#prepare(spec, operation);
    const cache = this.#conditional;
    if (!cache || !CONDITIONAL_OPERATIONS.has(operation)) {
      return this.#sendJsonDirect(prepared, operation);
    }
    // 指纹读的就是要发出去的那份字节，不再单独 stringify 一次
    const key = requestFingerprint(prepared.method, prepared.url, prepared.body, prepared.variant);
    return cache.singleFlight(key, generation =>
      this.#sendJsonConditional(cache, key, prepared, { operation, entityName, generation })
    );
  }

  /**
   * 清空条件请求缓存。
   *
   * @remarks
   * 由适配器的 `disconnect()` 调用（AC#28 的「`disconnect()` 清空」）。未启用条件请求时
   * 是 no-op——没有缓存可清，不是错误。
   */
  clearConditionalCache(): void {
    this.#conditional?.clear();
  }

  /**
   * 远端状态可能已经变了：此后发起的条件读不再合流到此前发出的在飞请求。
   *
   * @remarks
   * 由适配器在写请求结算、变更通道报失效时调用。合流跳过了服务端，并进一个在飞请求就等于
   * 拿它发出那一刻的快照——写确认之后再拿写之前的快照，就是「刚写完读回旧值」。
   * 未启用条件请求时是 no-op：没有合流，也就没有可作废的代次。
   */
  markRemoteChanged(): void {
    this.#conditional?.advanceGeneration();
  }

  /**
   * 发请求、只判状态码，**不碰响应体**。
   *
   * @remarks
   * 给 `delete` duck 用：core 的 duck 签名返回 `Observable<void>`，没有可解析的东西，
   * 而 `204 No Content` 的空体喂给 {@link sendJson} 会当场变成「响应体不是合法 JSON」——
   * 一次成功的删除被报成协议错误。
   *
   * 不解析但要**读完**：理由见 {@link discardBody}。非 2xx 那一支由 `assertOk` 的
   * `response.text()` 顺带消费掉，只有成功路径需要显式收口。
   *
   * @param spec - handler 产出的请求描述
   * @param operation - 出错时写进错误的操作名
   * @throws HttpResponseError 响应状态非 2xx（带数字 `status`）
   * @throws HttpRequestBuildError 请求体不可序列化，或 header 非法（请求不发出）
   * @throws NetworkOfflineError 传输失败或单请求超时
   * @throws HttpDisconnectedError 请求被 `disconnect()` 取消
   */
  async sendVoid(spec: HttpRequestSpec, operation: string): Promise<void> {
    await this.execute(spec, operation, async response => {
      await assertOk(response, this.resolveUrl(spec), this.options.disconnectSignal);
      await discardBody(response);
    });
  }

  /**
   * 把请求描述里的相对 URL 拼成最终地址。
   *
   * @remarks
   * 给 `isTableExisted` 与变更通知通道用：前者按状态码自己分流，抛错时要能报出和其他路径
   * **一致**的 URL；后者的 SSE 地址必须与普通请求按同一套规则补全（见 {@link resolveRequestUrl}）。
   * 让调用方自己拼一遍，两处规则迟早分叉。
   */
  resolveUrl(spec: HttpRequestSpec): string {
    return resolveRequestUrl(this.options.baseUrl, spec.url);
  }

  /**
   * 发请求，并在**超时窗口内**消费响应。
   *
   * @remarks
   * 给 `isTableExisted` 用：它要把 404 读成「表不存在」而不是失败，
   * 所以判定必须在拿得到 `status` 的这一层做，不能交给会抛错的 {@link sendJson}。
   *
   * 交出的是 `consume` 回调而不是 `Response`：**响应体也必须罩在同一个 deadline 下**。
   * 详见 {@link HttpTransport.#send}。
   *
   * @param spec - handler 产出的请求描述
   * @param operation - 出错时写进错误的操作名
   * @param consume - 在超时窗口内消费 `Response`；抛出的 {@link HttpAdapterError} 原样透出
   * @returns `consume` 的返回值
   * @throws HttpRequestBuildError 请求体不可序列化，或 header 非法（请求不发出）
   * @throws NetworkOfflineError 传输失败或单请求超时
   * @throws HttpDisconnectedError 请求被 `disconnect()` 取消
   */
  async execute<T>(spec: HttpRequestSpec, operation: string, consume: (response: Response) => Promise<T>): Promise<T> {
    return this.#send(await this.#prepare(spec, operation), operation, consume);
  }

  /**
   * 合并 header，**auth hook 优先级最高**。
   *
   * @remarks
   * 顺序：适配器默认 → `spec.headers` → auth hook。auth 排最后是因为它是唯一
   * 有正确性含义的一组——被 handler 的静态 header 覆盖掉就是发出一个未认证的请求。
   *
   * 合并必须**大小写不敏感**（见 {@link mergeHeaders}），否则「排最后」根本不等于「覆盖」：
   * 静态配置写 `Authorization`、auth hook 返回 `authorization`，`Object.assign` 按字面键
   * 当成两个 header 全留下，`Headers` 再按 RFC 把同名字段合并成 `旧, 新`——
   * 请求带着一个过期凭据和一个新凭据一起上线，且没有任何一步报错。
   */
  private async buildHeaders(spec: HttpRequestSpec): Promise<Record<string, string>> {
    const headers: Record<string, string> = mergeHeaders({}, this.options.headers);
    if (spec.body !== undefined) {
      headers['content-type'] = 'application/json';
    }
    mergeHeaders(headers, spec.headers);
    if (this.options.auth) {
      mergeHeaders(headers, await this.options.auth());
    }
    return headers;
  }

  /**
   * 把 fetch 的失败归类成三种可判别的错误。
   *
   * @remarks
   * 主动断开与超时都表现为 `AbortError`，靠 `timedOut` 标志分流，而不是靠错误对象——
   * 二者的 `AbortError` 长得一模一样。分错的代价不对称：断开被当成超时会让「用户
   * 叫停」静默变成「读缓存返回」。
   *
   * 传输失败一律包成 core 的 `NetworkOfflineError`，不是自定义类：`isNetworkError`
   * 的第 1 条判据是 `instanceof NetworkOfflineError`，包成别的它认不出，
   * 而 node/undici 的失败消息 `fetch failed` 又不命中第 5 条的正则——两头落空。
   */
  private classify(error: unknown, ctx: { operation: string; url: string; timedOut: boolean }): Error {
    // 已经判别过的错误原样放行：`consume` 现在跑在 try 内，`assertOk` 的
    // `HttpResponseError(409)` 会路过这里。再包一层就是把「远端说不行」降级成
    // 「远端够不着」，`offlineFallback` 随即把一次业务冲突换成一份陈旧缓存。
    if (error instanceof HttpAdapterError) {
      return error;
    }
    if (ctx.timedOut) {
      return new NetworkOfflineError(
        new Error(`HTTP request to ${ctx.url} exceeded requestTimeoutMs=${this.options.requestTimeoutMs}`)
      );
    }
    if (this.options.disconnectSignal.aborted) {
      return new HttpDisconnectedError(ctx.operation);
    }
    return new NetworkOfflineError(error instanceof Error ? error : new Error(describeError(error)));
  }

  /**
   * 构造请求：拼 URL、跑 auth hook、校验 header、序列化 body、判方法与 URL 是否可用。
   *
   * @remarks
   * 整段刻意留在超时窗口**之外**，因为它一个字节都不上网——这里的失败全是本地问题
   * （token 刷新失败、配置里的 header 非法、要发的数据带 bigint），
   * 用「远端够不着」的错误去描述它们，只会把排查方向整个引偏。
   *
   * 断开检查放最前：已经 `disconnect()` 了就别再去打扰 auth hook。
   */
  async #prepare(spec: HttpRequestSpec, operation: string): Promise<PreparedRequest> {
    if (this.options.disconnectSignal.aborted) {
      throw new HttpDisconnectedError(operation);
    }
    // auth 在 fetch 之前：hook 抛错则请求不发出，且错误原样上抛不被包装——
    // 包成 NetworkOfflineError 会让 token 过期被 offlineFallback 吞成缓存命中
    const headers = await this.buildHeaders(spec);
    const url = this.resolveUrl(spec);
    const body = serializeBody(spec.body, operation);
    assertResolvableUrl(url, operation);
    assertMethodAllowsBody(spec.method, body, operation);
    return {
      url,
      method: spec.method,
      headers: validateHeaders(headers, operation),
      // 走 `mergeHeaders` 而不是直接收下 `spec.headers`：大小写折叠只能有一个实现，
      // 否则 `X-Tenant` 与 `x-tenant` 发出去是同一个 header 却落在两个键上
      variant: mergeHeaders({}, spec.headers),
      body
    };
  }

  /**
   * 发送已构造好的请求，并在同一个 deadline 下消费响应。
   *
   * @remarks
   * **`consume` 在 `try` 内、`clearTimeout` 之前跑，这是本方法存在的全部理由。**
   * `fetch` 只 resolve 到 header 为止；此时就清掉定时器、把 `Response` 交出去，
   * 剩下的 `text()` / `cancel()` 便再无任何时限——远端回一个状态行然后把 body 挂住
   * （slow loris，也可能只是链路半死），调用方的 Promise 就永不 settle。
   * AC#34 的「防挂起」于是只在 header 段成立，body 段完全裸奔。
   *
   * 同理，此时的 `disconnect()` 会让 body 流抛裸 `AbortError`：它绕过 {@link classify}，
   * `isNetworkError` 判 false，「断开一律 `HttpDisconnectedError`」的契约随之失守。
   *
   * **可达性上报也只在这里**（`reportResult`）：本方法是全包唯一碰 `fetch` 的地方，
   * 报在这一层，读、写、`version`、`isTableExisted` 一次覆盖齐。报在各个 duck 上要抄
   * 七八遍，漏一处就是一条恢复不了的路径 —— 一个只靠 `fetchMetadata` 活着的只读页面，
   * 那条路不报，网恢复了面板也一直显示离线。
   */
  async #send<T>(request: PreparedRequest, operation: string, consume: (response: Response) => Promise<T>): Promise<T> {
    const { disconnectSignal, requestTimeoutMs, reportResult } = this.options;
    const timeoutController = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      timeoutController.abort();
    }, requestTimeoutMs);
    // 用 AbortSignal.any 而不是手动挂 abort 监听：上面 await 过 auth hook，
    // 这中间落下的 disconnect() 会让手挂的监听器永远等不到事件，请求一直悬着。
    // any() 对**已经 abort** 的输入信号即刻生效，正好覆盖这个窗口。
    const signal = AbortSignal.any([disconnectSignal, timeoutController.signal]);
    try {
      const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
        signal
      });
      const value = await consume(response);
      reportResult?.(null);
      return value;
    } catch (error) {
      const classified = this.classify(error, { operation, url: request.url, timedOut });
      reportResult?.(classified);
      throw classified;
    } finally {
      clearTimeout(timer);
    }
  }

  /** 阶段 A 的原始路径：发、判状态、解码，不碰缓存 */
  async #sendJsonDirect(prepared: PreparedRequest, operation: string): Promise<unknown> {
    return this.#send(prepared, operation, async response => {
      await assertOk(response, prepared.url, this.options.disconnectSignal);
      return decodeJson(response, prepared.url);
    });
  }

  /**
   * 条件请求路径：带 ETag 去问，按 304 / 200 两分支收口。
   *
   * @remarks
   * **条目在发请求前就地捕获，之后不再回查缓存。** 回查会引入一个真实的空洞：并发的
   * 另一条链路可能在这期间把条目挤出去（LRU 有界），于是 304 找不到可还原的 body。
   * 捕获后 304 永远有对应的值，与缓存的后续变动无关。
   *
   * `cached` 为空时**不发** `if-none-match`，所以此时的 304 只能是远端不合协议——
   * 交给 `assertOk` 抛 `HttpResponseError(304)`，绝不还原成空集。
   *
   * 304 走 `takeValue()` 取**副本**：返回缓存自己那份对象，上游任何一次就地改行都会
   * 让之后每次 304 都带着被改过的数据回来（详见 `conditional-cache.ts` 类头「隔离」）。
   */
  async #sendJsonConditional(
    cache: ConditionalRequestCache,
    key: string,
    prepared: PreparedRequest,
    ctx: ConditionalCallContext
  ): Promise<unknown> {
    const cached = cache.get(key);
    // ETag 来自远端响应头，已过一遍 Headers 解析器，不需要再校验一次
    const request = cached ? { ...prepared, headers: { ...prepared.headers, 'if-none-match': cached.etag } } : prepared;
    return this.#send(request, ctx.operation, async response => {
      if (cached && response.status === 304) {
        // 304 按 RFC 无 body，但代理与打桩实现都可能带一个，仍要收口
        await discardBody(response);
        return cached.takeValue();
      }
      await assertOk(response, prepared.url, this.options.disconnectSignal);
      return this.#cacheAndReturn(cache, key, prepared.url, response, ctx);
    });
  }

  /**
   * 收下 200 的解析结果，顺带维护 ETag 条目。
   *
   * @remarks
   * 从 {@link #sendJsonConditional} 里拆出来纯为压嵌套：`consume` 回调本身已经占掉一层，
   * 内联写下去 `if (etag === null)` 就是第四层。
   *
   * 请求发出之后代次推进过（写已结算、远端报了失效），这份响应就可能是变更之前的快照：
   * 照常交给发起它的调用方，但**不碰条目**——写进去会盖掉新一代请求刚存下的 ETag，
   * 停发 ETag 那一支的删除同理，删掉的可能正是新一代的条目。读不到 ETag 的诊断也一并留给
   * 当前代次的响应去报：它说的是同一件事，晚一个请求报不丢信息。
   */
  async #cacheAndReturn(
    cache: ConditionalRequestCache,
    key: string,
    url: string,
    response: Response,
    ctx: ConditionalCallContext
  ): Promise<unknown> {
    const value = await decodeJson(response, url);
    if (!cache.isCurrentGeneration(ctx.generation)) {
      return value;
    }
    const etag = response.headers.get('etag');
    if (etag === null) {
      // 远端停发 ETag：留着旧条目就是拿一个再也换不到 304 的令牌去问，
      // 每次都白搭一个请求头，且下一次 200 会被误判成「内容变了」
      cache.delete(key);
      this.#reportEtagUnreadable(cache, key, url, response, ctx);
      return value;
    }
    cache.set(key, { etag, value });
    return value;
  }

  /**
   * 把「条件请求开着却读不到 ETag」这件事交给诊断回调（US-215）。
   *
   * @remarks
   * **三道闸按代价从小到大排**：没配回调就什么都不做（AC#3）；同一指纹只报第一次
   * （AC#5，去重表随 `disconnect()` 清空）；文案在确定要报之后才拼——它是纯字符串拼接，
   * 没配回调的部署不该为此付钱。
   *
   * **回调抛错被吞掉。** 本方法在数据路径上：此刻 `value` 已经解析完毕、就等着返回给
   * 调用方，让一个诊断回调的异常把一次成功的查询变成失败，比它要报告的问题严重得多。
   * 吞掉的异常也没地方转发——正在报告的就是「本包没有输出通道」这件事本身。
   */
  #reportEtagUnreadable(
    cache: ConditionalRequestCache,
    key: string,
    url: string,
    response: Response,
    ctx: ConditionalCallContext
  ): void {
    const hook = this.options.conditional?.onEtagUnreadable;
    if (!hook || !cache.markEtagUnreadable(key)) {
      return;
    }
    const facts = { operation: ctx.operation, entityName: ctx.entityName, url, responseType: response.type };
    try {
      hook({ ...facts, message: describeEtagUnreadable(facts) });
    } catch {
      /* 诊断通道自己失败时没有第二条通道可以报告这次失败，见方法头 */
    }
  }
}

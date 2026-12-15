/**
 * @packageDocumentation
 * HTTP 适配器的错误类型。
 *
 * @remarks
 * **判别位是类名，不是 `code`**（US-212「新错误的判别口径」）。仓库里并存三套口径：
 * 主流按 `name` 判别（core 5 个错误类、supabase 全部错误类），supabase 附带 UPPER_SNAKE
 * 的 `code` 作辅助，而 snake_case `code` 作主判别位的只有 epic-006 那一组——九个常量登记在
 * `@aiao/rx-plugin-working-tree` 的 `commit/commit-error-codes.ts`（**不在** `@aiao/rx` 里，
 * 那两个目录随插件搬走了）。core 的 `AiaoRxMixedVersionedCacheTransactionError.code`
 * （`mixed_versioned_cache_transaction`）是同一口径，但它早于码表存在，至今写的是裸字面量。
 * 那组码保护着一条跨故事契约，**成员只能在该模块里增加**；本包照抄它的形态
 * 只会多出一套没人登记的码。因此本包一律：**类名主判别 + UPPER_SNAKE `code` 辅助**。
 *
 * **传输失败不在这里。** 连不上远端时抛的是 core 的 `NetworkOfflineError`，不是本文件的
 * 任何一个类——`isNetworkError` 的第 1 条判据是 `instanceof NetworkOfflineError`，包进
 * 自定义类会让它认不出，`offlineFallback` 静默失效（US-212 AC#13）。
 */

/**
 * HTTP 适配器错误基类。
 *
 * @remarks
 * 只做归类，**不要直接抛它**——调用方按具体子类的类名判别。
 */
export class HttpAdapterError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message);
    this.name = 'HttpAdapterError';
    Object.setPrototypeOf(this, HttpAdapterError.prototype);
  }
}

/**
 * 构造期配置校验失败（US-212 AC#31）。
 *
 * @remarks
 * 消息**必须**含字段名与实际值：构造期报错没有调用栈上下文，不带字段名等于让接入方猜。
 */
export class HttpConfigError extends HttpAdapterError {
  constructor(
    message: string,
    readonly field: string,
    readonly value: unknown
  ) {
    super(message, 'CONFIG_ERROR');
    this.name = 'HttpConfigError';
    Object.setPrototypeOf(this, HttpConfigError.prototype);
  }
}

/**
 * v1 不支持 changelog / 分支同步（US-212 AC#10、#26）。
 *
 * @remarks
 * 返回空数组或 `0` **算失败**：Full/Filter 会把它读成「远端无变更」并覆盖本地认知。
 * unsupported throw 是唯一诚实行为。
 */
export class HttpChangelogUnsupportedError extends HttpAdapterError {
  constructor(readonly operation: string) {
    super(
      `HTTP adapter does not support changelog operation "${operation}" (v1 has no Full-sync)`,
      'CHANGELOG_UNSUPPORTED'
    );
    this.name = 'HttpChangelogUnsupportedError';
    Object.setPrototypeOf(this, HttpChangelogUnsupportedError.prototype);
  }
}

/**
 * 实体声明了本故事未定义 wire codec 的字段类型（US-212 AC#15）。
 *
 * @remarks
 * 在 `connect()` 扫描时抛，不是等首次查询。`JSON.stringify` 会把 `7n` 弄丢、
 * 把 `Uint8Array` 塌成 `{"0":1,…}`——US-018 已经为同一类静默丢失付过学费。
 */
export class HttpUnsupportedWireTypeError extends HttpAdapterError {
  constructor(
    readonly entity: string,
    readonly property: string,
    readonly propertyType: string
  ) {
    super(
      `HTTP adapter has no wire codec for property type "${propertyType}" at "${entity}.${property}"`,
      'UNSUPPORTED_WIRE_TYPE'
    );
    this.name = 'HttpUnsupportedWireTypeError';
    Object.setPrototypeOf(this, HttpUnsupportedWireTypeError.prototype);
  }
}

/**
 * 本适配器不支持该操作（US-212 AC#24、AC#32）。
 *
 * @remarks
 * 两类调用点共用：`getRepository` / `saveMany` / `removeMany` / `mutations` 四个
 * v1 无实现的必选成员（默认理由），以及 `version()` 这种「装了对应 handler 才有」的成员
 * （由 `reason` 说明差别）。静默返回空数组 / `undefined` 会让调用方以为操作成功了。
 *
 * `reason` 可覆盖是必要的：`version` 的默认理由「v1 只支持 QueryCache」是错的——
 * 配上 `onVersion` 它就能工作，把接入方指向错误的修复方向比不解释更费时间。
 */
export class HttpUnsupportedOperationError extends HttpAdapterError {
  constructor(
    readonly operation: string,
    readonly reason = 'v1 supports SyncType.QueryCache only'
  ) {
    super(`HTTP adapter does not support "${operation}": ${reason}`, 'UNSUPPORTED_OPERATION');
    this.name = 'HttpUnsupportedOperationError';
    Object.setPrototypeOf(this, HttpUnsupportedOperationError.prototype);
  }
}

/**
 * handler 的 `parse` 返回了不合契约的形态。
 *
 * @remarks
 * handler 是接入方写的代码，本包无法在类型层面担保它的运行时返回值。让一个字符串或
 * `null` 顺着流下去，最终会以「这一页没有行」的面目出现——又是一次静默截断。
 * 在解析出口就拦住，错误里带上是哪个 handler、拿到了什么。
 */
export class HttpHandlerContractError extends HttpAdapterError {
  constructor(
    readonly handler: string,
    readonly entityName: string,
    detail: string
  ) {
    super(`${handler} handler for "${entityName}" returned an unexpected shape: ${detail}`, 'HANDLER_CONTRACT');
    this.name = 'HttpHandlerContractError';
    Object.setPrototypeOf(this, HttpHandlerContractError.prototype);
  }
}

/** 翻页 fail-fast 的四种成因（US-212 AC#7）。 */
export type HttpPaginationFailure =
  /** 同一次查询中途换了返回形态（数组 ↔ `{ rows, nextPageToken }` 对象） */
  | 'shape_switch'
  /** `nextPageToken` 与上一页相同，再翻就是死循环 */
  | 'page_token_not_advancing'
  /** 连续空页达到 `maxEmptyPages`，远端在空转 */
  | 'empty_page_limit'
  /** 总页数超过 `maxPages` */
  | 'max_pages';

/**
 * 翻页过程中检测到退化的 handler / 远端（US-212 AC#7）。
 *
 * @remarks
 * 四种成因共用一个类、由 {@link HttpPaginationError.reason} 区分——它们是同一类故障
 * （翻页无法安全终止）的不同触发点，拆成四个类只会让 `catch` 侧多写三个 `instanceof`。
 * AC#7 要求的「各自抛可区分的错误」由 `reason` 满足，且四条各有独立用例。
 *
 * **任何一种都不得返回已拿到的部分结果**——那就是把静默截断搬进了客户端，
 * 正是本包要防的假孤儿。
 */
export class HttpPaginationError extends HttpAdapterError {
  constructor(
    readonly reason: HttpPaginationFailure,
    message: string
  ) {
    super(message, 'PAGINATION_ERROR');
    this.name = 'HttpPaginationError';
    Object.setPrototypeOf(this, HttpPaginationError.prototype);
  }
}

/**
 * 远端返回的 metadata 不合契约（US-212 AC#14）。
 *
 * @remarks
 * 覆盖两类：缺 `id` / `updatedAt` 字段，以及 `updatedAt` 不是合法 ISO 8601 时间串。
 * 后者**不能靠类型检查拦住**——不规范的字符串照样是 `string`，`diffMetadata` 照常运行，
 * 错的只是结论（解析不出时间点就无法判断新旧，缓存卡死或无谓重拉）。
 *
 * `create` / `update` 回执与 `findByIds` 行上的 `updatedAt` 过同一道门禁，不合契约时同样抛本类。
 */
export class HttpInvalidMetadataError extends HttpAdapterError {
  constructor(
    readonly entityName: string,
    readonly detail: string
  ) {
    super(`HTTP adapter received invalid metadata for "${entityName}": ${detail}`, 'INVALID_METADATA');
    this.name = 'HttpInvalidMetadataError';
    Object.setPrototypeOf(this, HttpInvalidMetadataError.prototype);
  }
}

/**
 * 适配器已断开：请求被 `disconnect()` 取消，或断开后仍调用 duck（US-212 AC#24、#34）。
 *
 * @remarks
 * **必须与超时可区分。** 超时抛 core 的 `NetworkOfflineError`（`isNetworkError` 判 `true`，
 * 可降级到缓存）；主动断开抛本类（判 `false`，**不得**降级——「取消」静默变成「返回缓存」
 * 是 core 的 `NETWORK_ERROR_NAMES` 特意排除 `AbortError` 要防的事）。
 *
 * 本类既不叫 `NetworkError`/`TimeoutError`，也不带数字 `status`，因此 `isNetworkError`
 * 五条判据一条不中，稳定判 `false`。
 */
export class HttpDisconnectedError extends HttpAdapterError {
  constructor(readonly operation: string) {
    super(`HTTP adapter is disconnected; "${operation}" was cancelled or rejected`, 'DISCONNECTED');
    this.name = 'HttpDisconnectedError';
    Object.setPrototypeOf(this, HttpDisconnectedError.prototype);
  }
}

/**
 * 响应状态是 2xx，但响应体不是合法 JSON（US-212 AC#12）。
 *
 * @remarks
 * 真实形态：代理或网关返回 `200` + HTML 错误页。裸 `SyntaxError` 冒到调用方那里
 * 既没有 URL 也没有状态码，只能靠猜。
 *
 * 与 {@link HttpResponseError} 一样**带数字 `status`**：请求确实拿到了响应，
 * 连接是通的，`isNetworkError` 判 `false`，不该降级到缓存。
 */
export class HttpInvalidResponseError extends HttpAdapterError {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly detail: string
  ) {
    super(`HTTP ${status} from ${url} returned a non-JSON body: ${detail}`, 'INVALID_RESPONSE');
    this.name = 'HttpInvalidResponseError';
    Object.setPrototypeOf(this, HttpInvalidResponseError.prototype);
  }
}

/** 请求还没发出去就构造失败的四种成因 */
export type HttpRequestBuildFailure =
  /** `JSON.stringify` 拒绝序列化请求体（bigint、循环引用等） */
  | 'body'
  /** 要拼进路径的主键不是非空字符串 */
  | 'id'
  /** auth hook 或静态配置给出了非法的 header 名 / 值 */
  | 'headers'
  /** 方法与请求体不相容：`GET` / `HEAD` 按 fetch 规范不得携带 body */
  | 'method'
  /** `baseUrl` 与路径拼不出一个可解析的 URL */
  | 'url';

/**
 * 请求在**发出之前**就构造失败（US-212 AC#12 / #34）。
 *
 * @remarks
 * 存在的唯一理由是把「本地数据/配置有问题」从「网络断了」里摘出来。
 * `JSON.stringify` 遇 bigint 抛的是 `TypeError`，与 `fetch` 传输失败抛的**完全同型**；
 * 若让它落进 `classify()`，就会被包成 `NetworkOfflineError`，
 * 进而被 `offlineFallback` 静默换成陈旧缓存——脏数据与配置 bug 从此永远浮不出来。
 *
 * 五种成因共用一个类、由 {@link HttpRequestBuildError.reason} 区分，理由同
 * {@link HttpPaginationError}：调用侧的处置一致（修本地，别重试），
 * 拆成五个类只会让 catch 侧多写四个 `instanceof`。
 *
 * `method` 与 `url` 两条针对的是**同一个陷阱的另外两个入口**：`fetch` 对
 * 「`GET` 带 body」与「URL 解析不了」抛的都是裸 `TypeError`，与传输失败同型，
 * 落进 `classify()` 后同样会变成一次静默的缓存降级。它们不是理论边界——
 * 把 `onFetchMetadata` 的方法覆盖成 `GET`（它恒带 body）就能走到第一条。
 *
 * `id` 那一条是**数据**问题而不是配置问题，这正是它不归 {@link HttpConfigError} 的理由：
 * 主键为空时 `PUT /Recipe/` 会被不少路由框架读成集合端点，一次更新静默变成一次批量写；
 * 而没有任何配置项改了能修好它，报成配置错误只会把排查方向指向一个不存在的选项。
 *
 * **不带 `status`**，但也**不是**网络错误：`isNetworkError` 的 5 条判据一条都不命中，
 * 于是既不会被降级回退，也不会被误报成远端故障。
 */
export class HttpRequestBuildError extends HttpAdapterError {
  constructor(
    readonly reason: HttpRequestBuildFailure,
    readonly operation: string,
    detail: string
  ) {
    super(`HTTP request for "${operation}" could not be built (${reason}): ${detail}`, 'REQUEST_BUILD_ERROR');
    this.name = 'HttpRequestBuildError';
    Object.setPrototypeOf(this, HttpRequestBuildError.prototype);
  }
}

/**
 * 远端返回了非 2xx 响应（US-212 AC#12）。
 *
 * @remarks
 * **必须带数字 `status`**：`isNetworkError` 的第 2 条判据「拿到了状态码就说明连接是通的」
 * 一命中即判非网络错误，401 / 409 / 422 于是自动不会被 `offlineFallback` 吞成缓存命中。
 * 反过来说——传输失败抛出的错误**绝不能**带 `status`，那会把分类结果原地抵消。
 */
export class HttpResponseError extends HttpAdapterError {
  constructor(
    readonly status: number,
    readonly url: string,
    readonly body?: string
  ) {
    super(`HTTP ${status} from ${url}`, 'HTTP_RESPONSE_ERROR');
    this.name = 'HttpResponseError';
    Object.setPrototypeOf(this, HttpResponseError.prototype);
  }
}

/** 各错误码的 HTTP 状态：请求不合规 409、来源未获授权 403、没有这个接口 404、暂时不可用 503。 */
const statuses = { invalid: 409, forbidden: 403, not_found: 404, unavailable: 503 } as const;

/** 商城服务的错误码。 */
export type ShopErrorCode = keyof typeof statuses;

/** 回给客户端的已知错误：错误码、中文消息，暂时不可用时带建议的重试等待（秒）。别的错误一律按内部错误答复并上报。 */
export class ShopError extends Error {
  constructor(
    readonly code: ShopErrorCode,
    message: string,
    readonly details: { readonly retryAfter?: number } = {}
  ) {
    super(message);
    this.name = 'ShopError';
  }
}

/**
 * 断言条件成立，否则抛出 {@link ShopError}。
 *
 * @param condition - 要成立的条件
 * @param code - 不成立时的错误码
 * @param message - 不成立时的消息
 */
export function demand(condition: unknown, code: ShopErrorCode, message: string): asserts condition {
  if (!condition) throw new ShopError(code, message);
}

/**
 * 每个响应都带的头：不缓存、JSON、禁止内容嗅探。
 *
 * @returns 一份新的响应头
 */
export function baseHeaders(): Headers {
  return new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff'
  });
}

/**
 * 把错误转成响应：已知错误按错误码给出状态与原消息，其余一律 500 `internal`，不透露内部细节。暂时不可用的带 `Retry-After`。
 *
 * @param error - 处理途中抛出的错误
 * @param headers - 已经定下的响应头（例如跨源许可），默认只有每个响应都带的
 * @returns 响应，内容是 `{ error, message, details }`
 */
export function errorResponse(error: unknown, headers: Headers = baseHeaders()): Response {
  if (!(error instanceof ShopError)) {
    const body = { error: 'internal', message: '服务暂时不可用，请稍后按原请求重试', details: {} };
    return new Response(JSON.stringify(body), { status: 500, headers });
  }
  const { code, message, details } = error;
  if (details.retryAfter !== undefined) headers.set('Retry-After', String(details.retryAfter));
  return new Response(JSON.stringify({ error: code, message, details }), { status: statuses[code], headers });
}

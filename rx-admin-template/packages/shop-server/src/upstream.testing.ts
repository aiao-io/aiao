/** 公开目录的远端身份。 */
export const backendId = '8b0f4cbe-5d1c-4c35-9a1e-6a9b6e1a0001';

/** 批读答回来的快照页，水位 42。 */
export const page = {
  namespace: 'public',
  entity: 'PublishedCatalogItem',
  bucket: 'public',
  kind: 'snapshot',
  point: 42,
  rows: [{ id: 'p1', name: '台灯', rx_bucket: 'public' }],
  hasMore: false
};

/** 一次批读的回答，只含这一页。 */
export const exchange = (snapshot: Record<string, unknown> = page) => ({
  backendId,
  subject: null,
  buckets: ['public'],
  pages: [snapshot]
});

/** 一切正常时 PostgREST 三个函数的回答。 */
export const healthy: Record<string, unknown> = {
  rx_backend_id: backendId,
  rx_bucket_snapshot_point: 42,
  rx_sync_exchange: exchange()
};

/** 服务的公开配置：环境变量名与协作服务相同。 */
export const environment = {
  SUPABASE_URL: 'http://kong.internal:8000',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  ADMIN_ALLOWED_ORIGINS: 'https://product.example, https://shop.example',
  ADMIN_RELEASE: 'r1'
};

/** 上游按这个状态码答（出错）。 */
export class Upstream {
  constructor(readonly status: number) {}
}

/** 上游一直不答，直到这次请求被它自己的 `signal` 中止；没有带 `signal` 的请求就一直等着。 */
export const silent = Symbol('silent');
const untilAborted = (signal?: AbortSignal | null) =>
  new Promise<never>((_resolve, reject) =>
    signal?.addEventListener('abort', () => reject(signal.reason as Error), { once: true })
  );

/** 发给上游的一次调用。 */
export interface Call {
  origin: string;
  name: string;
  method?: string;
  /** 全部请求头，名字小写。 */
  headers: Record<string, string>;
  /** 带了 `signal`：上游卡住时会中止。 */
  abortable: boolean;
  body: unknown;
}

/**
 * 假的 PostgREST：记下每次调用，按函数名作答。答案可以是内容、上游的状态码（{@link Upstream}）、抛出的错误（连不上）或一直不答
 * （{@link silent}）；没给答案的函数答 404。
 *
 * @param answers - 各函数的回答
 */
export function postgrest(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const name = url.pathname.replace('/rest/v1/rpc/', '');
    calls.push({
      origin: url.origin,
      name,
      method: init?.method,
      headers: Object.fromEntries(new Headers(init?.headers)),
      abortable: init?.signal instanceof AbortSignal,
      body: JSON.parse(String(init?.body ?? '{}'))
    });
    const answer = answers[name];
    if (answer === silent) return untilAborted(init?.signal);
    if (answer instanceof Error) throw answer;
    if (answer instanceof Upstream) return new Response('{}', { status: answer.status });
    if (answer === undefined) return new Response('{}', { status: 404 });
    return Response.json(answer);
  };
  return { calls, fetch };
}

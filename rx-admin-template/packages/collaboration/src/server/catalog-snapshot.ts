import { CollaborationError, demand } from '../model.js';

/**
 * @fileoverview 公开目录的版本清单与按版本共享的快照（US-248，Storefront 计划 P8）
 *
 * @remarks
 * 访客库启用了公开分区的批读（`bucketExchange: 'public'`），平台适配器先看这里的清单：本机已读到清单的水位就不发请求，
 * 本机还没有快照就按版本取这里的快照。两者都以公开密钥经 PostgREST 读，与访客自己读到的完全相同（行级安全、列权限照常），
 * 命令入口不碰服务端密钥。清单交给共享缓存（CDN）存 {@link MANIFEST_SHARED_MAX_AGE} 秒，浏览器每次重新验证；快照按版本缓存，
 * 浏览器长期、共享缓存 {@link SNAPSHOT_SHARED_MAX_AGE} 秒。
 */

/** 公开目录的实体：只有它在公开分区 */
const CATALOG = { namespace: 'public', entity: 'PublishedCatalogItem', bucket: 'public' } as const;

/** 清单里这个实体的键（`namespace:entity`） */
export const CATALOG_KEY = `${CATALOG.namespace}:${CATALOG.entity}`;

/**
 * 清单在共享缓存里存多久（秒）
 *
 * @remarks
 * 负责人 2026-12-16 定：新上架与改价最多晚 30 秒才被访客看到（加上访客自己的定时，最晚约 90 秒）。浏览器不另外缓存。
 */
export const MANIFEST_SHARED_MAX_AGE = 30;

/**
 * 某个版本的快照在共享缓存里存多久（秒）
 *
 * @remarks
 * 同一个版本的内容不会变，浏览器可以一直用；共享缓存只存 1 小时：商品下架之后，旧版本的快照地址在 CDN 上最多还能取到这么久。
 * 访客只按清单里的版本取快照，清单最多陈旧 {@link MANIFEST_SHARED_MAX_AGE} 秒，所以 1 小时之内同一个版本的请求都落在缓存上。
 */
export const SNAPSHOT_SHARED_MAX_AGE = 3600;

/** 快照首页最多几行：与平台批读的上限相同，超出的部分由访客库照常续页 */
const SNAPSHOT_LIMIT = 1000;

/** 读公开目录用的配置：入口访问 Supabase 的地址（不是下发给浏览器的那个）与公开密钥 */
export interface CatalogConfig {
  readonly supabaseUrl: string;
  readonly supabaseKey: string;
  /** 发请求；不给时用全局的 `fetch`（测试注入） */
  readonly fetch?: typeof globalThis.fetch;
}

/** 清单：生成时远端的身份，与公开目录在公开分区的日志水位 */
export interface CatalogManifest {
  readonly backendId: string;
  readonly versions: Readonly<Record<string, number>>;
}

/** 共享快照：生成时远端的身份、快照读到的水位与批读的快照页 */
export interface CatalogSnapshot {
  readonly backendId: string;
  readonly version: number;
  readonly page: Record<string, unknown>;
}

/** PostgREST 读不到时的错误：暂时不可用（503），客户端稍后重试 */
const unreachable = (): never => {
  throw new CollaborationError('unavailable', '公开目录暂时读不到，请稍后重试', { retryAfter: 1 });
};

/** 一次 PostgREST 调用最多等多久（毫秒）：清单在访客每一轮的路径上，上游卡住时按暂时不可用答复，不让入口陪着挂起 */
const UPSTREAM_TIMEOUT_MS = 10_000;

/**
 * 以公开密钥调一个 PostgREST 函数
 *
 * @throws CollaborationError `unavailable`：连不上、超时、上游 5xx 或 429
 * @throws Error 上游答了别的非 2xx（公开密钥不对、函数没部署）：配置问题，按内部错误交给错误上报，不让访客反复重试掩盖它
 */
async function anonRpc(config: CatalogConfig, name: string, body: Record<string, unknown>): Promise<unknown> {
  const response = await (config.fetch ?? fetch)(`${config.supabaseUrl}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: {
      apikey: config.supabaseKey,
      Authorization: `Bearer ${config.supabaseKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS)
  }).catch(unreachable);
  if (response.status >= 500 || response.status === 429) return unreachable();
  if (!response.ok) throw new Error(`Public catalog: PostgREST ${name} answered ${response.status}`);
  return response.json();
}

/**
 * 公开目录的版本清单
 *
 * @throws CollaborationError `unavailable`：PostgREST 答不上来或答的形状不对
 */
export async function catalogManifest(config: CatalogConfig): Promise<CatalogManifest> {
  // 两次读互不依赖，同时发：清单在访客每一轮的路径上（没有共享缓存时每次都到这里），少一次往返。
  // 两次之间远端被重建时清单可能把旧身份配上新水位：它只是缓存过的提示，最多陈旧一个缓存周期，对不上的照常由批读报出来
  const [backendId, point] = await Promise.all([
    anonRpc(config, 'rx_backend_id', {}),
    anonRpc(config, 'rx_bucket_snapshot_point', {
      p_namespace: CATALOG.namespace,
      p_entity: CATALOG.entity,
      p_bucket: CATALOG.bucket,
      p_branch_ids: ['main']
    })
  ]);
  if (typeof backendId !== 'string' || !backendId || typeof point !== 'number' || !Number.isSafeInteger(point))
    return unreachable();
  return { backendId, versions: { [CATALOG_KEY]: point } };
}

/** 快照请求：清单里的远端身份与版本，以及访客库每页读多少行（快照首页按它读，适配器按它校验） */
export interface CatalogSnapshotRequest {
  readonly backendId: string;
  readonly version: number;
  readonly limit: number;
}

/**
 * 公开目录现在的快照首页
 *
 * @remarks
 * 只发一次批读，带着请求里的远端身份：远端已经换了身份时批读只回身份、不读，这里报 `invalid`（客户端的清单是旧远端的）。
 * 交回的是现在的快照，版本可以比请求的新（清单陈旧的那段时间里又发布过）。
 *
 * @throws CollaborationError `invalid`：请求里的远端身份不是现在的；`unavailable`：PostgREST 答不上来或答的不是快照
 */
export async function catalogSnapshot(
  config: CatalogConfig,
  request: CatalogSnapshotRequest
): Promise<CatalogSnapshot> {
  const exchange = (await anonRpc(config, 'rx_sync_exchange', {
    p_backend_id: request.backendId,
    p_requests: [{ ...CATALOG, cursor: null }],
    p_limit: request.limit
  })) as { backendId?: unknown; pages?: unknown } | null;
  demand(exchange?.pages !== undefined || exchange?.backendId === request.backendId, 'invalid', '快照的远端身份不对');
  const page = snapshotPage(exchange, request.backendId);
  return { backendId: request.backendId, version: page['point'] as number, page };
}

/** 批读答回来的那一页：远端身份对得上、是公开目录的快照页 */
function snapshotPage(
  exchange: { backendId?: unknown; pages?: unknown } | null,
  backendId: string
): Record<string, unknown> {
  const page =
    Array.isArray(exchange?.pages) && exchange.pages.length === 1 ?
      (exchange.pages[0] as Record<string, unknown>)
    : null;
  if (
    exchange?.backendId !== backendId ||
    !page ||
    page['kind'] !== 'snapshot' ||
    page['namespace'] !== CATALOG.namespace ||
    page['entity'] !== CATALOG.entity ||
    typeof page['point'] !== 'number'
  )
    return unreachable();
  return page;
}

/** 快照地址里认的参数：只有这三个，别的参数会让共享缓存的键各不相同 */
const SNAPSHOT_PARAMS = new Set(['backend', 'version', 'limit']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DECIMAL = /^(0|[1-9][0-9]{0,15})$/;

/**
 * 快照地址里的请求：`backend`（小写 UUID）、`version`（非负整数，十进制规范写法）、`limit`（1～1000），不带别的参数
 *
 * @throws CollaborationError `invalid`：缺参数、多参数、写法不规范或超出范围
 */
export function snapshotRequestOf(params: URLSearchParams): CatalogSnapshotRequest {
  const keys = [...params.keys()];
  const backendId = params.get('backend') ?? '';
  const version = params.get('version') ?? '';
  const limit = params.get('limit') ?? '';
  demand(
    keys.length === SNAPSHOT_PARAMS.size &&
      keys.every(key => SNAPSHOT_PARAMS.has(key)) &&
      UUID.test(backendId) &&
      DECIMAL.test(version) &&
      Number.isSafeInteger(Number(version)) &&
      DECIMAL.test(limit) &&
      Number(limit) >= 1 &&
      Number(limit) <= SNAPSHOT_LIMIT,
    'invalid',
    '快照的版本不对'
  );
  return { backendId, version: Number(version), limit: Number(limit) };
}

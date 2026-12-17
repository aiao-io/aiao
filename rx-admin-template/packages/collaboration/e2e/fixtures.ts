import { test } from '@playwright/test';

/**
 * 夹具服务的地址：由 `playwright.config.ts` 按测试目标设好——本机拓扑是 `browser-server.mjs` 的 8309，
 * 已部署目标（ADMIN-US-217 AC#5）是 `deployed-fixtures.mjs` 监听的 `ADMIN_E2E_FIXTURES_PORT`。不经那份配置运行时直接报错。
 */
function fixturesUrl(): string {
  const value = process.env['ADMIN_E2E_FIXTURES'];
  if (!value) throw new Error('ADMIN_E2E_FIXTURES is not set: run the specs through playwright.config.ts');
  return value;
}
export const fixtures = fixturesUrl();

/** 五个角色（计划「角色与显隐」）：管理员、合并者、编辑者、审核者、只读成员。 */
export type Role = 'admin' | 'merger' | 'editor' | 'reviewer' | 'viewer';
/** 角色夹具里的工作台（服务端的一个工作区）。 */
export interface RoleSpace {
  teamId: string;
  appId: string;
  name: string;
}
/** 主干保护（C12）：需要审核（一个审核阶段，初始化的默认策略）或无需审核（零个审批阶段）。 */
export type Protection = 'review' | 'none';
/** 角色夹具（`/__roles`，ADMIN-US-225，D-25 改写）：五个角色账号与一个工作台，五个账号都是它的有效成员。 */
export interface RoleFixture {
  accounts: Record<Role, { id: string; email: string; otp: string }>;
  /** 追加的账号：不属于任何工作台（新账号、非成员与邮箱不匹配的受邀人）。 */
  extra: { id: string; email: string; otp: string }[];
  /** 一个部署一个工作台：五个账号进入的都是它。 */
  workbench: RoleSpace;
  /** 工作台的初始主干保护；两种进入主干的流程靠切换主干保护覆盖，不再靠两个空间。 */
  protection: Protection;
  /** 各角色的权限组合（角色预设）。 */
  permissions: Record<Role, string[]>;
  supabaseUrl: string;
  supabaseKey: string;
}
/** 向夹具服务要一组角色夹具，可按需追加 `extra` 个不属于任何工作台的账号，`protection` 选初始主干保护（默认需要审核）。 */
export async function roleFixture(
  request: {
    get(
      url: string,
      options?: { timeout?: number }
    ): Promise<{ ok(): boolean; status(): number; json(): Promise<unknown> }>;
  },
  extra = 0,
  protection: Protection = 'review',
  schema: 'current' | 'older' = 'current',
  /**
   * 这个工作台成为栈上部署的那一个（商品只发布它的，用户下的订单落进它，ADMIN-US-282、ADMIN-US-286）。只有本机一次性栈提供：
   * 已部署目标上夹具拒绝，不接管真实部署的工作台，三端用例里用到它的带 `@local-fixture`（用户端的项目本来只在本机拓扑）。整个栈只有
   * 一个部署的工作台，同一轮里的用例必须串行（单个 worker），否则后建的会抢走先建的；夹具服务另以咨询锁挡住同一个栈上的另一轮用例。
   */
  deployed = false
): Promise<RoleFixture> {
  if (deployed && test.info().config.workers !== 1)
    throw new Error('Specs that take over the deployed workbench must run with a single worker (workers: 1)');
  // 五个账号、一个工作台与四次邀请和接受是一串串行的命令，整轮负载下会超过请求的默认时限
  const response = await request.get(
    `${fixtures}/__roles?extra=${extra}&protection=${protection}&schema=${schema}${deployed ? '&deployed=1' : ''}`,
    {
      timeout: 60_000
    }
  );
  if (!response.ok()) throw new Error(`Role fixture failed: ${response.status()}`);
  return (await response.json()) as RoleFixture;
}

/**
 * 部署方登记数据模式（`/__schema-register`，ADMIN-US-246 AC#6、AC#7）：与发布流水线第 4 步同一个入口，执行者是部署身份。`current` 是产品
 * 清单本身（落后一个编号的工作台升上来），`newer` 比产品清单多一个实体、编号加一（工作台领先页面上的应用）。
 */
export async function registerSchema(
  request: { get(url: string, options?: { timeout?: number }): Promise<{ ok(): boolean; status(): number }> },
  workbench: RoleSpace,
  schema: 'current' | 'newer'
): Promise<void> {
  const query = new URLSearchParams({ teamId: workbench.teamId, appId: workbench.appId, schema });
  const response = await request.get(`${fixtures}/__schema-register?${query.toString()}`, { timeout: 60_000 });
  if (!response.ok()) throw new Error(`Schema register failed: ${response.status()}`);
}

/**
 * 部署方设置配额（`/__set-quota`，ADMIN-US-248）：与部署命令 `--set-quota` 同一个入口，执行者是部署身份。`null` 的一项不覆盖（取部署级默认值）。
 */
export async function setQuota(
  request: { get(url: string, options?: { timeout?: number }): Promise<{ ok(): boolean; status(): number }> },
  workbench: RoleSpace,
  quota: { versions: number | null; storage: number | null }
): Promise<void> {
  const query = new URLSearchParams({
    teamId: workbench.teamId,
    appId: workbench.appId,
    versions: quota.versions === null ? '' : String(quota.versions),
    storage: quota.storage === null ? '' : String(quota.storage)
  });
  const response = await request.get(`${fixtures}/__set-quota?${query.toString()}`, { timeout: 60_000 });
  if (!response.ok()) throw new Error(`Set quota failed: ${response.status()}`);
}

/** 夹具写入的一张用户订单（ADMIN-US-287）。 */
export interface CustomerOrderFixture {
  id: string;
  number: string;
  amount: number;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  note?: string;
  /** 下单人：一个真实账号（角色夹具的 `extra`，不是工作台成员） */
  customerId: string;
  /** 下单人的脱敏邮箱 */
  customerEmail: string;
  items: { id: string; name: string; unitPrice: number; quantity: number }[];
}

/**
 * 以服务端身份写入用户下的订单（`/__customer-orders`，ADMIN-US-287 的夹具）：管理端的订单命令不接受来源与下单人，用户端的下单命令归
 * ADMIN-US-286，用例借它造出带下单人的订单。只有本机隔离栈提供。
 */
export async function customerOrders(
  request: { get(url: string, options?: { timeout?: number }): Promise<{ ok(): boolean; status(): number }> },
  workbench: RoleSpace,
  orders: readonly CustomerOrderFixture[]
): Promise<void> {
  const query = new URLSearchParams({
    teamId: workbench.teamId,
    appId: workbench.appId,
    orders: JSON.stringify(orders)
  });
  const response = await request.get(`${fixtures}/__customer-orders?${query.toString()}`, { timeout: 60_000 });
  if (!response.ok()) throw new Error(`Customer orders failed: ${response.status()}`);
}

/** 订单命令的上限（ADMIN-US-284 AC#23）：一张订单至多几条订单项、单行数量的上限。 */
export interface OrderLimits {
  items?: number;
  quantity?: number;
}

/**
 * 调整订单命令的上限（`/__order-limits`，ADMIN-US-284 AC#23 的夹具）：没给的一项取默认值，不给参数即恢复默认（一张订单至多 20 条订单项、
 * 单行数量至多 999）。整个栈共用一份，调低的用例在 `finally` 里恢复默认。只有本机隔离栈提供。
 */
export async function orderLimits(
  request: { get(url: string, options?: { timeout?: number }): Promise<{ ok(): boolean; status(): number }> },
  limits: OrderLimits = {}
): Promise<void> {
  const query = new URLSearchParams(
    Object.entries(limits).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]]))
  );
  const response = await request.get(`${fixtures}/__order-limits?${query.toString()}`, { timeout: 60_000 });
  if (!response.ok()) throw new Error(`Order limits failed: ${response.status()}`);
}

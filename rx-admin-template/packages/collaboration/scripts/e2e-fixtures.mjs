import { randomUUID } from 'node:crypto';
import { rolePresets } from '../../../scripts/dev/accounts.mjs';

/**
 * 三端协作 E2E 的测试夹具（两种目标共用）：建测试账号与工作区、签发验证码，结束时删掉本轮建的全部行与账号。
 * - 本机隔离栈（`browser-server.mjs`）：命令入口由测试服务自己起；
 * - 已部署目标（`deployed-fixtures.mjs`，ADMIN-US-217 AC#5）：命令入口与三端都是部署出来的，夹具只经部署栈的管理接口
 *   （Auth 管理接口用 service key）与初始化步骤（迁移所有者的连接）准备数据，service key 与所有者连接只在测试侧。
 * 成员与邀请（ADMIN-US-290 阶段 M）与页面同一条写路径：经栈的 PostgREST，以账号本人的令牌调平台的 `rx_team_*` RPC（{@link fixtureService} 的
 * `rpc`），邀请的令牌由服务端生成、只在邀请的响应里出现一次，交给用例的就是它。
 * 两种目标的差别只在 `accessToken`：隔离栈按它的 HS256 共享密钥签令牌，已部署目标以真实的验证码登录取令牌（ES256）。
 */

/** 本轮建过的团队的全部行，按外键从叶到根删除（归档表也指向治理行，必须先于它删除）。 */
export const workspaceTables = [
  'public.admin_changes',
  'public.admin_audit',
  'admin_private.audit_archive',
  'public.admin_workspace_versions',
  'public.admin_shared',
  'admin_private.record_keys',
  'public.shared_records',
  'admin_private.comments',
  'admin_private.notifications',
  'admin_private.threads',
  'admin_private.reviews',
  // 接替比对（ADMIN-US-257，202612070257）指向治理行
  'admin_private.task_comparisons',
  'admin_private.candidates',
  'admin_private.prs',
  'admin_private.refs',
  'admin_private.tasks',
  'admin_private.commit_changes',
  'admin_private.commits',
  'admin_private.operations',
  'admin_private.policies',
  'admin_private.schemas',
  // 成员的分支用量（ADMIN-US-290 阶段 M）；成员与邀请在平台的 rx_team 表里，删最后一个工作区时由 team_cleanup() 随团队行一起删
  'admin_private.member_usage',
  'admin_private.workspaces'
];

/**
 * 建一个夹具服务。
 * @param {object} options
 * @param {import('@supabase/supabase-js').SupabaseClient} options.auth service key 的 Supabase 客户端（只用 Auth 管理接口）
 * @param {{ initialize(input: object): Promise<unknown>, registerSchema(input: object): Promise<unknown>, setQuota(input: object): Promise<unknown> }} options.repository
 *   以迁移所有者连接的仓储（初始化工作区；部署方登记数据模式，ADMIN-US-246；部署方设置配额，ADMIN-US-248）
 * @param {unknown} options.schema 产品的数据模式清单
 * @param {string} options.supabaseUrl 浏览器使用的 Supabase 地址（夹具也经它的 PostgREST 调成员与邀请 RPC）
 * @param {string} options.supabaseKey 公开 anon key
 * @param {(account: { id: string, email: string }) => Promise<string>} options.accessToken 取一个已登录用户的 access token
 * @param {(workspace: { teamId: string, appId: string }, commitId: string, source: string) => Promise<void>} [options.legacyMerge]
 *   把一个压缩合并版本改写成升级前的双父合并版本（ADMIN-US-275 AC#6，只有本机隔离栈提供；已部署目标不提供，路由返回 404）
 * @param {(workspace: { teamId: string, appId: string }, orders: object[]) => Promise<void>} [options.customerOrders]
 *   以服务端身份写入用户下的订单（ADMIN-US-287 的夹具：来源是用户、带下单人与脱敏邮箱，只有本机隔离栈提供；用户端的下单命令归 ADMIN-US-286）
 * @param {StorefrontStack} [options.storefront] 用户端用例（ADMIN-US-283、285、286）以迁移所有者身份准备与核对的数据（只有本机隔离栈提供）
 * @param {(limits: { items: number, quantity: number }) => Promise<void>} [options.orderLimits]
 *   调整订单命令的上限（`admin_private.order_limits`，ADMIN-US-284 AC#23 的夹具：整个栈共用一份，只有本机隔离栈提供）
 * @param {(workspace: { teamId: string, appId: string }, events: object[]) => Promise<void>} [options.legacyAudit]
 *   以服务端身份向热表写入升级前形状的审计行并执行迁移的存量清除（ADMIN-US-259 AC#1、AC#4、AC#9 的旧行，同样只有本机隔离栈提供）
 * @param {import('pg').Pool} [options.deployedTakeover] 接管栈上部署的那一个工作台（`/__roles?deployed=1`）用的迁移所有者连接池：
 *   只有本机隔离栈提供；已部署目标不提供，`?deployed=1` 被拒，用例不接管真实部署的工作台
 * @param {() => Promise<string>} [options.teamId] 新团队的标识；不给时是随机 UUID。已部署目标给出排在部署的工作台之后的标识
 *   （{@link teamAfterDeployed}）
 */
/**
 * 用户端用例的数据夹具（本机隔离栈以迁移所有者连接实现，见 `browser-server.mjs`）：
 * - `product`：在一个工作台的主干上写入或删除一条商品，等同于一次合并的结果（发布触发器随之更新公开投影）；用户端的用例不经管理端的界面上架，
 *   管理端的合并与发布在 ADMIN-US-282 的用例里验；
 * - `limits`：调整购物车与下单的上限（整个栈共用一份，用例结束时恢复默认）；
 * - `cart` / `orders`：读某个账号在服务端的购物车行与订单副本，核对「片刻之后服务端与页面一致」。
 * @typedef {object} StorefrontStack
 * @property {(workspace: { teamId: string, appId: string }, id: string, fields: Record<string, unknown> | null) => Promise<void>} product
 * @property {(limits: { cartRows: number, cartQuantity: number, cartRate: number, pending: number, daily: number }) => Promise<void>} limits
 * @property {(userId: string) => Promise<object[]>} cart
 * @property {(userId: string) => Promise<object[]>} orders
 * @property {(email: string) => Promise<{ id: string } | null>} account 某个邮箱在认证服务里的账号（用户端自己注册的，ADMIN-US-285 AC#1）
 */

/** 购物车与下单的默认上限（迁移 202612130285、202612130286 的默认值）。 */
export const storefrontDefaultLimits = { cartRows: 50, cartQuantity: 999, cartRate: 60, pending: 5, daily: 20 };

/** 订单命令的默认上限（迁移 202612130284 里 `admin_private.order_limits` 的默认值）：一张订单至多几条订单项、单行数量的上限。 */
export const orderDefaultLimits = { items: 20, quantity: 999 };

/**
 * 公开投影（ADMIN-US-282）按差集回到「部署的那一个工作台主干上可见范围为公开的商品」：与迁移 202612130282 末尾的安装即修复是同一组语句
 * （`tests/e2e-fixtures.spec.ts` 逐字核对），本来一致时不写任何东西。接管部署的工作台之后与清理之后各执行一次：发布触发器只跟着
 * 当时排第一的工作台，换了部署的那一个时没有谁让投影跟上。
 */
export const publishedCatalogRepair = [
  `DELETE FROM public.published_catalog_items p
WHERE NOT EXISTS (
  SELECT 1 FROM public.shared_records s, admin_private.deployed_workspace() d
  WHERE s.entity = 'CatalogItem' AND s.team_id = d.team_id AND s.app_id = d.app_id
    AND admin_private.canonical_uuid(s.record_id) AND s.record_id::uuid = p.id
    AND COALESCE(s.fields ->> 'visibility', '') = 'public'
)`,
  `INSERT INTO public.published_catalog_items AS p (id, name, category, price)
SELECT s.record_id::uuid, s.fields ->> 'name', s.fields ->> 'category', (s.fields ->> 'price')::numeric(12, 2)
FROM public.shared_records s, admin_private.deployed_workspace() d
WHERE s.entity = 'CatalogItem' AND s.team_id = d.team_id AND s.app_id = d.app_id
  AND admin_private.canonical_uuid(s.record_id) AND COALESCE(s.fields ->> 'visibility', '') = 'public'
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category, price = EXCLUDED.price
  WHERE (p.name, p.category, p.price) IS DISTINCT FROM (EXCLUDED.name, EXCLUDED.category, EXCLUDED.price)`
];
/** 本轮团队主干上的商品从公开投影撤下（清理时先于删主干记录，见 `removeRows`）。 */
const unpublishTeams = `DELETE FROM public.published_catalog_items p USING public.shared_records s
WHERE s.team_id = ANY($1::text[]) AND s.entity = 'CatalogItem'
  AND admin_private.canonical_uuid(s.record_id) AND s.record_id::uuid = p.id`;
/** 一个栈上同时只有一轮用例接管部署的工作台：会话级咨询锁的键。 */
const takeoverLock = 'admin-e2e-deployed-workbench';

/** 团队标识的上限（ADMIN-US-290 阶段 A：工作区镜像到 `rx_team.teams`，平台约束 `teams_topic_safe` 至多 64 个字符）。 */
const teamIdLimit = 64;
/** 团队标识可用的字符（字母、数字、下划线与连字符），按码点（`COLLATE "C"`）从小到大。 */
const teamIdAlphabet = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';

/**
 * 排在 `first` 之后（按码点）的新团队标识，带 `-e2e-` 与 16 位随机十六进制：放得下时就是 `first` 加这段后缀；`first` 太长、加上后缀
 * 超过 64 个字符时，保留 `first` 的前缀，把前缀之后的那个字符换成码点更大的一个，再接后缀（那个字符已是 `z` 时往前挪一位）。
 * `first` 的前 43 个字符全是 `z` 时没有这样的标识，抛错。
 * @param {string} first 部署的那一个工作台的团队标识（合法的平台团队标识）
 * @returns {string}
 */
function teamIdAfter(first) {
  const suffix = `-e2e-${randomUUID().replaceAll('-', '').slice(0, 16)}`;
  if (first.length + suffix.length <= teamIdLimit) return `${first}${suffix}`;
  for (let at = teamIdLimit - suffix.length - 1; at >= 0; at--) {
    const next = teamIdAlphabet[teamIdAlphabet.indexOf(first[at]) + 1];
    if (next) return `${first.slice(0, at)}${next}${suffix}`;
  }
  throw new Error(`No fixture team id within ${teamIdLimit} characters sorts after the deployed team ${first}`);
}

/**
 * 已部署目标新建团队的标识：按码点排在栈上部署的那一个工作台（按团队标识与应用标识排序的第一个工作区，契约 C12）的团队标识之后，
 * 通常就以它开头（{@link teamIdAfter}）。用例的工作台因此不会变成部署的那一个（商品只发布它的、用户下的订单落进它，ADMIN-US-282、
 * ADMIN-US-286）；标识不超过平台团队标识的 64 个字符（ADMIN-US-290 阶段 A），部署的团队标识再长也建得出工作区。库里还没有工作区时
 * 是随机 UUID。直接按工作区表排序（与 `admin_private.deployed_workspace()` 同一个次序），不依赖 202612130282 之后才有的函数。
 * @param {import('pg').Pool} pool 迁移所有者的连接池
 * @returns {Promise<string>}
 */
export async function teamAfterDeployed(pool) {
  const { rows } = await pool.query(
    'SELECT team_id FROM admin_private.workspaces ORDER BY team_id COLLATE "C", app_id COLLATE "C" LIMIT 1'
  );
  return rows.length ? teamIdAfter(rows[0].team_id) : randomUUID();
}

/**
 * 把一个账号的邮箱改成未验证或已验证（ADMIN-US-280 AC#6、AC#9）：GoTrue 的管理接口不能撤销确认，经迁移所有者直接改认证服务的用户表。
 * 夹具只对本轮建的账号调用它（见 `fixtureService` 的 `emailConfirmed`）。
 * @param {import('pg').Pool} pool 迁移所有者的连接池
 * @returns {(userId: string, confirmed: boolean) => Promise<void>}
 */
export function emailConfirmation(pool) {
  return async (userId, confirmed) => {
    await pool.query('UPDATE auth.users SET email_confirmed_at = CASE WHEN $2 THEN now() END WHERE id = $1', [
      userId,
      confirmed
    ]);
  };
}

export function fixtureService(options) {
  const users = [];
  const teams = [];
  /** 持有接管锁的连接（第一次 `?deployed=1` 时取得，清理时释放）；没有接管过时为 undefined。 */
  let takeover;
  /** 新团队的标识（见 `options.teamId`）。 */
  const newTeamId = () => (options.teamId ? options.teamId() : Promise.resolve(randomUUID()));
  /**
   * 接管栈上部署的那一个工作台之前（`?deployed=1`）：只有本机隔离栈给出接管用的连接，已部署目标拒绝；一个栈上同时只有一轮用例能接管
   * （会话级咨询锁，夹具服务的整个生命周期都持有）。同一轮里的用例由单个 worker 串行（`e2e/fixtures.ts` 的 `roleFixture` 核对）。
   */
  async function takeOver() {
    if (!options.deployedTakeover) throw new Error('Deployed workbench fixture is not available on this stack');
    if (takeover) return takeover;
    const client = await options.deployedTakeover.connect();
    client.on('error', error => console.error(`Deployed workbench lock connection closed: ${error.message}`));
    const { rows } = await client.query('SELECT pg_catalog.pg_try_advisory_lock(pg_catalog.hashtext($1)) AS locked', [
      takeoverLock
    ]);
    if (!rows[0].locked) {
      client.release();
      throw new Error('Another e2e run on this stack holds the deployed workbench');
    }
    takeover = client;
    return client;
  }
  /** 公开投影对齐到当前部署的那一个工作台（{@link publishedCatalogRepair}），一个事务。 */
  async function alignPublished(client) {
    await client.query('BEGIN');
    try {
      for (const sql of publishedCatalogRepair) await client.query(sql);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }
  /**
   * 数据模式夹具（ADMIN-US-246 AC#6、AC#7）：`current` 是产品清单本身；`older` 去掉 planning 两个实体、编号减一（新应用已发布、工作台还没
   * 登记）；`newer` 多一个 planning 实体、编号加一（工作台已登记新数据模式、页面还是旧应用）。浏览器里换不了应用内置的编号，只能让工作台
   * 落后或领先一个编号。
   * @param {string | null} kind
   */
  function schemaOf(kind) {
    const schema = /** @type {{ schemaVersion: number, entities: { namespace: string, entity: string }[] }} */ (
      options.schema
    );
    if (!kind || kind === 'current') return schema;
    if (kind === 'older')
      return {
        ...schema,
        schemaVersion: schema.schemaVersion - 1,
        entities: schema.entities.filter(entity => entity.namespace !== 'planning')
      };
    if (kind !== 'newer') throw new Error(`Fixture schema must be current, older or newer, got ${kind}`);
    const project = schema.entities.find(entity => entity.namespace === 'planning' && entity.entity === 'Project');
    if (!project) throw new Error('Fixture newer schema needs planning/Project');
    return {
      ...schema,
      schemaVersion: schema.schemaVersion + 1,
      entities: [...schema.entities, { ...project, entity: 'Program' }]
    };
  }
  /** 签出一个新的一次性验证码（同一账号的旧验证码随之作废）。 */
  async function newOtp(email) {
    const link = await options.auth.auth.admin.generateLink({ type: 'magiclink', email });
    if (link.error) throw link.error;
    return link.data.properties.email_otp;
  }
  /** 为一个测试账号签出新的验证码，供测试进程自己登录（`/__otp?email=…`）。 */
  async function otp(url) {
    const email = new URL(url, 'http://localhost').searchParams.get('email');
    return { otp: await newOtp(email) };
  }
  /**
   * 一组测试数据：三个已验证邮箱的账号（管理员、审核者、第二审核者），管理员名下的一个工作区（数据模式清单按正式初始化登记）
   * 与发给审核者的一份邀请（经平台的邀请 RPC 发出），另有一个只有管理员的隔离团队；`?sideApp=1` 时再建同一团队下的另一个应用。
   * 验证码最后签出，保证交给测试的都还有效。
   * @param {string} url 请求路径（带查询串）
   */
  async function fixture(url) {
    const suffix = randomUUID();
    const sideApp = new URL(url, 'http://localhost').searchParams.get('sideApp') === '1';
    const accounts = [];
    for (const role of ['admin', 'reviewer', 'second']) {
      const email = `${role}-${suffix}@example.test`;
      const created = await options.auth.auth.admin.createUser({ email, email_confirm: true });
      if (created.error) throw created.error;
      users.push(created.data.user.id);
      accounts.push({ id: created.data.user.id, email, verified: true, otp: '' });
    }
    const [admin, reviewer, secondReviewer] = accounts;
    const teamId = await newTeamId();
    teams.push(teamId);
    const appId = 'assets';
    const name = `团队-${suffix.slice(0, 8)}`;
    await options.repository.initialize({
      teamId,
      appId,
      name,
      bootstrapKey: randomUUID(),
      admin,
      schema: options.schema
    });
    // 邀请经平台的成员与邀请 RPC 发出，与管理员在页面上发邀请走同一条写路径；令牌是服务端返回的那一个
    const invitation = randomUUID();
    const token = await invite(admin, teamId, invitation, reviewer.email, rolePresets.reviewer);
    // 隔离团队的标识排在主工作区之后（`z-` 前缀，C12：账号可见多个工作区时按标识顺序取第一个），管理员进入的工作台稳定是主工作区
    const secondary = { teamId: `z-${randomUUID()}`, appId, name: `隔离团队-${suffix.slice(0, 8)}` };
    teams.push(secondary.teamId);
    await options.repository.initialize({ ...secondary, bootstrapKey: randomUUID(), admin, schema: options.schema });
    // 可选：同一团队下的另一个应用（RLS 矩阵的同团队用例）。成员是团队级的（ADMIN-US-290 阶段 M），团队的成员也是它的成员
    const side = sideApp ? { teamId, appId: 'side-app', name: `旁路应用-${suffix.slice(0, 8)}` } : undefined;
    if (side)
      await options.repository.initialize({ ...side, bootstrapKey: randomUUID(), admin, schema: options.schema });
    for (const account of accounts) account.otp = await newOtp(account.email);
    return {
      ...(side ? { sideApp: { teamId: side.teamId, appId: side.appId } } : {}),
      teamId,
      appId,
      name,
      admin,
      reviewer,
      secondReviewer,
      secondary,
      invitation,
      token,
      supabaseUrl: options.supabaseUrl,
      supabaseKey: options.supabaseKey
    };
  }
  /** 建一个已验证邮箱的测试账号（本轮结束时删除）。 */
  async function createAccount(email) {
    const created = await options.auth.auth.admin.createUser({ email, email_confirm: true });
    if (created.error) throw created.error;
    users.push(created.data.user.id);
    return { id: created.data.user.id, email, verified: true, otp: '' };
  }
  /**
   * 以某个账号经 PostgREST 调一个平台 RPC（与页面同一条写路径：公开 key 加账号本人的令牌），失败时带上函数名、状态码与正文报错。
   * @param {{ id: string, email: string }} account
   * @param {string} fn `public` 里的函数名
   * @param {Record<string, unknown>} args 参数名到取值
   */
  async function rpc(account, fn, args) {
    const response = await fetch(`${options.supabaseUrl}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: {
        apikey: options.supabaseKey,
        authorization: `Bearer ${await options.accessToken(account)}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify(args)
    });
    if (!response.ok) throw new Error(`Fixture ${fn} failed: ${response.status} ${await response.text()}`);
    return response.json();
  }
  /**
   * 管理员经 `rx_team_invite` 发一份新邀请（一小时有效），返回服务端生成的令牌（只在这次响应里出现）。
   * @returns {Promise<string>}
   */
  async function invite(admin, teamId, id, email, permissions) {
    const issued = await rpc(admin, 'rx_team_invite', {
      p_team_id: teamId,
      p_invitation_id: id,
      p_email: email,
      p_permissions: [...permissions],
      p_expires_at: Date.now() + 3600000,
      p_expected_version: 0
    });
    if (typeof issued?.token !== 'string')
      throw new Error(`Fixture rx_team_invite returned no token: ${JSON.stringify(issued)}`);
    return issued.token;
  }
  /**
   * 角色夹具（ADMIN-US-225，D-25 改写）：五个角色账号（管理员、合并者、编辑者、审核者、只读成员，权限取 `scripts/dev/accounts.mjs`
   * 的角色预设）与一个工作台（一个部署一个工作台，C12）。主干保护默认需要审核（初始化的默认策略：一个审核阶段）；
   * `?protection=none` 时为无需审核（可信初始化的初始档，修订 1，ADMIN-US-243 AC#14），两种进入主干的流程靠切换主干保护覆盖，
   * 不再靠两个空间。管理员是初始管理员，其余四个账号经平台的 `rx_team_invite` 与 `rx_team_invitation_accept` 加入（与界面上邀请、接受
   * 同一条写路径，ADMIN-US-290 阶段 M）。`?schema=older` 时工作台按落后一个编号的清单初始化（ADMIN-US-246 AC#6）。`?extra=n` 另建 n 个不属于任何工作台的账号（新账号、非成员与邮箱不匹配的受邀人）。
   * 只用现有入口，不新增服务端命令与迁移；验证码最后签出，保证交给测试的都还有效。
   * @param {string} url 请求路径（带查询串）
   */
  async function roles(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const extraCount = Number(params.get('extra') ?? '0');
    if (!Number.isInteger(extraCount) || extraCount < 0 || extraCount > 10)
      throw new Error(`Fixture extra accounts must be 0-10, got ${extraCount}`);
    const protection = params.get('protection') ?? 'review';
    if (!['review', 'none'].includes(protection))
      throw new Error(`Fixture protection must be review or none, got ${protection}`);
    const schema = schemaOf(params.get('schema'));
    const deployed = params.get('deployed') === '1';
    // 先确认能接管（本机隔离栈、没有另一轮用例持有），再建账号与工作台
    const lock = deployed ? await takeOver() : undefined;
    const suffix = randomUUID();
    const accounts = {};
    for (const role of Object.keys(rolePresets)) accounts[role] = await createAccount(`${role}-${suffix}@example.test`);
    const extra = [];
    for (let index = 0; index < extraCount; index++)
      extra.push(await createAccount(`outsider${index + 1}-${suffix}@example.test`));
    const label = protection === 'none' ? '无需审核' : '需要审核';
    // `?deployed=1`：这个工作台成为栈上「部署的那一个」（按团队标识与应用标识排序的第一个，契约 C12，ADMIN-US-282）。商品只发布它的、
    // 用户下的订单也落进它：团队标识以 `0000-` 开头（排在任何 UUID 之前），后面是递减的计数，越晚建的越靠前
    const teamId = deployed ? `0000-deployed-${String(1e13 - Date.now()).padStart(13, '0')}` : await newTeamId();
    const workbench = { teamId, appId: 'assets', name: `${label}-${suffix.slice(0, 8)}` };
    teams.push(workbench.teamId);
    await options.repository.initialize({
      ...workbench,
      bootstrapKey: randomUUID(),
      admin: accounts.admin,
      schema,
      protection
    });
    // 换了部署的那一个：上一个测试工作台的公开商品撤下，投影只剩这个工作台的（它还没有商品）
    if (lock) await alignPublished(lock);
    for (const role of Object.keys(rolePresets).filter(item => item !== 'admin')) {
      const id = randomUUID();
      const token = await invite(accounts.admin, workbench.teamId, id, accounts[role].email, rolePresets[role]);
      await rpc(accounts[role], 'rx_team_invitation_accept', {
        p_team_id: workbench.teamId,
        p_invitation_id: id,
        p_token: token
      });
    }
    for (const account of [...Object.values(accounts), ...extra]) account.otp = await newOtp(account.email);
    return {
      accounts,
      extra,
      workbench,
      protection,
      permissions: rolePresets,
      supabaseUrl: options.supabaseUrl,
      supabaseKey: options.supabaseKey
    };
  }
  /**
   * 把主干上的一个压缩合并版本改写成升级前的形状（`/__legacy-merge?teamId=…&appId=…&commitId=…&source=…`，ADMIN-US-275 AC#6）：
   * 现行的合并命令只写压缩合并版本，全栈里造不出旧数据，用例先经真实的合并命令写出版本，再由它改写。
   * @param {string} url 请求路径（带查询串）
   */
  async function legacyMerge(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const [teamId, appId, commitId, source] = ['teamId', 'appId', 'commitId', 'source'].map(name => params.get(name));
    if (!teamId || !appId || !commitId || !source)
      throw new Error('Legacy merge needs teamId, appId, commitId and source');
    if (!teams.includes(teamId)) throw new Error('Legacy merge only rewrites teams this fixture created');
    await options.legacyMerge({ teamId, appId }, commitId, source);
    return { rewritten: commitId };
  }
  /**
   * 向一个工作台写入升级前形状的审计行（`/__legacy-audit?teamId=…&appId=…&events=<JSON 数组>`，ADMIN-US-259 AC#1、AC#4、AC#9 的旧行）：
   * 命令入口只写新形状，全栈里造不出没有称呼快照的条目、升级前的订阅与标记通知已读、带评论正文的讨论事件。
   * @param {string} url 请求路径（带查询串）
   */
  async function legacyAudit(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const [teamId, appId, raw] = ['teamId', 'appId', 'events'].map(name => params.get(name));
    if (!teamId || !appId || !raw) throw new Error('Legacy audit needs teamId, appId and events');
    if (!teams.includes(teamId)) throw new Error('Legacy audit only writes to teams this fixture created');
    const events = JSON.parse(raw);
    if (!Array.isArray(events) || !events.length) throw new Error('Legacy audit needs a non-empty events array');
    await options.legacyAudit({ teamId, appId }, events);
    return { inserted: events.length };
  }
  /**
   * 向一个工作台写入用户下的订单（`/__customer-orders?teamId=…&appId=…&orders=<JSON 数组>`，ADMIN-US-287 AC#1～AC#4 的夹具）：管理端的订单命令
   * 不接受来源与下单人，全栈里不经用户端造不出用户订单。每项是 `{ id, number, amount, status, note?, customerId, customerEmail, items: [{ id, name,
   * unitPrice, quantity }] }`。
   * @param {string} url 请求路径（带查询串）
   */
  async function customerOrders(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const [teamId, appId, raw] = ['teamId', 'appId', 'orders'].map(name => params.get(name));
    if (!teamId || !appId || !raw) throw new Error('Customer orders need teamId, appId and orders');
    if (!teams.includes(teamId)) throw new Error('Customer orders only go into teams this fixture created');
    const orders = JSON.parse(raw);
    if (!Array.isArray(orders) || !orders.length) throw new Error('Customer orders need a non-empty orders array');
    await options.customerOrders({ teamId, appId }, orders);
    return { inserted: orders.length };
  }
  /**
   * 部署方登记数据模式（`/__schema-register?teamId=…&appId=…&schema=current|newer`，ADMIN-US-246 AC#6、AC#7）：与发布流水线第 4 步同一个
   * 入口（`CollaborationRepository.registerSchema()`，执行者是部署身份），用例借它模拟「部署方完成登记」。
   * @param {string} url 请求路径（带查询串）
   */
  async function registerSchema(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const [teamId, appId] = ['teamId', 'appId'].map(name => params.get(name));
    if (!teamId || !appId) throw new Error('Schema register needs teamId and appId');
    if (!teams.includes(teamId)) throw new Error('Schema register only upgrades teams this fixture created');
    return options.repository.registerSchema({
      teamId,
      appId,
      schema: schemaOf(params.get('schema')),
      releaseId: `e2e-${randomUUID()}`,
      dryRun: false
    });
  }
  /**
   * 部署方设置配额（`/__set-quota?teamId=…&appId=…&versions=…&storage=…`，ADMIN-US-248 AC#4、AC#5、AC#7）：与部署命令 `bootstrap.ts --set-quota`
   * 同一个入口（`CollaborationRepository.setQuota()`，执行者是部署身份、写审计并广播），用例借它把配额调到用量附近、或模拟「部署方提高配额」。
   * 不给或给空的一项表示不覆盖（取部署级默认值）。
   * @param {string} url 请求路径（带查询串）
   */
  async function setQuota(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const [teamId, appId] = ['teamId', 'appId'].map(name => params.get(name));
    if (!teamId || !appId) throw new Error('Set quota needs teamId and appId');
    if (!teams.includes(teamId)) throw new Error('Set quota only changes teams this fixture created');
    const value = name => (params.get(name) ? Number(params.get(name)) : null);
    return options.repository.setQuota({
      teamId,
      appId,
      quota: { versions: value('versions'), storage: value('storage') },
      runId: `e2e-${randomUUID()}`
    });
  }
  /**
   * 把本轮建的一个账号的邮箱改成未验证或已验证（ADMIN-US-280 AC#6、AC#9）：真实的验证码登录会把邮箱重新标为已验证，造不出
   * 「未验证而刚登录进来」的账号，所以在登录之后由夹具改。只改本轮建的账号。
   * @param {string} url 请求路径（`/__email-confirmed?userId=…&confirmed=0|1`）
   */
  async function emailConfirmed(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const userId = params.get('userId');
    if (!userId || !users.includes(userId)) throw new Error('Email fixture only changes accounts this fixture created');
    if (!options.emailConfirmed) throw new Error('Email fixture is not available on this stack');
    await options.emailConfirmed(userId, params.get('confirmed') === '1');
    return { userId, confirmed: params.get('confirmed') === '1' };
  }
  /** 用户端夹具：只给本机隔离栈；只动本轮建的工作台与账号。 */
  function storefrontStack() {
    if (!options.storefront) throw new Error('Storefront fixtures are not available on this stack');
    return options.storefront;
  }
  /**
   * 主干上的一条商品（`/__storefront-product?teamId=…&appId=…&id=…&name=…&category=…&price=…&visibility=public|internal`，
   * `&remove=1` 删除）：等同于一次合并把它写进主干，公开的随之发布到公开投影。
   * @param {string} url 请求路径（带查询串）
   */
  async function storefrontProduct(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const [teamId, appId, id] = ['teamId', 'appId', 'id'].map(name => params.get(name));
    if (!teamId || !appId || !id) throw new Error('Storefront product needs teamId, appId and id');
    if (!teams.includes(teamId)) throw new Error('Storefront product only writes to teams this fixture created');
    const fields =
      params.get('remove') === '1' ?
        null
      : {
          name: params.get('name'),
          category: params.get('category') ?? '',
          price: Number(params.get('price')),
          cost: Number(params.get('cost') ?? '1'),
          visibility: params.get('visibility') ?? 'public'
        };
    await storefrontStack().product({ teamId, appId }, id, fields);
    return { id, fields };
  }
  /**
   * 购物车与下单的上限（`/__storefront-limits?cartRows=…&cartQuantity=…&cartRate=…&pending=…&daily=…`）：没给的一项取默认值，
   * 不带参数即恢复默认。
   * @param {string} url 请求路径（带查询串）
   */
  async function storefrontLimits(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const limits = Object.fromEntries(
      Object.entries(storefrontDefaultLimits).map(([name, value]) => [name, Number(params.get(name) ?? value)])
    );
    if (Object.values(limits).some(value => !Number.isInteger(value) || value < 1))
      throw new Error('Storefront limits must be positive integers');
    await storefrontStack().limits(/** @type {typeof storefrontDefaultLimits} */ (limits));
    return limits;
  }
  /**
   * 订单命令的上限（`/__order-limits?items=…&quantity=…`，ADMIN-US-284 AC#23）：一张订单至多几条订单项、单行数量的上限。没给的一项取默认值，
   * 不带参数即恢复默认。整个栈共用一份：用例串行运行（`workers: 1`），调低的用例在结束时恢复默认。
   * @param {string} url 请求路径（带查询串）
   */
  async function orderLimits(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const limits = Object.fromEntries(
      Object.entries(orderDefaultLimits).map(([name, value]) => [name, Number(params.get(name) ?? value)])
    );
    if (Object.values(limits).some(value => !Number.isInteger(value) || value < 1))
      throw new Error('Order limits must be positive integers');
    await options.orderLimits(/** @type {typeof orderDefaultLimits} */ (limits));
    return limits;
  }
  /**
   * 某个账号在服务端的购物车行或订单副本（`/__storefront-cart?userId=…`、`/__storefront-orders?userId=…`）：只读本轮建的账号。
   * @param {string} url 请求路径（带查询串）
   * @param {'cart' | 'orders'} kind 读哪一样
   */
  async function storefrontRows(url, kind) {
    const userId = new URL(url, 'http://localhost').searchParams.get('userId');
    if (!userId || !users.includes(userId)) throw new Error('Storefront rows only read accounts this fixture created');
    return storefrontStack()[kind](userId);
  }
  /**
   * 用户端自己注册的账号（`/__storefront-account?email=new-…@example.test`，ADMIN-US-285 AC#1）：这个邮箱还没有账号时交回 `{ id: null }`；
   * 有了（用户端的「发送验证码」以 shouldCreateUser 建的）就登记进本轮的清理、签出一个新的验证码。只认 `new-` 开头的测试邮箱。
   * @param {string} url 请求路径（带查询串）
   */
  async function storefrontAccount(url) {
    const email = new URL(url, 'http://localhost').searchParams.get('email');
    if (!email || !/^new-[\w-]+@example\.test$/.test(email))
      throw new Error('Storefront account fixture only reads new-…@example.test emails');
    const account = await storefrontStack().account(email);
    if (!account) return { id: null };
    if (!users.includes(account.id)) users.push(account.id);
    return { id: account.id, email, otp: await newOtp(email) };
  }
  /**
   * 夹具的 HTTP 路由：`/__fixture`、`/__roles?extra=n`（角色夹具）、`/__otp?email=…`、`/__schema-register?…`、`/__set-quota?…`、`/__email-confirmed?…`、
   * 用户端的 `/__storefront-product?…`、`/__storefront-limits?…`、`/__storefront-cart?…`、`/__storefront-orders?…`、`/__storefront-account?…`（只有本机隔离栈提供）、`/__legacy-merge?…`、`/__legacy-audit?…`、`/__customer-orders?…`、`/__order-limits?…`（只有提供改写的目标），
   * 以及给 Playwright 判断就绪的 `/__ready`。
   * @param {import('node:http').IncomingMessage} request
   * @param {import('node:http').ServerResponse} response
   */
  function handle(request, response) {
    if (request.url === '/__ready') {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"ready":true}');
      return;
    }
    const route =
      request.url === '/__fixture' || request.url?.startsWith('/__fixture?') ? fixture(request.url)
      : request.url === '/__roles' || request.url?.startsWith('/__roles?') ? roles(request.url)
      : request.url?.startsWith('/__otp?') ? otp(request.url)
      : request.url?.startsWith('/__schema-register?') ? registerSchema(request.url)
      : request.url?.startsWith('/__set-quota?') ? setQuota(request.url)
      : request.url?.startsWith('/__email-confirmed?') ? emailConfirmed(request.url)
      : request.url?.startsWith('/__storefront-product?') ? storefrontProduct(request.url)
      : request.url === '/__storefront-limits' || request.url?.startsWith('/__storefront-limits?') ?
        storefrontLimits(request.url)
      : request.url?.startsWith('/__storefront-cart?') ? storefrontRows(request.url, 'cart')
      : request.url?.startsWith('/__storefront-orders?') ? storefrontRows(request.url, 'orders')
      : request.url?.startsWith('/__storefront-account?') ? storefrontAccount(request.url)
      : options.legacyMerge && request.url?.startsWith('/__legacy-merge?') ? legacyMerge(request.url)
      : options.legacyAudit && request.url?.startsWith('/__legacy-audit?') ? legacyAudit(request.url)
      : options.customerOrders && request.url?.startsWith('/__customer-orders?') ? customerOrders(request.url)
      : options.orderLimits && (request.url === '/__order-limits' || request.url?.startsWith('/__order-limits?')) ?
        orderLimits(request.url)
      : undefined;
    if (!route) {
      response.writeHead(404).end();
      return;
    }
    void route
      .then(value => {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(value));
      })
      .catch(error => {
        console.error(String(error.message).replace(/\n|\r/g, ''));
        response.writeHead(500).end('fixture error');
      });
  }
  /**
   * 删除本轮建的团队的全部行（迁移所有者连接）与这些团队频道上的 Broadcast 消息。
   * @param {import('pg').Pool | undefined} owner
   */
  async function removeRows(owner) {
    if (owner && teams.length) {
      const client = await owner.connect().catch(() => undefined);
      try {
        if (client) await removeTeams(client);
      } catch (error) {
        console.error(`Fixture cleanup failed: ${error.message}`);
        await client?.query('ROLLBACK').catch(() => undefined);
      } finally {
        client?.release();
      }
    }
    await releaseTakeover();
  }
  /**
   * 一个事务里删本轮团队的全部行。公开投影（ADMIN-US-282）先撤本轮团队的商品：删主干记录时发布触发器只撤当时部署的那一个工作台的，
   * 几个测试团队一起删时其余团队的公开商品会留在投影里。删完再让投影对齐到之后部署的那一个（或者没有）：测试团队排第一期间（接管过、
   * 或随机标识恰好排在前面），原来部署的那一个的公开商品已撤下，没有谁让它们回来。本来一致时对齐不写任何东西。
   * 库里还没有公开投影（202612130282 之前的版本）时只删团队的行。
   */
  async function removeTeams(client) {
    await client.query('BEGIN');
    const { rows } = await client.query(
      "SELECT pg_catalog.to_regclass('public.published_catalog_items') IS NOT NULL AS present"
    );
    const catalog = rows[0].present;
    if (catalog) await client.query(unpublishTeams, [teams]);
    for (const table of workspaceTables)
      await client.query(`DELETE FROM ${table} WHERE team_id = ANY($1::text[])`, [teams]);
    // Realtime 只按天分区定期清理，测试数据随团队一起删掉
    await client.query(
      "DELETE FROM realtime.messages WHERE topic LIKE 'collab:%' AND split_part(topic, ':', 2) = ANY($1::text[])",
      [teams]
    );
    // 成员表镜像到 rx_team.members（ADMIN-US-290 阶段 A）时，平台的触发器在团队私有频道 rx:team:<团队> 上发成员变动的广播；
    // 镜像的团队行与成员行随上面删工作区与成员行一起删掉
    await client.query(
      "DELETE FROM realtime.messages WHERE topic = ANY (SELECT 'rx:team:' || t FROM unnest($1::text[]) AS t)",
      [teams]
    );
    if (catalog) for (const sql of publishedCatalogRepair) await client.query(sql);
    await client.query('COMMIT');
  }
  /** 释放接管锁（没有接管过时什么都不做）：清理的最后一步，调用方随后关闭连接池。 */
  async function releaseTakeover() {
    const client = takeover;
    takeover = undefined;
    if (!client) return;
    await client
      .query('SELECT pg_catalog.pg_advisory_unlock(pg_catalog.hashtext($1))', [takeoverLock])
      .catch(error => console.error(`Deployed workbench lock release failed: ${error.message}`));
    client.release();
  }
  /**
   * 删除本轮建的测试账号（Auth 管理接口逐个删除，一轮上百个，耗时较长）：调用方先停掉容器等快的资源再删账号，
   * 免得停服务的宽限期耗在这里，后面的资源来不及释放。
   */
  async function removeUsers() {
    await Promise.allSettled(users.map(id => options.auth.auth.admin.deleteUser(id)));
  }
  return { fixture, roles, otp, handle, removeRows, removeUsers, teams, users };
}

import { junctionEntityId } from '@aiao/rx';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { createHash, randomUUID } from 'node:crypto';
import { diffRecords } from '../../src/changes.js';
import type { Records } from '../../src/model.js';
import { fixtures, roleFixture, type RoleFixture, type RoleSpace } from '../fixtures.js';
import { exchangeCommit } from '../support/api.js';
import { liftedRest, liftedRpc, type LiftedSource } from '../support/lifted-reads.js';
import { bearerFetch, memberCall } from '../support/members.js';
import {
  entryUrl,
  isLiftedCommand,
  platformClients,
  platformCommand,
  pullRevisionOf,
  requestPlatform
} from '../support/platform.js';
import type { StackKeys } from '../support/types.js';

/**
 * 混合写入（ADMIN-EPIC-011）各故事里「绕过界面」的验收：在全栈用例的一次性栈上，以真实账号经网关直接请求 PostgREST
 * （GoTrue 签发的令牌；访客只带公开密钥），裁决全部来自产品迁移 202612130281～202612130286 的行级安全、授权函数与服务端命令，
 * 与 `src/server/{catalog-publish,orders,storefront}.integration.spec.ts` 在数据库层验过的规则同口径。
 * - 数据都经真实的写路径准备：商品经命令入口的合并发布（任务、提交、变更请求、候选、合并），成员的订单经 `admin_order_command`，
 *   用户的购物车经 REST 直写、下单经 `storefront_place_order`。要公开商品或用户订单的用例用栈上部署的那一个工作台（角色夹具
 *   `deployed`），品名各轮不同，用完再经合并撤下，公开投影里不留本轮的商品。
 * - 邮箱未验证的账号先以验证码登录，再由夹具改成未验证（`/__email-confirmed`），会话仍然有效。
 * - 「得到空或被拒」：200 与空数组，或 401（访客）/ 403（登录角色）与错误码 42501。每组负例都配一个读得到的正例（本人、成员或访客），
 *   证明请求本身的形状没错；每个用例最后核对数据没有变化。
 * 夹具路由只在本机拓扑提供，用例带 `@local-fixture`。
 */
interface Account {
  id: string;
  email: string;
  otp: string;
}
/** 一个已登录的会话：账号标识与 GoTrue 签发的 access token。 */
interface Session {
  id: string;
  token: string;
}
/** 访客只带公开密钥，没有会话。 */
type Caller = Session | 'visitor';
interface Reply {
  status: number;
  body: unknown;
  text: string;
}
interface Product {
  id: string;
  name: string;
  price: number;
}
type Gateway = ReturnType<typeof gatewayOf>;

const visitor = 'visitor' as const;
const local = { tag: '@local-fixture' };

function parse(text: string): unknown {
  try {
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return null;
  }
}

/**
 * 网关的 PostgREST：以访客（公开密钥）或某个会话的令牌请求；结构缓存正在重载（503 `PGRST002`）时短暂重试，其余结果原样交回。
 */
function gatewayOf(request: APIRequestContext, fixture: RoleFixture) {
  async function call(who: Caller, path: string, init: { method?: string; data?: unknown } = {}): Promise<Reply> {
    for (let attempt = 0; ; attempt++) {
      const response = await request.fetch(`${fixture.supabaseUrl}/rest/v1/${path}`, {
        method: init.method ?? 'GET',
        headers: {
          apikey: fixture.supabaseKey,
          authorization: `Bearer ${who === visitor ? fixture.supabaseKey : who.token}`,
          'content-type': 'application/json',
          prefer: 'return=representation'
        },
        data: init.data
      });
      const text = await response.text();
      if (response.status() !== 503 || !text.includes('PGRST002') || attempt >= 20)
        return { status: response.status(), body: parse(text), text };
      await new Promise(resolve => setTimeout(resolve, 250));
    }
  }
  const rpc = (who: Caller, fn: string, args: Record<string, unknown> = {}) =>
    call(who, `rpc/${fn}`, { method: 'POST', data: args });
  async function rows<T = Record<string, unknown>>(who: Caller, path: string): Promise<T[]> {
    const reply = await call(who, path);
    expect(reply.status, `GET ${path}: ${reply.text}`).toBe(200);
    return reply.body as T[];
  }
  return { rest: call, rpc, rows };
}

const errorOf = (reply: Reply) =>
  (reply.body ?? {}) as { code?: string; details?: string | null; hint?: string | null; message?: string };
/** 被拒：访客 401、登录角色 403，错误码 42501（权限不足）；给了 `details` 时另核对拒绝的原因。 */
function expectDenied(reply: Reply, who: Caller, label: string, details?: string) {
  expect([reply.status, errorOf(reply).code], `${label}: ${reply.text}`).toEqual([
    who === visitor ? 401 : 403,
    '42501'
  ]);
  if (details) expect(errorOf(reply).details, label).toBe(details);
}
/** 得到空或被拒：读取 200 与空数组；更新、删除被行级安全滤掉时同样是 200 与空数组（一行都没命中）。 */
function expectNone(reply: Reply, who: Caller, label: string) {
  if (reply.status === 200) expect(reply.body, `${label}: ${reply.text}`).toEqual([]);
  else expectDenied(reply, who, label);
}
/** 下单与取消按规则被拒（SQLSTATE ZA286）：原因在 `details`，`hint` 是给人看的说明。 */
function expectRefused(reply: Reply, reasons: string[], label: string) {
  expect(reply.status, `${label}: ${reply.text}`).toBeGreaterThanOrEqual(400);
  expect(errorOf(reply).code, `${label}: ${reply.text}`).toBe('ZA286');
  expect(reasons, `${label}: ${reply.text}`).toContain(errorOf(reply).details);
  expect(errorOf(reply).hint, label).toBeTruthy();
}

async function signIn(fixture: RoleFixture, account: Account): Promise<Session> {
  const client = createClient(fixture.supabaseUrl, fixture.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const { data, error } = await client.auth.verifyOtp({ email: account.email, token: account.otp, type: 'email' });
  if (error || !data.session) throw error ?? new Error(`No session for ${account.email}`);
  return { id: account.id, token: data.session.access_token };
}
/** 登录之后把邮箱改成未验证（夹具 `/__email-confirmed`，只改本轮建的账号）：会话仍然有效。 */
async function unverify(request: APIRequestContext, account: Account) {
  const response = await request.get(`${fixtures}/__email-confirmed?userId=${account.id}&confirmed=0`);
  expect(response.ok(), await response.text()).toBe(true);
}

/**
 * 以成员的会话调平台的成员与邀请命令（ADMIN-US-290 阶段 M 起成员动作不经命令入口，见支持层 {@link memberCall}），期望成功。
 * 用例文件里的这处传输助手改动按 D-43 第 7 项获批。
 */
async function memberCommand(
  fixture: RoleFixture,
  actor: Session,
  workspace: RoleSpace,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const result = await memberCall(bearerFetch(actor.token), fixture, workspace.teamId, body);
  expect(result.status, `${String(body['type'])}: ${JSON.stringify(result.body)}`).toBe(200);
  return result.body;
}

/**
 * 经命令入口提交一条协作命令（与浏览器同一条写路径），期望成功：十二种上移命令经平台的命令入口（ADMIN-US-290 阶段 E2，D-49 第 3 项，支持层的
 * `platformCommand`），其余发往协作命令入口。
 */
async function command(
  request: APIRequestContext,
  stack: StackKeys,
  actor: Session,
  workspace: RoleSpace,
  body: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (isLiftedCommand(body)) {
    const result = await platformCommand(requestPlatform(request, actor.token, stack, entryUrl), workspace, body);
    expect(result.status, `${String(body['type'])}: ${JSON.stringify(result.body)}`).toBe(200);
    return result.body;
  }
  const response = await request.post(
    `/collaboration-api/workspaces/${encodeURIComponent(workspace.teamId)}/${encodeURIComponent(workspace.appId)}/commands`,
    { headers: { authorization: `Bearer ${actor.token}` }, data: { ...body, operationId: randomUUID() } }
  );
  const text = await response.text();
  expect(response.status(), `${String(body['type'])}: ${text}`).toBe(200);
  return JSON.parse(text) as Record<string, unknown>;
}

/**
 * 上移的视图与读取函数经平台读取的来源（ADMIN-US-290 阶段 E2，D-49 第 3 项）：平台客户端以这个成员的令牌调命令入口与版本历史的读取函数，
 * Admin 附表的投影照常经网关读。
 */
function liftedSourceOf(request: APIRequestContext, stack: StackKeys, gateway: Gateway, who: Session): LiftedSource {
  return {
    clients: platformClients(requestPlatform(request, who.token, stack, entryUrl)),
    raw: async path => {
      const reply = await gateway.rest(who, path);
      return { status: reply.status, body: reply.body };
    }
  };
}
/** 读一个上移的视图（`视图?查询`）的行，期望读取成功。 */
async function liftedRows<T>(
  request: APIRequestContext,
  stack: StackKeys,
  gateway: Gateway,
  who: Session,
  path: string
): Promise<T[]> {
  const reply = (await liftedRest(liftedSourceOf(request, stack, gateway, who), path))!;
  expect(reply.status, JSON.stringify(reply.body)).toBe(200);
  return reply.body as T[];
}

/** 把商品从 `before` 改成 `after`：在任务分支上提交、送审、生成候选并合并（工作台无需审核）。返回任务与变更请求的标识。 */
async function mergeCatalog(
  request: APIRequestContext,
  gateway: Gateway,
  fixture: RoleFixture,
  admin: Session,
  before: Records,
  after: Records
) {
  const workbench = fixture.workbench;
  const send = (body: Record<string, unknown>) => command(request, fixture, admin, workbench, body);
  const [{ head }] = await gateway.rows<{ head: string }>(
    admin,
    `admin_workspaces?team_id=eq.${workbench.teamId}&app_id=eq.${workbench.appId}&select=head`
  );
  const id = `catalog-${randomUUID().slice(0, 8)}`;
  const commit = exchangeCommit(
    `${id}-c1`,
    head,
    admin.id,
    id,
    diffRecords(before, after, () => 'catalog')
  );
  await send({ type: 'task', id, name: id, expectedHead: head });
  await send({
    type: 'upload',
    register: null,
    taskId: id,
    expectedHead: head,
    commits: [commit]
  });
  await send({
    type: 'pr',
    id,
    taskId: id,
    title: id,
    description: '',
    target: 'shared'
  });
  await send({
    type: 'pr_state',
    prId: id,
    status: 'review',
    expectedRevision: await pullRevisionOf(requestPlatform(request, admin.token, fixture, entryUrl), workbench, id)
  });
  const candidate = await send({
    type: 'candidate',
    prId: id,
    expectedRevision: await pullRevisionOf(requestPlatform(request, admin.token, fixture, entryUrl), workbench, id),
    resolutions: []
  });
  await send({
    type: 'merge',
    prId: id,
    candidateId: candidate['candidateId'],
    expectedSource: commit.commitId,
    expectedTarget: head
  });
  return id;
}

/**
 * 上架：部署的工作台合并两条公开商品（台灯、灯泡）与一条内部商品（样品），公开投影随合并只多出两条公开的。
 * `retire()` 再经合并删掉这三条，公开投影随之移除。
 */
async function openShop(request: APIRequestContext, gateway: Gateway, fixture: RoleFixture, admin: Session) {
  const tag = randomUUID().slice(0, 8);
  const lamp: Product = { id: randomUUID(), name: `台灯-${tag}`, price: 99 };
  const bulb: Product = { id: randomUUID(), name: `灯泡-${tag}`, price: 5 };
  const sample: Product = { id: randomUUID(), name: `样品-${tag}`, price: 1 };
  const item = (product: Product, cost: number, visibility: 'public' | 'internal') => ({
    entity: 'CatalogItem',
    fields: { name: product.name, category: '家居', price: product.price, cost, visibility }
  });
  const shelf: Records = {
    [lamp.id]: item(lamp, 40, 'public'),
    [bulb.id]: item(bulb, 2, 'public'),
    [sample.id]: item(sample, 0.5, 'internal')
  };
  await mergeCatalog(request, gateway, fixture, admin, {}, shelf);
  const published = await gateway.rows<{ id: string }>(
    visitor,
    `published_catalog_items?id=in.(${lamp.id},${bulb.id},${sample.id})&select=id`
  );
  expect(published.map(row => row.id).sort(), '部署的工作台只发布公开商品').toEqual([lamp.id, bulb.id].sort());
  return { lamp, bulb, sample, retire: () => mergeCatalog(request, gateway, fixture, admin, shelf, {}) };
}

/** 成员建的订单（两条订单项）的建单命令。 */
function memberOrder(workbench: RoleSpace, initiator: string) {
  const id = randomUUID();
  const number = `NO-${id.slice(0, 8)}`;
  const items = [
    { id: randomUUID(), name: '螺丝', unitPrice: 1.5, quantity: 10 },
    { id: randomUUID(), name: '螺母', unitPrice: 0.5, quantity: 20 }
  ];
  return {
    id,
    number,
    items,
    body: {
      initiator,
      type: 'create',
      teamId: workbench.teamId,
      appId: workbench.appId,
      order: { id, number, amount: 25 },
      items
    }
  };
}
/** 订单命令（幂等键每次新取）。 */
const orderCommand = (gateway: Gateway, who: Caller, body: Record<string, unknown>) =>
  gateway.rpc(who, 'admin_order_command', { p_command: { key: randomUUID(), ...body } });
async function createOrder(gateway: Gateway, who: Session, body: Record<string, unknown>) {
  const reply = await orderCommand(gateway, who, body);
  expect(reply.status, reply.text).toBe(200);
  expect(reply.body).toMatchObject({ status: 'applied' });
}

const callerId = (who: Caller) => (who === visitor ? null : who.id);
const line = (product: Product, quantity: number, unitPrice = product.price) => ({
  productId: product.id,
  quantity,
  unitPrice
});
const placeOrder = (gateway: Gateway, who: Caller, items: unknown[], id = randomUUID(), initiator = callerId(who)) =>
  gateway.rpc(who, 'storefront_place_order', { p_order: { id, initiator, items } });
const cancelOrder = (gateway: Gateway, who: Caller, orderId: string, initiator = callerId(who)) =>
  gateway.rpc(who, 'storefront_cancel_order', { p_command: { key: randomUUID(), initiator, orderId } });
/** 结算成功：返回订单标识。 */
async function checkout(gateway: Gateway, who: Session, items: unknown[]): Promise<string> {
  const reply = await placeOrder(gateway, who, items);
  expect(reply.status, reply.text).toBe(200);
  expect(reply.body).toMatchObject({ status: 'applied' });
  return (reply.body as { orderId: string }).orderId;
}

/** 购物车行标识：账号自己的购物车密钥与商品派生（SHA-256 的前 16 字节按 UUID 写出，同 storefront.integration.spec.ts 的 cartRowId）。 */
function cartRowId(key: string, productId: string) {
  const hex = createHash('sha256').update(`${key}:${productId}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
async function cartKey(gateway: Gateway, who: Session): Promise<string> {
  const reply = await gateway.rpc(who, 'storefront_cart_key');
  expect(reply.status, reply.text).toBe(200);
  return reply.body as string;
}
/** 本人经 REST 把一件商品加入自己的购物车（行记在本人名下）。 */
async function addToCart(gateway: Gateway, who: Session, product: Product, quantity: number): Promise<string> {
  const id = cartRowId(await cartKey(gateway, who), product.id);
  const reply = await gateway.rest(who, 'storefront_cart_items', {
    method: 'POST',
    data: { id, userId: who.id, productId: product.id, quantity, createdBy: who.id, updatedBy: who.id }
  });
  expect(reply.status, reply.text).toBe(201);
  return id;
}
const cartOf = (gateway: Gateway, who: Session) =>
  gateway.rows(who, 'storefront_cart_items?select=id,userId,productId,quantity,updatedAt&order=id');
const myOrdersOf = (gateway: Gateway, who: Session) =>
  gateway.rows(who, 'storefront_my_orders?select=id,userId,number,amount,status,note,items,updatedAt&order=id');
/** 授权函数交出的作用域与权限（经 PostgREST 的 `rpc`，与平台适配器读授权同一个入口）。 */
async function grantsOf(gateway: Gateway, who: Session) {
  const reply = await gateway.rpc(who, 'rx_caller_grants');
  expect(reply.status, reply.text).toBe(200);
  return reply.body;
}

const teamBucket = (workbench: RoleSpace) => `team:${workbench.teamId}:app:${workbench.appId}`;
const userBucket = (who: { id: string }) => `user:${who.id}`;
const pullChanges = (gateway: Gateway, who: Caller, entity: string, bucket: string) =>
  gateway.rpc(who, 'rx_pull_bucket_changes', {
    p_since_id: 0,
    p_limit: 10000,
    p_namespace: 'public',
    p_entity: entity,
    p_bucket: bucket
  });
const pullSnapshot = (gateway: Gateway, who: Caller, entity: string, bucket: string) =>
  gateway.rpc(who, 'rx_pull_bucket_snapshot', { p_namespace: 'public', p_entity: entity, p_bucket: bucket });
/** 平台的分区日志与快照拒绝未授权分区时的原因（docker/sql 02 的 rx_pull_bucket_changes / rx_pull_bucket_snapshot）。 */
const bucketNotAuthorized = 'rx: bucket is not authorized for the current caller';
/**
 * 请求一个分区的日志与快照都被拒，原因是分区未授权（分区不在调用者的分区函数里，ADMIN-US-281 AC#4）：不返回任何行。
 */
async function expectBucketDenied(gateway: Gateway, who: Caller, entity: string, bucket: string, label: string) {
  for (const [kind, reply] of [
    ['日志', await pullChanges(gateway, who, entity, bucket)],
    ['快照', await pullSnapshot(gateway, who, entity, bucket)]
  ] as const) {
    expectDenied(reply, who, `${label}：${entity} ${kind} ${bucket}`);
    expect(errorOf(reply).message, `${label}：${entity} ${kind} ${bucket} 的原因`).toBe(bucketNotAuthorized);
  }
}
/** 一个分区里某条记录的日志类型（按主干拉取，调用者读得到这个分区）。 */
async function logTypes(gateway: Gateway, who: Caller, entity: string, bucket: string, entityId: string) {
  const reply = await pullChanges(gateway, who, entity, bucket);
  expect(reply.status, reply.text).toBe(200);
  return (reply.body as { entityId: string; type: string }[])
    .filter(row => row.entityId === entityId)
    .map(row => row.type);
}

/** 工作台的只读投影与主干记录表（含成员与邀请），访客与非成员都读不到任何一行。 */
const workbenchRelations = [
  'admin_workspaces',
  'admin_members',
  'admin_invitations',
  'admin_tasks',
  'admin_prs',
  'admin_candidates',
  'admin_reviews',
  'admin_threads',
  'admin_comments',
  'admin_notifications',
  'admin_receipts',
  'admin_commits',
  'admin_schemas',
  'admin_task_comparisons',
  'admin_audit_events',
  'shared_records',
  'admin_shared',
  'admin_audit',
  'admin_changes',
  'admin_workspace_versions'
];
/** 工作台的订单与订单项（经成员的会话读，按工作台过滤）。 */
async function ordersOf(gateway: Gateway, member: Session, workbench: RoleSpace) {
  const where = `teamId=eq.${workbench.teamId}&appId=eq.${workbench.appId}`;
  return {
    orders: await gateway.rows(
      member,
      `admin_orders?${where}&select=id,number,amount,status,note,revision,source,customerId,updatedAt&order=id`
    ),
    items: await gateway.rows(
      member,
      `admin_order_items?${where}&select=id,orderId,name,unitPrice,quantity,updatedAt&order=id`
    )
  };
}

/**
 * 推送入口（平台的 `rx_mutations`）上「删除一条不存在的购物车行」并附一条主干的删除日志：日志的实体与分区取自载荷
 * （安全评审复核 RV-01a26df6546b…：伪造公开商品、工作台订单或别人购物车的删除）。
 */
const pushedDelete = (gateway: Gateway, who: Caller, entity: string, bucket: string, entityId: string) =>
  gateway.rpc(who, 'rx_mutations', {
    p_deletes: [{ table: 'storefront_cart_items', schema: 'public', ids: [entityId] }],
    p_changes: [
      {
        namespace: 'public',
        entity,
        table: 'storefront_cart_items',
        schema: 'public',
        entityId,
        type: 'DELETE',
        branchId: 'main',
        inversePatch: { rx_bucket: bucket }
      }
    ],
    p_skip_sync: true
  });
/** 推送入口改写一行购物车（改数量），带逐实体回执。 */
const pushedRewrite = (gateway: Gateway, who: Session, entityId: string) =>
  gateway.rpc(who, 'rx_mutations', {
    p_updates: [{ table: 'storefront_cart_items', schema: 'public', data: [{ id: entityId, quantity: 9 }] }],
    p_changes: [
      {
        namespace: 'public',
        entity: 'CartItem',
        table: 'storefront_cart_items',
        schema: 'public',
        entityId,
        type: 'UPDATE',
        branchId: 'main',
        patch: { quantity: 9 }
      }
    ],
    p_skip_sync: true,
    p_receipts: true
  });
/** 把回复里出现的标识换成占位符：两次请求只差在提交的标识时，换完应当逐字相同。 */
const masked = (reply: Reply, id: string) => ({ status: reply.status, body: parse(reply.text.replaceAll(id, '<id>')) });

test(
  '访客只持有公开密钥、知道公开商品的标识，绕过界面：读不到主干记录、成员、邀请、工作台订单、别人的购物车与订单副本，写不进公开投影；请求工作台分区与个人分区的日志与快照、调用授权函数、存在性探针、推送、下单、取消与订单命令都被拒；数据不变（ADMIN-US-283 AC#8；ADMIN-US-284 AC#4、ADMIN-US-285 AC#10、ADMIN-US-286 AC#13 的访客一侧）',
  local,
  async ({ request }) => {
    test.setTimeout(180_000);
    const fixture = await roleFixture(request, 1, 'none', 'current', true);
    const gateway = gatewayOf(request, fixture);
    const { workbench } = fixture;
    const admin = await signIn(fixture, fixture.accounts.admin);
    const alice = await signIn(fixture, fixture.extra[0]);
    const shop = await openShop(request, gateway, fixture, admin);
    const member = memberOrder(workbench, admin.id);
    await createOrder(gateway, admin, member.body);
    const customerOrder = await checkout(gateway, alice, [line(shop.lamp, 2)]);
    const cartRow = await addToCart(gateway, alice, shop.bulb, 3);
    const snapshot = async () => ({
      published: await gateway.rows(
        visitor,
        `published_catalog_items?id=in.(${shop.lamp.id},${shop.bulb.id})&select=id,name,category,price,updatedAt&order=id`
      ),
      ...(await ordersOf(gateway, admin, workbench)),
      members: await gateway.rows(
        admin,
        `admin_members?team_id=eq.${workbench.teamId}&app_id=eq.${workbench.appId}&select=user_id,permissions,generation&order=user_id`
      ),
      cart: await cartOf(gateway, alice),
      myOrders: await myOrdersOf(gateway, alice)
    });
    const before = await snapshot();
    expect(before.orders.map(order => order['id']).sort()).toEqual([member.id, customerOrder].sort());
    expect(before.cart.map(row => row['id'])).toEqual([cartRow]);
    expect(before.myOrders.map(order => order['id'])).toEqual([customerOrder]);

    // 读：工作台的投影、主干记录、成员与邀请、订单与订单项、别人的购物车与订单副本，整表与按已知标识都得到空或被拒
    for (const relation of [
      ...workbenchRelations,
      'admin_orders',
      'admin_order_items',
      'storefront_cart_items',
      'storefront_my_orders'
    ])
      expectNone(await gateway.rest(visitor, `${relation}?select=*&limit=20`), visitor, `访客读 ${relation}`);
    for (const path of [
      `shared_records?record_id=in.(${shop.lamp.id},${shop.sample.id})`,
      `admin_orders?id=in.(${member.id},${customerOrder})`,
      `admin_order_items?orderId=eq.${member.id}`,
      `storefront_cart_items?userId=eq.${alice.id}`,
      `storefront_my_orders?id=eq.${customerOrder}`
    ])
      expectNone(await gateway.rest(visitor, path), visitor, `访客读 ${path}`);
    // 正例：访客读得到公开投影（只有名称、分类、售价），拉得到 public 分区
    expect(await gateway.rows(visitor, `published_catalog_items?id=eq.${shop.lamp.id}&select=name,price`)).toEqual([
      { name: shop.lamp.name, price: shop.lamp.price }
    ]);
    const publicSnapshot = await pullSnapshot(gateway, visitor, 'PublishedCatalogItem', 'public');
    expect(publicSnapshot.status, publicSnapshot.text).toBe(200);
    expect((publicSnapshot.body as { id: string }[]).map(row => row.id)).toContain(shop.lamp.id);

    // 写公开投影：插入被拒，更新与删除一行都没命中
    expectDenied(
      await gateway.rest(visitor, 'published_catalog_items', {
        method: 'POST',
        data: { id: randomUUID(), name: '伪造', category: '家居', price: 1 }
      }),
      visitor,
      '访客插入公开投影'
    );
    expectNone(
      await gateway.rest(visitor, `published_catalog_items?id=eq.${shop.lamp.id}`, {
        method: 'PATCH',
        data: { price: 0 }
      }),
      visitor,
      '访客改公开投影'
    );
    expectNone(
      await gateway.rest(visitor, `published_catalog_items?id=eq.${shop.lamp.id}`, { method: 'DELETE' }),
      visitor,
      '访客删公开投影'
    );

    // 工作台分区与个人分区的日志与快照
    for (const entity of ['AdminOrder', 'AdminOrderItem'])
      await expectBucketDenied(gateway, visitor, entity, teamBucket(workbench), '访客');
    for (const entity of ['CartItem', 'MyOrder'])
      await expectBucketDenied(gateway, visitor, entity, userBucket(alice), '访客');

    // 授权函数、存在性探针、推送入口、下单、取消与订单命令：访客没有执行权
    expectDenied(await gateway.rpc(visitor, 'rx_caller_grants'), visitor, '访客调用授权函数');
    expectDenied(
      await gateway.rpc(visitor, 'rx_existing_ids', {
        p_table: 'admin_orders',
        p_schema: 'public',
        p_ids: [member.id, customerOrder]
      }),
      visitor,
      '访客探订单'
    );
    expectDenied(
      await gateway.rpc(visitor, 'rx_existing_ids', {
        p_table: 'storefront_cart_items',
        p_schema: 'public',
        p_ids: [cartRow]
      }),
      visitor,
      '访客探购物车'
    );
    expectDenied(
      await pushedDelete(gateway, visitor, 'PublishedCatalogItem', 'public', shop.lamp.id),
      visitor,
      '访客经推送入口写日志'
    );
    expectDenied(await placeOrder(gateway, visitor, [line(shop.lamp, 1)]), visitor, '访客下单');
    expectDenied(await cancelOrder(gateway, visitor, customerOrder), visitor, '访客取消');
    expectDenied(
      await orderCommand(gateway, visitor, memberOrder(workbench, admin.id).body),
      visitor,
      '访客调用订单命令'
    );

    expect(await snapshot()).toEqual(before);
    await shop.retire();
  }
);

test(
  '分区函数与授权函数经网关（PostgREST 的 rpc，真实令牌）：访客只得到 public、调用授权函数被拒；登录的非成员与邮箱未验证的成员只得到 public 与自己的 user: 区，授权函数只交给非成员自己的个人分区（读写）、对邮箱未验证的成员交出空；管理员、编辑者与只读成员另得到这个工作台的分区与自己的权限；没交出工作台分区的人拉它被拒，交出的人拉得到（ADMIN-US-281 AC#3 的网关一侧）',
  local,
  async ({ request }) => {
    test.setTimeout(120_000);
    const fixture = await roleFixture(request, 1, 'none');
    const gateway = gatewayOf(request, fixture);
    const workbench = teamBucket(fixture.workbench);
    const admin = await signIn(fixture, fixture.accounts.admin);
    const editor = await signIn(fixture, fixture.accounts.editor);
    const viewer = await signIn(fixture, fixture.accounts.viewer);
    const unverified = await signIn(fixture, fixture.accounts.merger);
    const outsider = await signIn(fixture, fixture.extra[0]);
    await unverify(request, fixture.accounts.merger);
    const bucketsOf = async (who: Caller) => {
      const reply = await gateway.rpc(who, 'rx_caller_buckets');
      expect(reply.status, reply.text).toBe(200);
      return reply.body;
    };
    const own = (who: Session) => ({ scope: userBucket(who), permissions: ['read', 'edit'] });

    // 访客：分区函数只交出 public，授权函数拒绝执行
    expect(await bucketsOf(visitor), '访客的分区').toEqual(['public']);
    expectDenied(await gateway.rpc(visitor, 'rx_caller_grants'), visitor, '访客调用授权函数');
    // 登录的非成员与邮箱未验证的成员：public 与自己的 user: 区；授权函数给非成员自己的个人分区，对邮箱未验证的成员交出空
    expect(await bucketsOf(outsider), '登录的非成员的分区').toEqual(['public', userBucket(outsider)]);
    expect(await bucketsOf(unverified), '邮箱未验证的成员的分区').toEqual(['public', userBucket(unverified)]);
    expect(await grantsOf(gateway, outsider), '登录的非成员的授权').toEqual([own(outsider)]);
    expect(await grantsOf(gateway, unverified), '邮箱未验证的成员的授权').toEqual([]);
    for (const [label, who] of [
      ['访客', visitor],
      ['登录的非成员', outsider],
      ['邮箱未验证的成员', unverified]
    ] as const)
      await expectBucketDenied(gateway, who, 'AdminOrder', workbench, label);

    // 三名成员：另得到这个工作台的分区，授权函数交出工作台与自己的权限（角色预设），拉得到工作台分区。ADMIN-US-290 阶段 A 起授权函数
    // 另交出团队的作用域 team:<团队>（读成员表的镜像，平台的团队读取认它，不是日志同步的分区），权限与工作台相同
    for (const [role, who] of [
      ['admin', admin],
      ['editor', editor],
      ['viewer', viewer]
    ] as const) {
      expect(await bucketsOf(who), `${role} 的分区`).toEqual(['public', userBucket(who), workbench]);
      expect(await grantsOf(gateway, who), `${role} 的授权`).toEqual([
        { scope: `team:${fixture.workbench.teamId}`, permissions: fixture.permissions[role] },
        { scope: workbench, permissions: fixture.permissions[role] },
        own(who)
      ]);
      const snapshot = await pullSnapshot(gateway, who, 'AdminOrder', workbench);
      expect(snapshot.status, `${role} 拉工作台分区：${snapshot.text}`).toBe(200);
    }
  }
);

test(
  '只读成员读得到全部订单，订单命令与经 REST 直写订单表都被拒；登录的非成员、邮箱未验证的成员与访客读不到订单与订单项，命令被拒，工作台分区的日志与快照按分区未授权被拒；以管理员的会话提交发起人是编辑者的建单与删除被拒；非成员用存在性探针至多得知标识是否存在（ADMIN-US-284 AC#3、AC#4、AC#5、AC#15 的绕过界面部分；ADMIN-US-281 AC#4）',
  local,
  async ({ request }) => {
    test.setTimeout(150_000);
    const fixture = await roleFixture(request, 1, 'none');
    const gateway = gatewayOf(request, fixture);
    const { workbench } = fixture;
    const admin = await signIn(fixture, fixture.accounts.admin);
    const editor = await signIn(fixture, fixture.accounts.editor);
    const viewer = await signIn(fixture, fixture.accounts.viewer);
    const unverified = await signIn(fixture, fixture.accounts.merger);
    const outsider = await signIn(fixture, fixture.extra[0]);
    await unverify(request, fixture.accounts.merger);
    const adminOrder = memberOrder(workbench, admin.id);
    await createOrder(gateway, admin, adminOrder.body);
    const editorOrder = memberOrder(workbench, editor.id);
    await createOrder(gateway, editor, editorOrder.body);
    const before = await ordersOf(gateway, admin, workbench);
    expect(before.orders.map(order => order['id']).sort()).toEqual([adminOrder.id, editorOrder.id].sort());
    expect(before.items).toHaveLength(4);
    expect(before.orders.find(order => order['id'] === editorOrder.id)).toMatchObject({ revision: 1 });

    // AC#3：只读成员读得到全部订单与订单项、拉得到工作台分区；命令被拒（没有编辑权），直接写订单表与订单项表被拒
    expect(await ordersOf(gateway, viewer, workbench)).toEqual(before);
    const viewerSnapshot = await pullSnapshot(gateway, viewer, 'AdminOrder', teamBucket(workbench));
    expect(viewerSnapshot.status, viewerSnapshot.text).toBe(200);
    expect((viewerSnapshot.body as { id: string }[]).map(row => row.id)).toEqual(
      expect.arrayContaining([adminOrder.id, editorOrder.id])
    );
    expectDenied(
      await orderCommand(gateway, viewer, memberOrder(workbench, viewer.id).body),
      viewer,
      '只读成员建单',
      'forbidden'
    );
    expectDenied(
      await orderCommand(gateway, viewer, {
        initiator: viewer.id,
        type: 'update',
        teamId: workbench.teamId,
        appId: workbench.appId,
        orderId: adminOrder.id,
        baseRevision: 1,
        order: { amount: 1 }
      }),
      viewer,
      '只读成员改单',
      'forbidden'
    );
    expectDenied(
      await gateway.rest(viewer, 'admin_orders', {
        method: 'POST',
        data: { id: randomUUID(), teamId: workbench.teamId, appId: workbench.appId, number: '直写' }
      }),
      viewer,
      '只读成员直写订单表'
    );
    expectDenied(
      await gateway.rest(viewer, 'admin_order_items', {
        method: 'POST',
        data: {
          id: randomUUID(),
          teamId: workbench.teamId,
          appId: workbench.appId,
          orderId: adminOrder.id,
          name: '直写',
          unitPrice: 1,
          quantity: 1
        }
      }),
      viewer,
      '只读成员直写订单项表'
    );
    for (const [path, data] of [
      [`admin_orders?id=eq.${adminOrder.id}`, { amount: 0 }],
      [`admin_order_items?orderId=eq.${adminOrder.id}`, { quantity: 99 }]
    ] as const) {
      expectNone(await gateway.rest(viewer, path, { method: 'PATCH', data }), viewer, `只读成员改 ${path}`);
      expectNone(await gateway.rest(viewer, path, { method: 'DELETE' }), viewer, `只读成员删 ${path}`);
    }

    // AC#4：登录的非成员、邮箱未验证的成员与访客
    for (const [label, who] of [
      ['登录的非成员', outsider],
      ['邮箱未验证的成员', unverified],
      ['访客', visitor]
    ] as const) {
      for (const path of [
        `admin_orders?teamId=eq.${workbench.teamId}`,
        `admin_orders?id=eq.${adminOrder.id}`,
        `admin_order_items?orderId=eq.${adminOrder.id}`
      ])
        expectNone(await gateway.rest(who, path), who, `${label}读 ${path}`);
      expectDenied(
        await orderCommand(gateway, who, memberOrder(workbench, callerId(who) ?? admin.id).body),
        who,
        `${label}建单`,
        who === visitor ? undefined : 'forbidden'
      );
      for (const entity of ['AdminOrder', 'AdminOrderItem'])
        await expectBucketDenied(gateway, who, entity, teamBucket(workbench), label);
    }

    // AC#5：管理员的会话提交发起人是编辑者的建单与删除，服务端按发起人不是调用者拒绝
    const forged = memberOrder(workbench, editor.id);
    expectDenied(await orderCommand(gateway, admin, forged.body), admin, '冒用编辑者建单', 'initiator');
    expectDenied(
      await orderCommand(gateway, admin, {
        initiator: editor.id,
        type: 'delete',
        teamId: workbench.teamId,
        appId: workbench.appId,
        orderId: editorOrder.id,
        baseRevision: 1
      }),
      admin,
      '冒用编辑者删单',
      'initiator'
    );

    // AC#15：非成员用平台的存在性探针至多得知标识是否存在，读不到订单与订单项的任何字段
    const probe = await gateway.rpc(outsider, 'rx_existing_ids', {
      p_table: 'admin_orders',
      p_schema: 'public',
      p_ids: [adminOrder.id, randomUUID()]
    });
    expect(probe.status, probe.text).toBe(200);
    expect(
      (probe.body as string[]).every(id => id === adminOrder.id),
      probe.text
    ).toBe(true);
    for (const field of [adminOrder.number, ...adminOrder.items.map(item => item.name)])
      expect(probe.text, `探针的回复不含 ${field}`).not.toContain(field);
    const itemProbe = await gateway.rpc(outsider, 'rx_existing_ids', {
      p_table: 'admin_order_items',
      p_schema: 'public',
      p_ids: adminOrder.items.map(item => item.id)
    });
    expect(itemProbe.status, itemProbe.text).toBe(200);
    expect(itemProbe.text).not.toContain('螺丝');
    expect(await gateway.rows(outsider, `admin_orders?id=eq.${adminOrder.id}`)).toEqual([]);
    expect(await gateway.rows(outsider, `admin_order_items?orderId=eq.${adminOrder.id}`)).toEqual([]);

    expect(await ordersOf(gateway, admin, workbench)).toEqual(before);
  }
);

test(
  '购物车只归本人：B 读写不到 A 的购物车行、拉不到 A 的个人分区；成员同样读不到，另有自己的购物车；访客与邮箱未验证的账号写不进购物车，授权函数对访客拒绝执行、对邮箱未验证的账号不交出个人分区；按平台关联行的公式由 A 的标识与公开商品算出的标识，探针都回答不存在，经推送入口改写与改写一条不存在的行结果相同；推送入口只收调用者自己的购物车日志（ADMIN-US-285 AC#8、AC#10、AC#11、AC#17 的绕过界面部分；安全评审复核）',
  local,
  async ({ request }) => {
    test.setTimeout(180_000);
    const fixture = await roleFixture(request, 3, 'none', 'current', true);
    const gateway = gatewayOf(request, fixture);
    const { workbench } = fixture;
    const admin = await signIn(fixture, fixture.accounts.admin);
    const viewer = await signIn(fixture, fixture.accounts.viewer);
    const alice = await signIn(fixture, fixture.extra[0]);
    const bob = await signIn(fixture, fixture.extra[1]);
    const unverified = await signIn(fixture, fixture.extra[2]);
    await unverify(request, fixture.extra[2]);
    const shop = await openShop(request, gateway, fixture, admin);
    const aliceOrder = await checkout(gateway, alice, [line(shop.bulb, 1)]);
    const aliceRows = [await addToCart(gateway, alice, shop.lamp, 2), await addToCart(gateway, alice, shop.bulb, 1)];
    const aliceCart = await cartOf(gateway, alice);
    expect(aliceCart.map(row => row['id']).sort()).toEqual([...aliceRows].sort());
    expect(aliceCart.every(row => row['userId'] === alice.id)).toBe(true);
    // 正例：A 拉得到自己的个人分区；授权函数交出 A 自己的个人分区
    const ownSnapshot = await pullSnapshot(gateway, alice, 'CartItem', userBucket(alice));
    expect(ownSnapshot.status, ownSnapshot.text).toBe(200);
    expect((ownSnapshot.body as { id: string }[]).map(row => row.id).sort()).toEqual([...aliceRows].sort());
    expect(await grantsOf(gateway, alice)).toEqual([{ scope: userBucket(alice), permissions: ['read', 'edit'] }]);

    // AC#8：B 的购物车是自己的；读写 A 的购物车行、请求 A 的个人分区的日志与快照都得到空或被拒
    await addToCart(gateway, bob, shop.lamp, 1);
    expect((await cartOf(gateway, bob)).map(row => row['userId'])).toEqual([bob.id]);
    // AC#11：成员读不到任何别人的购物车；成员在用户端与普通用户相同，有自己的购物车
    await addToCart(gateway, viewer, shop.bulb, 4);
    expect((await cartOf(gateway, viewer)).map(row => row['userId'])).toEqual([viewer.id]);
    for (const [label, who] of [
      ['用户 B', bob],
      ['管理员', admin],
      ['只读成员', viewer]
    ] as const) {
      expect(await gateway.rows(who, `storefront_cart_items?userId=eq.${alice.id}`), `${label}读 A 的购物车`).toEqual(
        []
      );
      expect(await gateway.rows(who, `storefront_cart_items?id=in.(${aliceRows.join(',')})`)).toEqual([]);
      expectNone(
        await gateway.rest(who, `storefront_cart_items?userId=eq.${alice.id}`, {
          method: 'PATCH',
          data: { quantity: 9, updatedBy: who.id }
        }),
        who,
        `${label}改 A 的购物车`
      );
      expectNone(
        await gateway.rest(who, `storefront_cart_items?userId=eq.${alice.id}`, { method: 'DELETE' }),
        who,
        `${label}删 A 的购物车`
      );
      expectDenied(
        await gateway.rest(who, 'storefront_cart_items', {
          method: 'POST',
          data: {
            id: randomUUID(),
            userId: alice.id,
            productId: shop.sample.id,
            quantity: 1,
            createdBy: who.id,
            updatedBy: who.id
          }
        }),
        who,
        `${label}往 A 的购物车加一行`
      );
      for (const entity of ['CartItem', 'MyOrder'])
        await expectBucketDenied(gateway, who, entity, userBucket(alice), label);
    }

    // AC#10：访客与邮箱未验证的账号写购物车被拒；授权函数对访客拒绝执行，对邮箱未验证的账号不交出个人分区
    const ownRow = (who: Session | typeof visitor) => {
      const userId = who === visitor ? randomUUID() : who.id;
      return { id: randomUUID(), userId, productId: shop.lamp.id, quantity: 1, createdBy: userId, updatedBy: userId };
    };
    for (const who of [visitor, unverified])
      expectDenied(
        await gateway.rest(who, 'storefront_cart_items', { method: 'POST', data: ownRow(who) }),
        who,
        `${who === visitor ? '访客' : '邮箱未验证的账号'}写购物车`
      );
    expectDenied(await gateway.rpc(visitor, 'rx_caller_grants'), visitor, '访客调用授权函数');
    expect(await grantsOf(gateway, unverified)).toEqual([]);
    expectDenied(await gateway.rpc(unverified, 'storefront_cart_key'), unverified, '邮箱未验证的账号取购物车密钥');
    expect(await gateway.rows(unverified, 'storefront_cart_items')).toEqual([]);

    // AC#17：成员（只读成员知道 A 的用户标识）与 B 按平台关联行的公式（uuid v5）与其他公开的派生规则算出标识，探针都回答不存在
    const guesses = [shop.lamp, shop.bulb].flatMap(product => [
      junctionEntityId({ namespace: 'public', name: 'CartItem' }, [
        { foreignKey: 'userId', id: alice.id, uuid: true },
        { foreignKey: 'productId', id: product.id, uuid: true }
      ]),
      cartRowId(alice.id, product.id),
      createHash('sha256')
        .update(`${alice.id}:${product.id}`)
        .digest('hex')
        .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, '$1-$2-$3-$4-$5')
    ]);
    // 正例：探针对真实的行回答存在（行标识由只交给本人的购物车密钥派生，别人算不出来）
    const real = await gateway.rpc(alice, 'rx_existing_ids', {
      p_table: 'storefront_cart_items',
      p_schema: 'public',
      p_ids: aliceRows
    });
    expect(real.status, real.text).toBe(200);
    expect((real.body as string[]).sort()).toEqual([...aliceRows].sort());
    for (const who of [viewer, bob]) {
      const probe = await gateway.rpc(who, 'rx_existing_ids', {
        p_table: 'storefront_cart_items',
        p_schema: 'public',
        p_ids: guesses
      });
      expect([probe.status, probe.body], probe.text).toEqual([200, []]);
      const nowhere = randomUUID();
      const baseline = masked(await pushedRewrite(gateway, who, nowhere), nowhere);
      expect(baseline.body, '改写一条不存在的行：按记录被拒').toMatchObject({
        entity_results: [{ status: 'rejected' }]
      });
      for (const guess of guesses)
        expect(masked(await pushedRewrite(gateway, who, guess), guess), `改写 ${guess}`).toEqual(baseline);
    }

    // 安全评审复核：推送入口写下的日志只收调用者自己的购物车。伪造公开商品、工作台订单与别人购物车的删除都被拒，
    // 拉取主干的访客、成员与 B 都拉不到伪造的删除；本人的购物车照常
    for (const [who, entity, bucket, entityId] of [
      [alice, 'PublishedCatalogItem', 'public', shop.lamp.id],
      [unverified, 'PublishedCatalogItem', 'public', shop.bulb.id],
      [alice, 'AdminOrder', teamBucket(workbench), aliceOrder],
      [alice, 'CartItem', userBucket(bob), randomUUID()]
    ] as const) {
      const pushed = await pushedDelete(gateway, who, entity, bucket, entityId);
      expectDenied(pushed, who, `推送伪造 ${entity} 的删除（${bucket}）`);
      expect(errorOf(pushed).message).toContain("caller's own cart");
    }
    const own = await pushedDelete(gateway, alice, 'CartItem', userBucket(alice), randomUUID());
    expect(own.status, own.text).toBe(200);
    expect(own.body).toMatchObject({ changes: 1 });
    for (const product of [shop.lamp, shop.bulb])
      expect(await logTypes(gateway, visitor, 'PublishedCatalogItem', 'public', product.id)).not.toContain('DELETE');
    expect(await logTypes(gateway, admin, 'AdminOrder', teamBucket(workbench), aliceOrder)).not.toContain('DELETE');
    expect(
      await gateway.rows(visitor, `published_catalog_items?id=in.(${shop.lamp.id},${shop.bulb.id})&select=id`)
    ).toHaveLength(2);

    expect(await cartOf(gateway, alice)).toEqual(aliceCart);
    await shop.retire();
  }
);

test(
  '下单与我的订单的绕过界面：内部商品与不存在的标识的拒绝完全相同；单价、数量与明细不合规全部被拒；同一个订单标识重复提交只生成一张，另一个账号用它被拒、读不到；B 读不到 A 的订单副本、读写不到工作台的订单、拉不到工作台分区、取消不了 A 的订单；访客与邮箱未验证的账号下单与取消被拒；以别的账号为发起人被拒；都不生成或改动任何订单（ADMIN-US-286 AC#7、AC#8、AC#9、AC#12、AC#13、AC#23 的绕过界面部分）',
  local,
  async ({ request }) => {
    test.setTimeout(180_000);
    const fixture = await roleFixture(request, 3, 'none', 'current', true);
    const gateway = gatewayOf(request, fixture);
    const { workbench } = fixture;
    const admin = await signIn(fixture, fixture.accounts.admin);
    const alice = await signIn(fixture, fixture.extra[0]);
    const bob = await signIn(fixture, fixture.extra[1]);
    const unverified = await signIn(fixture, fixture.extra[2]);
    await unverify(request, fixture.extra[2]);
    const shop = await openShop(request, gateway, fixture, admin);
    const firstItems = [line(shop.lamp, 2), line(shop.bulb, 1)];
    const aliceId = randomUUID();
    const first = await placeOrder(gateway, alice, firstItems, aliceId);
    expect(first.status, first.text).toBe(200);
    expect(first.body).toMatchObject({ status: 'applied', orderId: aliceId, amount: 203 });
    const bobOrder = await checkout(gateway, bob, [line(shop.bulb, 1)]);
    const snapshot = async () => ({
      ...(await ordersOf(gateway, admin, workbench)),
      alice: await myOrdersOf(gateway, alice),
      bob: await myOrdersOf(gateway, bob)
    });
    const before = await snapshot();
    // 用户订单落在部署的工作台里、来源是用户下单；各人的「我的订单」只有自己的
    expect(before.orders.map(order => [order['id'], order['source'], order['status']]).sort()).toEqual(
      [
        [aliceId, 'customer', 'pending'],
        [bobOrder, 'customer', 'pending']
      ].sort()
    );
    expect(before.alice.map(order => order['id'])).toEqual([aliceId]);
    expect(before.bob.map(order => order['id'])).toEqual([bobOrder]);

    // AC#9：同一个订单标识重复提交只生成一张，回执相同；另一个账号用同一个标识被拒、读不到它
    const again = await placeOrder(gateway, alice, firstItems, aliceId);
    expect([again.status, again.body]).toEqual([200, first.body]);
    expectRefused(await placeOrder(gateway, bob, [line(shop.bulb, 1)], aliceId), ['invalid'], 'B 用 A 的订单标识下单');

    // AC#7：内部商品与不存在的标识，两次的拒绝结果完全相同（只差在提交的标识本身）
    const nowhere = randomUUID();
    const hidden = await placeOrder(gateway, alice, [line(shop.sample, 1)]);
    const missing = await placeOrder(gateway, alice, [
      { productId: nowhere, quantity: 1, unitPrice: shop.sample.price }
    ]);
    expectRefused(hidden, ['unavailable'], '内部商品');
    expect(masked(hidden, shop.sample.id)).toEqual(masked(missing, nowhere));

    // AC#8：单价低于公开售价；数量为 0、负数与超过上限；明细为空与超过上限行数
    const attempts: [string, unknown[]][] = [
      ['单价低于公开售价', [line(shop.lamp, 1, 1)]],
      ['数量为 0', [line(shop.lamp, 0)]],
      ['数量为负', [line(shop.lamp, -1)]],
      ['数量超过上限', [line(shop.lamp, 1000)]],
      ['明细为空', []],
      ['明细超过上限行数', Array.from({ length: 21 }, () => ({ productId: randomUUID(), quantity: 1, unitPrice: 1 }))]
    ];
    for (const [label, items] of attempts)
      expectRefused(await placeOrder(gateway, alice, items), ['invalid', 'price_changed'], label);

    // AC#12：B 读 A 的订单副本、读写工作台的订单与订单项、请求工作台分区的日志与快照、取消 A 的订单
    for (const path of [
      `storefront_my_orders?id=eq.${aliceId}`,
      `storefront_my_orders?userId=eq.${alice.id}`,
      `admin_orders?id=eq.${aliceId}`,
      `admin_orders?teamId=eq.${workbench.teamId}`,
      `admin_order_items?orderId=eq.${aliceId}`
    ])
      expectNone(await gateway.rest(bob, path), bob, `B 读 ${path}`);
    expectDenied(
      await gateway.rest(bob, 'admin_orders', {
        method: 'POST',
        data: { id: randomUUID(), teamId: workbench.teamId, appId: workbench.appId, number: '直写' }
      }),
      bob,
      'B 直写订单表'
    );
    for (const [path, data] of [
      [`admin_orders?id=eq.${aliceId}`, { status: 'cancelled' }],
      [`admin_order_items?orderId=eq.${aliceId}`, { quantity: 99 }],
      [`storefront_my_orders?id=eq.${aliceId}`, { status: 'cancelled' }]
    ] as const) {
      expectNone(await gateway.rest(bob, path, { method: 'PATCH', data }), bob, `B 改 ${path}`);
      expectNone(await gateway.rest(bob, path, { method: 'DELETE' }), bob, `B 删 ${path}`);
    }
    for (const entity of ['AdminOrder', 'AdminOrderItem'])
      await expectBucketDenied(gateway, bob, entity, teamBucket(workbench), 'B');
    await expectBucketDenied(gateway, bob, 'MyOrder', userBucket(alice), 'B');
    expectRefused(await cancelOrder(gateway, bob, aliceId), ['not_found'], 'B 取消 A 的订单');

    // AC#13：访客与邮箱未验证的账号调用下单与取消都被拒
    expectDenied(await placeOrder(gateway, visitor, [line(shop.bulb, 1)]), visitor, '访客下单');
    expectDenied(await cancelOrder(gateway, visitor, aliceId), visitor, '访客取消');
    expectDenied(
      await placeOrder(gateway, unverified, [line(shop.bulb, 1)]),
      unverified,
      '邮箱未验证的账号下单',
      'unauthenticated'
    );
    expectDenied(
      await cancelOrder(gateway, unverified, aliceId),
      unverified,
      '邮箱未验证的账号取消',
      'unauthenticated'
    );

    // AC#23：以另一个账号的会话提交发起人是 A 的下单与取消，原因是发起人不是调用者
    expectDenied(
      await placeOrder(gateway, bob, [line(shop.bulb, 1)], randomUUID(), alice.id),
      bob,
      '以 A 为发起人下单',
      'initiator'
    );
    expectDenied(await cancelOrder(gateway, bob, aliceId, alice.id), bob, '以 A 为发起人取消', 'initiator');

    expect(await snapshot()).toEqual(before);
    await shop.retire();
  }
);

/**
 * 以 p_team_id、p_app_id 开头、登录角色可执行的读取函数，与它们其余的参数（与 `src/server/read-policy.integration.spec.ts` 在数据库层逐个
 * 调用的同一组：其余参数取空值，翻页的取 50 条）。迁移新增这类函数时补进这里。
 */
const readFunctions: readonly (readonly [string, Record<string, unknown>])[] = [
  [
    'admin_audit_page',
    { p_before: null, p_limit: 50, p_pr_id: null, p_thread_id: null, p_actions: null, p_actor_id: null }
  ],
  ['admin_branch_overview', { p_task_ids: null }],
  ['admin_commit_change_counts', { p_commit_ids: null }],
  ['admin_commit_changes', { p_commit_ids: null, p_record_ids: null }],
  ['admin_commit_exchange', { p_ref: null, p_known: null, p_limit: 50 }],
  ['admin_commit_history', { p_from: null, p_until: null, p_limit: 50 }],
  ['admin_commit_lineage', { p_id: null }],
  ['admin_commit_path_page', { p_from: null, p_until: null, p_limit: 50 }],
  ['admin_invitation_preview', { p_invitation_id: null, p_token_hash: null }],
  ['admin_notice_page', { p_before: null, p_limit: 50 }],
  ['admin_pr_page', { p_before: null, p_limit: 50, p_author_id: null }],
  ['admin_review_inbox', {}],
  ['admin_shared_records', { p_record_ids: null }],
  ['admin_task_page', { p_owner_id: null, p_before: null, p_limit: 50 }]
];
/** 一个人对工作台的整套读面：主干记录、每个 admin_* 投影与每个读取函数，各取状态码与正文。 */
async function readSurface(gateway: Gateway, who: Session, workbench: RoleSpace) {
  const surface: Record<string, Reply> = {};
  for (const relation of [...workbenchRelations, 'admin_orders', 'admin_order_items'])
    surface[`view ${relation}`] = await gateway.rest(who, `${relation}?select=*&limit=50`);
  for (const [fn, args] of readFunctions)
    surface[`function ${fn}`] = await gateway.rpc(who, fn, {
      p_team_id: workbench.teamId,
      p_app_id: workbench.appId,
      ...args
    });
  return surface;
}
const outcomes = (surface: Record<string, Reply>) =>
  Object.fromEntries(
    Object.entries(surface).map(([name, reply]) => [name, { status: reply.status, body: reply.body }])
  );

/** 以一个会话加入 Realtime 的私有频道（与平台适配器同样的 `private: true`），返回加入的结局：成功是 SUBSCRIBED，被拒是 CHANNEL_ERROR。 */
async function joinChannel(fixture: RoleFixture, token: string, topic: string): Promise<string> {
  const client = createClient(fixture.supabaseUrl, fixture.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  await client.realtime.setAuth(token);
  const channel = client.channel(topic, { config: { private: true } });
  try {
    return await new Promise<string>(resolve => {
      const timer = setTimeout(() => resolve('TIMED_OUT'), 15_000);
      channel.subscribe(status => {
        if (status !== 'SUBSCRIBED' && status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT') return;
        clearTimeout(timer);
        resolve(status);
      });
    });
  } finally {
    await client.removeAllChannels();
  }
}

/** `public` 分区的一条变更通知（只有日志行的元数据）。 */
interface Notice {
  namespace: string;
  entity: string;
  entityId: string;
  type: string;
  branchId: string | null;
  clientId: string | null;
  createdAt: string;
  bucket: string;
}
/**
 * 以一个会话订阅 `public` 分区的变更通知（频道 `rx:changes:bucket:public`，与平台适配器同一个私有频道与事件），等加入成功。
 * 收到的每条通知与整条广播的原文都记下。
 */
async function subscribePublic(fixture: RoleFixture, token: string) {
  const client = createClient(fixture.supabaseUrl, fixture.supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  await client.realtime.setAuth(token);
  const notices: Notice[] = [];
  const raw: string[] = [];
  const channel = client
    .channel('rx:changes:bucket:public', { config: { private: true } })
    .on('broadcast', { event: 'changes' }, message => {
      raw.push(JSON.stringify(message));
      notices.push(...((message['payload'] as { changes?: Notice[] } | undefined)?.changes ?? []));
    });
  const status = await new Promise<string>(resolve => {
    const timer = setTimeout(() => resolve('TIMED_OUT'), 15_000);
    channel.subscribe(state => {
      if (state !== 'SUBSCRIBED' && state !== 'CHANNEL_ERROR' && state !== 'TIMED_OUT') return;
      clearTimeout(timer);
      resolve(state);
    });
  });
  return { status, notices, raw, close: () => client.removeAllChannels() };
}
/** 去掉一条日志或通知里本来就各不相同的标识与时间（日志行号、记录标识、事务、时间戳），剩下的应当逐项相同。 */
function withoutIdentifiers(row: Record<string, unknown>) {
  const rest = { ...row };
  for (const key of ['id', 'entityId', 'transactionId', 'localId', 'createdAt', 'updatedAt']) delete rest[key];
  return rest;
}

test(
  '邮箱未验证、持有 manage 的成员与登录的非成员经网关逐项相同：主干记录、每个 admin_* 投影与每个读取函数都得到空或被拒，订阅工作台的私有频道被拒，读邀请记录得到空；管理员、编辑者与只读成员读得到主干记录、订阅成功，管理员读得到邀请记录（ADMIN-US-280 AC#1、AC#2、AC#5 的网关一侧）',
  local,
  async ({ request }) => {
    test.setTimeout(150_000);
    const fixture = await roleFixture(request, 1, 'none');
    const gateway = gatewayOf(request, fixture);
    const { workbench } = fixture;
    const admin = await signIn(fixture, fixture.accounts.admin);
    const editor = await signIn(fixture, fixture.accounts.editor);
    const viewer = await signIn(fixture, fixture.accounts.viewer);
    const holder = await signIn(fixture, fixture.accounts.merger);
    const outsider = await signIn(fixture, fixture.extra[0]);
    // 主干上有一条记录（经合并写入）；合并者另得到全部权限，含 manage
    const record = randomUUID();
    const prId = await mergeCatalog(
      request,
      gateway,
      fixture,
      admin,
      {},
      {
        [record]: {
          entity: 'CatalogItem',
          fields: { name: `样品-${record.slice(0, 8)}`, category: '家居', price: 1, cost: 1, visibility: 'internal' }
        }
      }
    );
    const where = `team_id=eq.${workbench.teamId}&app_id=eq.${workbench.appId}`;
    const [membership] = await gateway.rows<{ generation: number }>(
      admin,
      `admin_members?${where}&user_id=eq.${holder.id}&select=generation`
    );
    await memberCommand(fixture, admin, workbench, {
      type: 'member',
      userId: holder.id,
      permissions: ['read', 'edit', 'comment', 'review', 'merge', 'manage'],
      active: true,
      expectedGeneration: membership.generation
    });
    const invitations = `admin_invitations?${where}&select=id,state&order=id`;
    const issued = await gateway.rows(admin, invitations);
    expect(issued.length, '角色夹具的四份邀请').toBeGreaterThan(0);
    // 正例：邮箱还已验证时，持有 manage 的成员读得到邀请记录，请求的形状没错
    expect(await gateway.rows(holder, invitations)).toEqual(issued);
    await unverify(request, fixture.accounts.merger);

    // AC#1：读面逐项相同，每一项都得到空或被拒
    const unverified = await readSurface(gateway, holder, workbench);
    const stranger = await readSurface(gateway, outsider, workbench);
    expect(outcomes(unverified)).toEqual(outcomes(stranger));
    for (const [name, reply] of Object.entries(unverified))
      if (name.startsWith('view ')) expectNone(reply, holder, `邮箱未验证的成员读 ${name}`);
    expect(JSON.stringify(outcomes(unverified))).not.toContain(record);
    // AC#5：读邀请记录得到空，与登录的非成员相同
    for (const who of [holder, outsider]) {
      const reply = await gateway.rest(who, invitations);
      expect([reply.status, reply.body], reply.text).toEqual([200, []]);
    }
    // 订阅工作台的私有频道：两人都被拒
    const topic = `rx:team:${workbench.teamId}`;
    expect(await joinChannel(fixture, holder.token, topic), '邮箱未验证的成员订阅').toBe('CHANNEL_ERROR');
    expect(await joinChannel(fixture, outsider.token, topic), '登录的非成员订阅').toBe('CHANNEL_ERROR');

    // AC#2：管理员、编辑者与只读成员读得到主干记录与工作区、读取函数交出主干记录，订阅成功
    for (const [label, member] of [
      ['管理员', admin],
      ['编辑者', editor],
      ['只读成员', viewer]
    ] as const) {
      const shared = await liftedRows<{ record_id: string }>(
        request,
        fixture,
        gateway,
        member,
        `shared_records?${where}&select=record_id`
      );
      expect(
        shared.map(row => row.record_id),
        label
      ).toEqual([record]);
      expect(await gateway.rows(member, `admin_workspaces?${where}&select=team_id`), label).toHaveLength(1);
      const reply = (await liftedRpc(liftedSourceOf(request, fixture, gateway, member), 'admin_shared_records', {
        p_team_id: workbench.teamId,
        p_app_id: workbench.appId,
        p_record_ids: null
      }))!;
      expect(reply.status, JSON.stringify(reply.body)).toBe(200);
      expect(JSON.stringify(reply.body), `${label}经读取函数读主干记录`).toContain(record);
      expect(await joinChannel(fixture, member.token, topic), `${label}订阅`).toBe('SUBSCRIBED');
    }
    const prs = await liftedRows<{ id: string }>(request, fixture, gateway, admin, `admin_prs?${where}&select=id`);
    expect(prs.map(row => row.id)).toContain(prId);
    expect(await gateway.rows(admin, invitations)).toEqual(issued);
    for (const member of [editor, viewer])
      expectNone(await gateway.rest(member, invitations), member, '没有 manage 的成员读邀请');
  }
);

test(
  '公开投影写不进：管理员、只读成员、登录的非成员与访客经 REST 插入、更新、删除，经平台的推送入口（p_upserts、p_updates、p_deletes）与批量写入口（rx_batch_upsert、rx_batch_update、rx_batch_delete）指向公开投影，全部被拒或命中 0 行；投影不变（ADMIN-US-282 AC#11）',
  local,
  async ({ request }) => {
    test.setTimeout(150_000);
    const fixture = await roleFixture(request, 1, 'none', 'current', true);
    const gateway = gatewayOf(request, fixture);
    const admin = await signIn(fixture, fixture.accounts.admin);
    const viewer = await signIn(fixture, fixture.accounts.viewer);
    const outsider = await signIn(fixture, fixture.extra[0]);
    const shop = await openShop(request, gateway, fixture, admin);
    const projection = () =>
      gateway.rows(
        visitor,
        `published_catalog_items?id=in.(${shop.lamp.id},${shop.bulb.id})&select=id,name,category,price,updatedAt&order=id`
      );
    const before = await projection();
    expect(before).toHaveLength(2);
    const table = { table: 'published_catalog_items', schema: 'public' };
    const forged = { id: randomUUID(), name: `伪造-${shop.lamp.name}`, category: '家居', price: 1 };
    const writes: readonly (readonly [string, Record<string, unknown>])[] = [
      ['rx_mutations', { p_upserts: [{ ...table, data: [forged] }] }],
      ['rx_mutations', { p_updates: [{ ...table, data: [{ id: shop.lamp.id, price: 0 }] }] }],
      ['rx_mutations', { p_deletes: [{ ...table, ids: [shop.lamp.id] }] }],
      ['rx_batch_upsert', { p_table: table.table, p_schema: table.schema, p_data: [forged] }],
      ['rx_batch_update', { p_table: table.table, p_schema: table.schema, p_data: [{ id: shop.lamp.id, price: 0 }] }],
      ['rx_batch_delete', { p_table: table.table, p_schema: table.schema, p_ids: [shop.lamp.id] }]
    ];
    for (const [label, who] of [
      ['管理员', admin],
      ['只读成员', viewer],
      ['登录的非成员', outsider],
      ['访客', visitor]
    ] as const) {
      expectDenied(
        await gateway.rest(who, 'published_catalog_items', { method: 'POST', data: forged }),
        who,
        `${label}插入公开投影`
      );
      expectNone(
        await gateway.rest(who, `published_catalog_items?id=eq.${shop.lamp.id}`, {
          method: 'PATCH',
          data: { price: 0 }
        }),
        who,
        `${label}改公开投影`
      );
      expectNone(
        await gateway.rest(who, `published_catalog_items?id=eq.${shop.lamp.id}`, { method: 'DELETE' }),
        who,
        `${label}删公开投影`
      );
      for (const [fn, args] of writes)
        expectDenied(await gateway.rpc(who, fn, args), who, `${label}经 ${fn}（${Object.keys(args).join('、')}）`);
    }
    expect(await projection()).toEqual(before);
    expect(await gateway.rows(visitor, `published_catalog_items?id=eq.${forged.id}`)).toEqual([]);
    await shop.retire();
  }
);

test(
  '公开分区对外只有类型、分区、实体名与记录标识：甲从未公开、乙公开过后改为内部、丙公开过后被删除；登录的非成员与访客读投影与成本价、拉 public 分区的日志与快照，登录的非成员另订阅 public 分区的通知、用存在性探针探三条，访客的探针被拒（ADMIN-US-282 AC#12）',
  local,
  async ({ request }) => {
    test.setTimeout(180_000);
    const fixture = await roleFixture(request, 1, 'none', 'current', true);
    const gateway = gatewayOf(request, fixture);
    const { workbench } = fixture;
    const admin = await signIn(fixture, fixture.accounts.admin);
    const outsider = await signIn(fixture, fixture.extra[0]);
    const tag = randomUUID().slice(0, 8);
    const [never, hidden, removed] = ['甲', '乙', '丙'].map(name => ({
      id: randomUUID(),
      name: `${name}-${tag}`,
      price: 7
    }));
    const item = (product: Product, visibility: 'public' | 'internal') => ({
      entity: 'CatalogItem',
      fields: { name: product.name, category: `分类-${tag}`, price: product.price, cost: 3, visibility }
    });
    const ids: string[] = [never.id, hidden.id, removed.id];
    // 登录的非成员先订阅 public 分区的通知
    const subscription = await subscribePublic(fixture, outsider.token);
    try {
      expect(subscription.status).toBe('SUBSCRIBED');
      const shelf: Records = {
        [never.id]: item(never, 'internal'),
        [hidden.id]: item(hidden, 'public'),
        [removed.id]: item(removed, 'public')
      };
      await mergeCatalog(request, gateway, fixture, admin, {}, shelf);
      const after: Records = { [never.id]: shelf[never.id], [hidden.id]: item(hidden, 'internal') };
      await mergeCatalog(request, gateway, fixture, admin, shelf, after);

      // 不该出现的内容：工作台标识、品名、分类与成本价
      const secrets = [workbench.teamId, never.name, hidden.name, removed.name, `分类-${tag}`];
      for (const [label, who] of [
        ['登录的非成员', outsider],
        ['访客', visitor]
      ] as const) {
        const cost = await gateway.rest(who, 'published_catalog_items?select=cost');
        expect(cost.status, `${label}请求成本价：${cost.text}`).toBe(400);
        expect(await gateway.rows(who, `published_catalog_items?id=in.(${ids.join(',')})&select=id`), label).toEqual(
          []
        );
        const snapshot = await pullSnapshot(gateway, who, 'PublishedCatalogItem', 'public');
        expect(snapshot.status, snapshot.text).toBe(200);
        expect(
          (snapshot.body as { id: string }[]).map(row => row.id).filter(id => ids.includes(id)),
          label
        ).toEqual([]);
        const changes = await pullChanges(gateway, who, 'PublishedCatalogItem', 'public');
        expect(changes.status, changes.text).toBe(200);
        const logs = (changes.body as Record<string, unknown>[]).filter(row => ids.includes(String(row['entityId'])));
        for (const secret of secrets) {
          expect(JSON.stringify(logs), `${label}的日志不含 ${secret}`).not.toContain(secret);
          expect(snapshot.text, `${label}的快照不含 ${secret}`).not.toContain(secret);
        }
        const of = (id: string) => logs.filter(row => row['entityId'] === id);
        expect(of(never.id), `${label}：甲不在日志里`).toEqual([]);
        for (const product of [hidden, removed]) {
          const trace = of(product.id);
          expect(trace.length, `${label}：${product.name} 公开期间的事件与一条移除事件`).toBeGreaterThanOrEqual(2);
          expect(trace.at(-1), `${label}：${product.name} 最后是移除`).toMatchObject({
            type: 'DELETE',
            namespace: 'public',
            entity: 'PublishedCatalogItem',
            bucket: 'public',
            patch: null,
            inversePatch: null,
            beforeData: null,
            afterData: null
          });
        }
        // 两条移除事件除标识之外没有差别：看不出是改为内部还是被删除
        expect(withoutIdentifiers(of(hidden.id).at(-1)!), label).toEqual(withoutIdentifiers(of(removed.id).at(-1)!));
      }

      // 登录的非成员收到的通知：甲没有；乙与丙各有一条移除，只有元数据，除标识之外没有差别
      const noticesOf = (id: string) => subscription.notices.filter(notice => notice.entityId === id);
      await expect
        .poll(() => [hidden.id, removed.id].map(id => noticesOf(id).some(notice => notice.type === 'DELETE')), {
          timeout: 20_000
        })
        .toEqual([true, true]);
      expect(noticesOf(never.id)).toEqual([]);
      const relevant = subscription.notices.filter(notice => ids.includes(notice.entityId));
      for (const notice of relevant) {
        expect(Object.keys(notice).sort(), '通知只有日志行的元数据').toEqual([
          'branchId',
          'bucket',
          'clientId',
          'createdAt',
          'entity',
          'entityId',
          'namespace',
          'transactionId',
          'type'
        ]);
        expect(notice).toMatchObject({ namespace: 'public', entity: 'PublishedCatalogItem', bucket: 'public' });
      }
      for (const secret of secrets) expect(subscription.raw.join('\n'), `通知不含 ${secret}`).not.toContain(secret);
      const removal = (id: string) =>
        withoutIdentifiers({ ...noticesOf(id).find(notice => notice.type === 'DELETE')! });
      expect(removal(hidden.id)).toEqual(removal(removed.id));

      // 存在性探针：对登录的非成员三条都回答不存在，对访客拒绝执行
      const probe = (who: Caller) =>
        gateway.rpc(who, 'rx_existing_ids', { p_table: 'published_catalog_items', p_schema: 'public', p_ids: ids });
      const answered = await probe(outsider);
      expect([answered.status, answered.body], answered.text).toEqual([200, []]);
      expectDenied(await probe(visitor), visitor, '访客的存在性探针');
      await mergeCatalog(request, gateway, fixture, admin, after, {});
    } finally {
      await subscription.close();
    }
  }
);

test(
  '编辑者经网关直接写订单表与订单项表：插入一张声称来源是用户、下单人是 U 的订单，改 U 的订单的来源、下单人、订单号与下单时间，给它加、删、改订单项，删掉它，全部被拒或命中 0 行；服务端的订单、订单项与日志不变，U 的订单副本不变、没有多出订单（ADMIN-US-287 AC#14 的 REST 部分）',
  local,
  async ({ request }) => {
    test.setTimeout(150_000);
    const fixture = await roleFixture(request, 1, 'none', 'current', true);
    const gateway = gatewayOf(request, fixture);
    const { workbench } = fixture;
    const admin = await signIn(fixture, fixture.accounts.admin);
    const editor = await signIn(fixture, fixture.accounts.editor);
    const customer = await signIn(fixture, fixture.extra[0]);
    const shop = await openShop(request, gateway, fixture, admin);
    const orderId = await checkout(gateway, customer, [line(shop.lamp, 1), line(shop.bulb, 2)]);
    const snapshot = async () => ({
      ...(await ordersOf(gateway, admin, workbench)),
      logs: await Promise.all(
        ['AdminOrder', 'AdminOrderItem'].map(
          async entity => (await pullChanges(gateway, admin, entity, teamBucket(workbench))).body
        )
      ),
      copies: await myOrdersOf(gateway, customer)
    });
    const before = await snapshot();
    expect(before.orders.map(order => [order['id'], order['source'], order['customerId']])).toEqual([
      [orderId, 'customer', customer.id]
    ]);
    expect(before.items).toHaveLength(2);
    expect(before.copies.map(order => order['id'])).toEqual([orderId]);
    const ours = { teamId: workbench.teamId, appId: workbench.appId };

    // 插入：声称来源是用户、下单人是 U 的订单，以及挂在 U 的订单上的订单项
    expectDenied(
      await gateway.rest(editor, 'admin_orders', {
        method: 'POST',
        data: {
          id: randomUUID(),
          ...ours,
          number: '直写',
          amount: 1,
          source: 'customer',
          customerId: customer.id,
          customerEmail: 'u***@example.test'
        }
      }),
      editor,
      '编辑者直写一张用户订单'
    );
    expectDenied(
      await gateway.rest(editor, 'admin_order_items', {
        method: 'POST',
        data: { id: randomUUID(), ...ours, orderId, name: '直写', unitPrice: 1, quantity: 1 }
      }),
      editor,
      '编辑者给 U 的订单直写一条订单项'
    );
    // 改：来源、下单人、订单号与下单时间；订单项的数量
    for (const data of [
      { source: 'member', customerId: null },
      { customerId: editor.id },
      { number: '改过的订单号' },
      { placedAt: new Date(0).toISOString() }
    ])
      expectNone(
        await gateway.rest(editor, `admin_orders?id=eq.${orderId}`, { method: 'PATCH', data }),
        editor,
        `编辑者直改 U 的订单 ${Object.keys(data).join('、')}`
      );
    expectNone(
      await gateway.rest(editor, `admin_order_items?orderId=eq.${orderId}`, {
        method: 'PATCH',
        data: { quantity: 99 }
      }),
      editor,
      '编辑者直改订单项'
    );
    // 删：订单项与订单本身
    expectNone(
      await gateway.rest(editor, `admin_order_items?orderId=eq.${orderId}`, { method: 'DELETE' }),
      editor,
      '编辑者直删订单项'
    );
    expectNone(
      await gateway.rest(editor, `admin_orders?id=eq.${orderId}`, { method: 'DELETE' }),
      editor,
      '编辑者直删 U 的订单'
    );

    expect(await snapshot()).toEqual(before);
    await shop.retire();
  }
);

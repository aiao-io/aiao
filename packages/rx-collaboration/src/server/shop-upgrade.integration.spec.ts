import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '../model.js';
import { assetSchema } from '../schema.testing.js';
import { applicationBaselineFile, type ApplicationBaseline } from './application.js';
import { asCaller } from './as-caller.testing.js';
import { verifyInstallSet } from './install-check.js';
import {
  changedItems,
  contentChange,
  contentOf,
  digestOf,
  overridesOf,
  type ContentChange
} from './install-digest.testing.js';
import { platformScripts } from './install.js';
import { CollaborationRepository } from './repository.js';
import { shopApplication, withShop } from './shop-application.testing.js';
import { shopReleases, unpackShopRelease, type ShopRelease } from './shop-releases.testing.js';
import {
  cartPayload,
  cartRowId,
  pushCart,
  type CartBatch,
  type CartPayload,
  type CartReceipt
} from './storefront-cart.testing.js';
import { installOn, registerUsers, startTestDatabase, type TestDatabase } from './test-database.testing.js';
import { installWatchingOverrides, person, serverLogUpgrade } from './upgrade.testing.js';

/**
 * 带商城的旧库升级之后，逐行比较（US-344 AC#8）。旧库用存下来的旧版安装文件造（`shop-releases.testing.ts`），不读 git 标签。
 * - 拆分前最后一版、v0.0.33、v0.0.31 装的库各升级一次，再连装两遍。订单回执、结算记录、变更日志、推送回执、同步登记和别的每一张表，原来就有的行
 *   一行不变（含时间）；函数、触发器、策略、视图、索引、序列与表的定义和授权（{@link digestOf}）只有下面写明的有差异。
 * - 这一版装的库带着数据连装三遍，什么都不变。
 * - 反例：应用基线漏掉一个函数替换，平台事务提交时那个函数就是平台的默认；视图、策略、索引、序列、表各改一处。上面的比较都认得出来。
 *
 * 有人在用时升级、退回、撤掉商城这些情形见 `install-upgrade.integration.spec.ts`。
 */
const unchanged: ContentChange = { tables: [], columns: {}, rows: {} };

/** 商城分出去之后改的：只有平台的协议标记，它跟着版本走。商城的迁移换了目录、补了核对，装出来的与分出去之前一样。 */
const sinceSplit = ['function rx_server_protocol()'];
/**
 * v0.0.33 之后、商城分出去之前改的：日志改由服务端写（平台 US-250），购物车的计数跟着挪到推送回执上，下单与推送先拿同一把购物车锁；
 * 商品的两个触发器函数改用通用的拒绝写法。
 */
const since0033 = [
  // 商城
  'function admin_private.check_catalog_item()',
  'function admin_private.count_cart_delete()',
  'function admin_private.count_cart_push()',
  'function admin_private.count_cart_write()',
  'function admin_private.guard_pushed_log()',
  'function admin_private.lock_cart_push()',
  'function admin_private.note_cart_client()',
  'function admin_private.note_cart_row(uuid)',
  'function admin_private.publish_catalog_item()',
  'function storefront_place_order(jsonb)',
  'trigger rx_push_client.admin_lock_cart_client',
  'trigger rx_push_client.admin_note_cart_client',
  'trigger rx_push_receipt.admin_count_cart_push',
  'trigger storefront_cart_items.lock_cart_push',
  // 平台
  'function rx_assert_push_integrity(jsonb,jsonb,jsonb,boolean,jsonb)',
  'function rx_batch_upsert(text,text,jsonb)',
  'function rx_branch_snapshots(jsonb)',
  'function rx_change_fingerprint(jsonb)',
  'function rx_change_fingerprint(text,text,text,text,timestamp with time zone)',
  'function rx_change_serialize_append()',
  'function rx_compare_pushed_rows(jsonb)',
  'function rx_edit_time(timestamp with time zone)',
  'function rx_enable_sync_for_table(text,text,text)',
  'function rx_excluded_rows()',
  'function rx_execute_batch_update(text,text,jsonb,boolean)',
  'function rx_finish_push(jsonb,jsonb,jsonb,jsonb,boolean)',
  'function rx_hidden_columns(oid)',
  'function rx_index_columns(oid)',
  'function rx_insert_branch_changes(jsonb,jsonb)',
  'function rx_insert_changes(jsonb)',
  'function rx_is_follow_up_change(integer)',
  'function rx_kept_change_logs()',
  'function rx_known_changes(jsonb)',
  'function rx_known_row(jsonb,jsonb,text,text,text)',
  'function rx_log_change_trigger()',
  'function rx_log_row_change(oid,text,text,jsonb,jsonb)',
  'function rx_mark_utc(jsonb,text[])',
  'function rx_merge_pending_changes()',
  'function rx_mutations(jsonb,jsonb,jsonb,boolean,jsonb,boolean,jsonb,uuid)',
  'function rx_mutations_apply_groups(jsonb,jsonb,text[],boolean,boolean,jsonb)',
  'function rx_mutations_replay_group(text,text,text,jsonb,boolean)',
  'function rx_old_values_differ(regclass,jsonb,jsonb)',
  'function rx_order_by_needs(integer,integer[],integer[],integer[])',
  'function rx_order_pending_changes()',
  'function rx_pull_bucket_changes(integer,integer,text,text,text,text,jsonb)',
  'function rx_pull_bucket_snapshot(text,text,text,jsonb,text,integer)',
  'function rx_pull_changes(integer,integer,text,text,text,jsonb)',
  'function rx_push_owner()',
  'function rx_push_requests(jsonb,jsonb)',
  'function rx_removed_in_push(regclass,text[])',
  'function rx_rotate_backend_id()',
  'function rx_synced_entity(oid)',
  'function rx_text_numbers(jsonb,jsonb)',
  'function rx_time_columns(oid)',
  'function rx_unique_values(oid)',
  'function rx_unsent_groups(jsonb,jsonb,jsonb)',
  'function rx_utc_time(jsonb)',
  'function rx_walk_needs(integer,integer[],integer[],boolean[])',
  'function rx_wanted_row(jsonb,jsonb,jsonb)',
  'function rx_write_changes(jsonb)',
  'index idx_rx_change_entity_id',
  'index idx_rx_change_record',
  'index rx_change_pending_pkey',
  'index rx_push_client_pkey',
  'index rx_push_receipt_pkey',
  'sequence rx_change_pending_seq_seq',
  'table rx_change',
  'table rx_change_before_rebuild',
  'table rx_change_pending',
  'table rx_push_client',
  'table rx_push_receipt'
];
/**
 * v0.0.31 之后、v0.0.33 之前改的：读取判定核对邮箱验证，工作台的 15 个视图与几条策略（含谁能收日志频道）一条语句只判定一次；宿主模式的准入；
 * 邀请的预览与拒绝；访客与登录账号不再有审计序列的权限。
 */
const since0031 = [
  'function admin_invitation_preview(text,text,text)',
  'function admin_private.add_member(text,text,text[],text)',
  'function admin_private.admission_asks_back()',
  'function admin_private.admission_code(text)',
  'function admin_private.admission_references(oid,boolean,text)',
  'function admin_private.admission_schemas(text)',
  'function admin_private.admitted_by_host()',
  'function admin_private.ask_host()',
  'function admin_private.caller_can_manage()',
  'function admin_private.caller_can_read()',
  'function admin_private.caller_verified()',
  'function admin_private.host_admits_caller()',
  'function admin_private.host_owned_team(text)',
  'function admin_private.installed_in_host_mode()',
  'function admin_private.invitation_decline_usable()',
  'function admin_private.invitation_events()',
  'function admin_private.invitation_order()',
  'function admin_private.invitation_preview_admitted(text)',
  'function admin_private.member_events()',
  'function admin_private.member_leave_verified()',
  'function admin_private.own_projections()',
  'function admin_private.own_read_paths()',
  'function admin_private.require_admitted()',
  'function admin_private.unguarded_projections()',
  'function admin_private.unverified_read_paths()',
  'function rx_caller_grants()',
  'function rx_team_invitation_preview(text,text,text)',
  'policy public.admin_audit.admin_audit_read',
  'policy public.admin_changes.admin_changes_read',
  'policy public.admin_workspace_versions.admin_workspace_versions_read',
  'policy public.rx_change.rx_change_read_by_bucket',
  'policy realtime.messages.rx_changes_receive',
  'sequence admin_audit_seq_seq',
  'view admin_audit_events',
  'view admin_candidates',
  'view admin_comments',
  'view admin_commits',
  'view admin_invitations',
  'view admin_members',
  'view admin_notifications',
  'view admin_prs',
  'view admin_receipts',
  'view admin_reviews',
  'view admin_schemas',
  'view admin_task_comparisons',
  'view admin_tasks',
  'view admin_threads',
  'view admin_workspaces'
];
/** 每一版升级之后允许有差异的条目（{@link digestOf}）与内容。 */
const allowed: Record<ShopRelease, { readonly items: readonly string[]; readonly content: ContentChange }> = {
  'before-split': { items: sinceSplit, content: unchanged },
  'v0.0.33': { items: [...sinceSplit, ...since0033], content: serverLogUpgrade },
  'v0.0.31': { items: [...sinceSplit, ...since0033, ...since0031], content: serverLogUpgrade }
};

/** 要逐行比的业务数据。营业之后每张都要有行，才不是空对空。 */
const businessTables = [
  'admin_order_items',
  'admin_orders',
  'admin_private.cart_keys',
  'admin_private.cart_writes',
  'admin_private.catalog_item_ids',
  'admin_private.checkout_placements',
  'admin_private.order_receipts',
  'published_catalog_items',
  'rx_change',
  'rx_change_history',
  'rx_sync_entity',
  'rx_team.records',
  'storefront_cart_items',
  'storefront_my_orders'
];

/** 推上去的一份购物车载荷，和当时的回执。 */
interface PushedCart {
  readonly who: Identity;
  readonly payload: CartPayload;
  readonly receipts: Record<string, CartReceipt>;
}

/** 照旧库的样子营业一阵：上架、改价、下架，两个账号推购物车的增、改、删，下单与取消，工作台自己建一张订单。返回推过的载荷。 */
async function trade(db: TestDatabase): Promise<PushedCart[]> {
  const { pool } = db;
  const [admin, alice, bob] = ['admin', 'alice', 'bob'].map(person);
  await registerUsers(db, [admin, alice, bob]);
  const workspace = { teamId: randomUUID(), appId: 'assets' };
  const bench = { ...workspace, name: '升级', bootstrapKey: randomUUID(), admin, schema: assetSchema };
  await new CollaborationRepository(pool).initialize(bench);
  const [lamp, bulb] = [randomUUID(), randomUUID()];
  const call = async (who: Identity, sql: string, values: readonly unknown[] = []) => {
    const outcome = await asCaller(pool, who, sql, values);
    if ('error' in outcome) throw new Error(outcome.error);
    return outcome.rows[0];
  };
  const list = (id: string, name: string, price: number, visibility: 'public' | 'internal') =>
    pool.query(
      `INSERT INTO rx_team.records (team_id, app_id, namespace, entity, entity_id, fields)
       VALUES ($1, $2, 'catalog', 'CatalogItem', $3, $4)
       ON CONFLICT (team_id, app_id, namespace, entity, entity_id) DO UPDATE SET fields = EXCLUDED.fields`,
      [workspace.teamId, workspace.appId, id, JSON.stringify({ name, category: '家居', price, visibility })]
    );
  const order = async (who: Identity, command: string, body: Record<string, unknown>) => {
    const { receipt } = await call(who, `SELECT public.${command}($1::jsonb) AS receipt`, [
      JSON.stringify({ initiator: who.id, ...body })
    ]);
    expect(receipt).toMatchObject({ status: 'applied' });
  };
  const pushed: PushedCart[] = [];
  const push = async (who: Identity, batch: CartBatch) => {
    const payload = cartPayload(who, batch, `phone-${who.id}`);
    const result = await pushCart(pool, who, payload);
    if ('error' in result) throw new Error(result.error);
    expect(new Set(Object.values(result.receipts))).toEqual(new Set(['applied']));
    pushed.push({ who, payload, receipts: result.receipts });
  };
  const inCart = async (who: Identity, productId: string, quantity: number) => {
    const { key } = await call(who, 'SELECT public.storefront_cart_key() AS key');
    return { id: cartRowId(String(key), productId), productId, quantity };
  };

  await list(lamp, '台灯', 99, 'public');
  await list(bulb, '灯泡', 5, 'public');
  await list(lamp, '台灯', 89, 'public');
  const inserts = [await inCart(alice, lamp, 1), await inCart(alice, bulb, 2)];
  await push(alice, { inserts });
  await push(alice, { updates: [{ id: inserts[0].id, quantity: 3 }], deletes: [inserts[1].id] });
  await push(bob, { inserts: [await inCart(bob, lamp, 1)] });
  await order(bob, 'storefront_place_order', {
    id: randomUUID(),
    items: [{ productId: lamp, quantity: 1, unitPrice: 89 }]
  });
  const cancelled = randomUUID();
  await order(bob, 'storefront_place_order', {
    id: cancelled,
    items: [{ productId: bulb, quantity: 1, unitPrice: 5 }]
  });
  await order(bob, 'storefront_cancel_order', { key: randomUUID(), orderId: cancelled });
  await order(admin, 'admin_order_command', {
    key: randomUUID(),
    type: 'create',
    ...workspace,
    order: { id: randomUUID(), number: 'WB-1', amount: 3 },
    items: [{ id: randomUUID(), name: '螺丝', unitPrice: 1.5, quantity: 2 }]
  });
  await list(bulb, '灯泡', 5, 'internal');
  return pushed;
}

/** 营业过的库里，要逐行比的每张表都有内容。 */
async function expectBusiness(db: TestDatabase): Promise<void> {
  const content = await contentOf(db.pool);
  expect(businessTables.filter(table => !content[table]?.rows.length)).toEqual([]);
}

/** 连装 `rounds` 遍：结构与每一行都不变，安装集核对通过。 */
async function expectReinstallsUnchanged(db: TestDatabase, rounds: number): Promise<void> {
  const [items, content] = [await digestOf(db.pool), await contentOf(db.pool)];
  for (let round = 0; round < rounds; round++) {
    expect(await installOn(db.pool, withShop)).toMatchObject({ startPoint: { kind: 'installed' }, mode: 'upgrade' });
    expect(changedItems(items, await digestOf(db.pool))).toEqual([]);
    expect(contentChange(content, await contentOf(db.pool))).toEqual(unchanged);
  }
  expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
}

describe.each(shopReleases)('%s 装的带商城的库', release => {
  let db: TestDatabase;
  let pushed: PushedCart[];
  beforeAll(async () => {
    const { platform, migrations, remove } = await unpackShopRelease(release);
    try {
      db = await startTestDatabase({ name: 'shop-upgrade', installOptions: { platform, migrations } });
    } finally {
      await remove();
    }
    pushed = await trade(db);
    await expectBusiness(db);
  }, 240_000);
  afterAll(() => db?.stop());

  it('升级：原来就有的每一行都不变，定义与授权只有写明的有差异；平台事务提交时三个覆盖函数已经是原来的版本', async () => {
    const [items, content, overrides] = [await digestOf(db.pool), await contentOf(db.pool), await overridesOf(db.pool)];
    const { report, committed } = await installWatchingOverrides(db.pool, withShop);
    expect(report).toMatchObject({ mode: 'upgrade', platform: platformScripts.upgrade });
    expect(committed).toEqual(overrides);
    expect(contentChange(content, await contentOf(db.pool))).toEqual(allowed[release].content);
    expect(changedItems(items, await digestOf(db.pool))).toEqual([...allowed[release].items].sort());
    expect(await verifyInstallSet(db.pool, withShop)).toEqual([]);
  }, 120_000);

  it('推送回执一条不少：推过的每一处改动各有一条；旧库里没有回执、升级时从日志补出来的，时间就是那条日志的更新时间', async () => {
    const { rows } = await db.pool.query<{ log: string; receipt: string }>(
      `SELECT c."updatedAt"::text AS log, r."createdAt"::text AS receipt
       FROM public.rx_push_receipt r JOIN public.rx_change c ON c.id = r."changeId"`
    );
    expect(rows).toHaveLength(pushed.flatMap(({ receipts }) => Object.keys(receipts)).length);
    const rebuilt = allowed[release].content.tables.includes('rx_push_receipt');
    expect(rows.filter(({ log, receipt }) => rebuilt && receipt !== log)).toEqual([]);
  });

  it('再连装两遍：什么都不变；升级之前推过的再推一次，回执与当时一样，库里也不变', async () => {
    await expectReinstallsUnchanged(db, 2);
    const before = await digestOf(db.pool);
    for (const { who, payload, receipts } of pushed)
      expect(await pushCart(db.pool, who, payload)).toEqual({ receipts });
    expect(await digestOf(db.pool)).toEqual(before);
  }, 120_000);
});

describe('这一版装的带商城的库', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await startTestDatabase({ name: 'shop-reinstall', installOptions: withShop });
    await trade(db);
    await expectBusiness(db);
  }, 240_000);
  afterAll(() => db?.stop());

  it('连装三遍：结构与每一行（含时间）都不变', () => expectReinstallsUnchanged(db, 3), 180_000);

  it('应用基线漏掉一个函数替换：平台事务提交时那个函数换回了平台的默认，别的照旧，比得出来', async () => {
    const overrides = await overridesOf(db.pool);
    const { overrides: declared, ...baseline } = JSON.parse(
      await readFile(applicationBaselineFile(shopApplication), 'utf8')
    ) as ApplicationBaseline;
    expect(Object.keys(declared)).not.toEqual([]);
    for (const missing of Object.keys(declared)) {
      const application = await mkdtemp(path.join(tmpdir(), 'shop-missing-override-'));
      try {
        await cp(shopApplication, application, { recursive: true });
        const kept = Object.fromEntries(Object.entries(declared).filter(([signature]) => signature !== missing));
        await writeFile(applicationBaselineFile(application), JSON.stringify({ ...baseline, overrides: kept }));
        const { committed } = await installWatchingOverrides(db.pool, { application });
        const different = committed.filter((entry, index) => entry.definition !== overrides[index].definition);
        expect(different.map(({ name }) => name)).toEqual([missing.slice(0, missing.indexOf('('))]);
      } finally {
        await rm(application, { recursive: true, force: true });
      }
    }
    expect(await overridesOf(db.pool)).toEqual(overrides);
  }, 180_000);

  it('视图、实时消息的策略、索引、序列的授权、表的行级安全各改一处：摘要都认得出来是哪一个', async () => {
    const before = await digestOf(db.pool);
    const changes = {
      'view admin_notifications': `DO $$ BEGIN EXECUTE 'CREATE OR REPLACE VIEW public.admin_notifications WITH (security_barrier = true) AS '
        || rtrim(pg_get_viewdef('public.admin_notifications'::regclass), ';') || ' LIMIT 1'; END $$`,
      'policy realtime.messages.rx_changes_receive':
        'ALTER POLICY rx_changes_receive ON realtime.messages USING (true)',
      'index idx_rx_change_record': 'DROP INDEX public.idx_rx_change_record',
      'sequence admin_audit_seq_seq': 'GRANT USAGE ON SEQUENCE public.admin_audit_seq_seq TO anon',
      'table admin_orders': 'ALTER TABLE public.admin_orders DISABLE ROW LEVEL SECURITY'
    };
    const client = await db.pool.connect();
    try {
      for (const [item, change] of Object.entries(changes)) {
        await client.query('BEGIN');
        await client.query(change);
        expect(changedItems(before, await digestOf(client))).toEqual([item]);
        await client.query('ROLLBACK');
      }
    } finally {
      client.release(true);
    }
  }, 60_000);
});

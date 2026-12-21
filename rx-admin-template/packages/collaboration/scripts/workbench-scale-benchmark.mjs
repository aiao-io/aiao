// 工作台目标规模复测（ADMIN-US-248 AC#1，`nx run admin-collaboration:benchmark-scale`）：
// 主干 BENCH_SCALE_VERSIONS（默认 50000）个版本、BENCH_RECORDS（默认 10000）条记录、每个版本改 5 条，已合并的分支、变更请求与合并预览
// 各一条对应一个主干版本；回执、审计、通知沿用 ADMIN-US-217 AC#6 的规模（2 万 + 5000 条过期、5 万、1 万）。
// 造数：初始记录经一键合并命令写进主干，其后的历史经迁移所有者连接批量写入（只造规模、不经命令，同 retention-check 的 seed()），
// 版本行、变更行、分支、变更请求、合并预览与合并前后的记录对照逐条写全，共享记录随之更新，主干序号随写随编；测量之前 VACUUM ANALYZE。
// 被测的命令全部经本机 supabase/edge-runtime 里的 Edge Function（限额与线上相同：CPU 软限 1 秒、硬限 2 秒，内存 256 MB）：
// - 耗时口径是命令入口自报的 `Server-Timing: app;dur=`（处理函数自己的耗时，不含网关与冷启动），在 worker 复用的通道上测；
// - Edge 的 CPU 与内存在测量模式（EDGE_FRESH_WORKER=1，每个请求一个新 worker，关闭事件给出 cpu_time_used 与内存）的通道上测，
//   含冷启动与建连，是单个请求的上界。
// 下发、首次载入与团队页是浏览器经 PostgREST 读的只读函数：这里以登录成员的身份直连数据库调用（与 PostgREST 同一个事务形态，pg-read.ts）。
// 测量项（每项 BENCH_SCALE_SAMPLES 个样本，默认 200，取 p95），门槛见故事技术笔记的预算表：
//   ordinary.{thread,review,read_notice,member}  服务端 p95 ≤ 50 ms（member 是 ADMIN-US-290 阶段 M 起平台的调整权限 RPC
//                                                `rx_team_set_permissions`，浏览器经 PostgREST 调用、不经 Edge Function：这里以管理员的
//                                                身份直连数据库调用，与 PostgREST 同一个事务形态，计整次调用的耗时）
//   upload5 / upload100 / oneClick5 / oneClick100 服务端 p95 ≤ 300 ms
//   pull1 / pull100                              单次调用 p95 ≤ 100 ms（另记读取块数）
//   behind100（起点落后 100 个版本、改 100 条，生成合并预览并合并 = merge_branch）服务端 p95 ≤ 500 ms、Edge CPU p95 ≤ 1500 ms
//   cap.<档>（合并已推送的分支 = merge_branch，合并总量一档，BENCH_SCALE_CAP_TIERS，默认 10000）Edge CPU p95 ≤ 1500 ms、内存 p95 ≤ 128 MB
//   teamPage                                     体积（浏览器下载的响应体，同 retention-check 的 responseBytes）≤ 50 KB
//   firstLoad（每页耗时首末相差不超过 20%，记录不判定）、storagePerMerge（一次推送并合并改 5 条的存储增量，记录不判定）
// 结果写到 BENCH_OUT（JSON）；门槛判定与 Markdown 对照表在 workbench-scale-report.mjs（不依赖构建产物，CI 的汇总 job 直接运行）。
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { sqlTeamMembers } from '../../../scripts/dev/accounts.mjs';
import { diffRecords } from '../dist/server/changes.js';
import { CollaborationReader } from '../dist/server/reader.js';
import { rolePresets } from '../dist/server/roles.js';
import { pgReadSource } from '../dist/server/server/pg-read.js';
import { commitBytes } from '../dist/server/server/quota.js';
import { CollaborationRepository } from '../dist/server/server/repository.js';
import {
  channel,
  seed as edgeSeed,
  initialRecords,
  namespaces,
  shutdownEvent,
  startDatabase,
  taskCommit,
  token
} from './edge-resource-benchmark.mjs';
import { pgPlatformReads } from './pg-platform-reads.mjs';
import { isPlatformCommand, liftedRequest, platformRepository } from './platform-route.mjs';
import { budgets, checks } from './workbench-scale-report.mjs';

const run = promisify(execFile);
const setting = (name, value) => Number(process.env[name] ?? value);
const versions = setting('BENCH_SCALE_VERSIONS', 50000);
const recordCount = setting('BENCH_RECORDS', 10000);
const samples = setting('BENCH_SCALE_SAMPLES', 200);
const capTiers = (process.env['BENCH_SCALE_CAP_TIERS'] ?? '10000').split(',').map(Number);
const capSamples = setting('BENCH_SCALE_CAP_SAMPLES', samples);
const retention = {
  receipts: setting('RETENTION_RECEIPTS', 20000),
  expired: setting('RETENTION_EXPIRED', 5000),
  audit: setting('RETENTION_AUDIT', 50000),
  notices: setting('RETENTION_NOTICES', 10000)
};
/** 起点落后的版本数（预算表「起点落后 100 个版本的分支」）。 */
const behind = 100;
const changedPerCommit = 5;
const day = 86_400_000;

const admin = edgeSeed.admin;
const reviewer = { id: randomUUID(), email: 'scale-reviewer@example.test', verified: true };
const seed = { ...edgeSeed, name: '工作台规模复测' };
const workspace = { teamId: seed.teamId, appId: seed.appId, name: seed.name };
const teamWindow = { prs: 50, tasks: 50, notices: 50, taskIds: [], prIds: [] };
const command = data => ({ operationId: randomUUID(), ...data });
const round1 = value => Math.round(value * 10) / 10;

/** 最近秩 p95 与其余统计（毫秒或 MB）。 */
function stats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = q => sorted[Math.max(0, Math.ceil(q * sorted.length) - 1)];
  return {
    n: sorted.length,
    median: round1(rank(0.5)),
    p95: round1(rank(0.95)),
    max: round1(sorted.at(-1))
  };
}

/** 资产样例的标识，按「分类、资产、维护记录」的顺序排好：各项测量按窗口取记录。 */
const allIds = Object.keys(initialRecords());
const assetCount = allIds.filter(id => id.startsWith('a')).length;
const categoryCount = allIds.filter(id => id.startsWith('c')).length;

/**
 * 规模种子的标识：与客户端与服务端生成的标识一样是 36 个字符的 UUID 形状（团队页与下发的体积按真实的标识长度计），
 * 由 `scale-<种类>-<t>` 的 md5 得出，与 SQL 里的 `md5(...)::uuid::text` 相同。
 */
const seedId = (kind, t) =>
  createHash('md5')
    .update(`scale-${kind}-${t}`)
    .digest('hex')
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
const mainId = t => seedId('m', t);

/**
 * 迁移所有者连接批量写下主干上第 `from`～`from + count - 1` 个历史版本（一个事务）：每个版本有一个分支版本（父是上一个主干版本）、
 * 一条已合并的分支（引用、任务与任务状态）、一条已合并的变更请求、一份合并预览、合并前后的记录对照，主干版本带序号；
 * 第 t 个版本把资产 `(5t + k) mod 资产数`（k = 0～4）的价格各加一。最后更新这些资产的共享记录、把共享头移到最后一个版本。
 */
async function extendMainline(owner, context, from, count) {
  // 第一个新版本接在当前的主干头上（之前可能已有经命令的合并），序号随之顺延
  const tip = await headSeq(owner);
  const client = await owner.connect();
  const params = {
    team: seed.teamId,
    app: seed.appId,
    admin: admin.id,
    from,
    until: from + count,
    parentHead: tip.id,
    firstSeq: tip.seq + 1,
    assets: assetCount,
    categories: categoryCount,
    schemaVersion: context.schemaVersion,
    policyVersion: context.policyVersion
  };
  const p = Object.fromEntries(Object.keys(params).map(key => [key, `{{${key}}}`]));
  // 每条语句只绑定它用到的参数（未用到的参数推不出类型，PostgreSQL 会报错）
  const query = sql => {
    const names = [];
    const text = sql.replace(/\{\{(\w+)\}\}/g, (_, name) => {
      if (!names.includes(name)) names.push(name);
      return `$${names.indexOf(name) + 1}`;
    });
    return client.query(
      text,
      names.map(name => params[name])
    );
  };
  const parent = `CASE WHEN t = ${p.from}::int THEN ${p.parentHead}::text ELSE md5('scale-m-' || (t - 1))::uuid::text END`;
  const series = `generate_series(${p.from}::int, ${p.until}::int - 1) AS t`;
  // 第 t 个版本第 k 项改的资产 j 与它在这之前被改过的次数 m（价格 = 1000 + j + 改过的次数）
  const units = `${series} CROSS JOIN generate_series(0, ${changedPerCommit - 1}) AS k
    CROSS JOIN LATERAL (SELECT (t::bigint * ${changedPerCommit} + k) % ${p.assets}::int AS j,
      (t::bigint * ${changedPerCommit} + k) / ${p.assets}::int AS m) AS x`;
  const asset = price => `jsonb_build_object('name', '资产 ' || x.j, 'status', '在用', 'purchasePrice', ${price},
    'purchaseDate', '2026-01-01', 'categoryId', 'c' || (x.j % ${p.categories}::int))`;
  const at = `timestamptz '2026-01-01T00:00:00Z' + t * interval '10 minutes'`;
  try {
    await client.query('BEGIN');
    // ADMIN-US-290 阶段 C 起版本、主干序号、引用、变更请求与候选都在平台的 rx_team，形状同平台压缩合并写下的：主干版本带主干序号与
    // 候选引用，分支版本记作压进同一个序号（squashed），来源引用记下合并它的 PR；Admin 的修订号、预览形状在附表里
    await query(
      `INSERT INTO rx_team.commits(team_id, app_id, commit_id, parent_ids, kind, author_id, message, created_at,
         content_fingerprint, uploaded_by)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-m-' || t)::uuid::text, ARRAY[${parent}], 'normal', ${p.admin}::text,
         'Merge 规模分支 ' || t, ${at} + interval '1 second', md5('m1-' || t) || md5('m2-' || t), ${p.admin}::text
       FROM ${series} ORDER BY t`
    );
    await query(
      `INSERT INTO rx_team.commits(team_id, app_id, commit_id, parent_ids, kind, author_id, message, created_at,
         content_fingerprint, uploaded_by)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-b-' || t)::uuid::text, ARRAY[${parent}], 'normal', ${p.admin}::text,
         '规模分支 ' || t, ${at}, md5('b1-' || t) || md5('b2-' || t), ${p.admin}::text
       FROM ${series}`
    );
    await query(
      `INSERT INTO rx_team.commit_changes(team_id, app_id, commit_id, sequence, unit_id, transaction_id, namespace,
         entity, entity_id, operation, patch, inverse_patch, origin)
       SELECT ${p.team}::text, ${p.app}::text, md5(side || t)::uuid::text, k, md5(side || t)::uuid::text, NULL, 'assets', 'Asset', 'a' || x.j, 'update',
         jsonb_build_object('purchasePrice', 1001 + x.j + x.m), jsonb_build_object('purchasePrice', 1000 + x.j + x.m), 'local'
       FROM ${units} CROSS JOIN unnest(ARRAY['scale-m-', 'scale-b-']) AS side`
    );
    // 任务状态由 tasks 的插入触发器写下
    await query(
      `INSERT INTO admin_private.tasks(team_id, app_id, id, name, owner_id, base)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-t-' || t)::uuid::text, '规模分支 ' || t, ${p.admin}::text, ${parent} FROM ${series}`
    );
    await query(
      `INSERT INTO rx_team.refs(team_id, app_id, ref, head, revision, updated_by, squashed_by)
       SELECT ${p.team}::text, ${p.app}::text, 'tasks/' || md5('scale-t-' || t)::uuid::text, md5('scale-b-' || t)::uuid::text, 1,
         ${p.admin}::text, md5('scale-p-' || t)::uuid::text FROM ${series}`
    );
    await query(
      `INSERT INTO rx_team.pulls(team_id, app_id, pull_id, source_ref, title, author_id, state, revision, candidate_id,
         merge_commit_id, merged_by, created_at, updated_at)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-p-' || t)::uuid::text, 'tasks/' || md5('scale-t-' || t)::uuid::text,
         '规模分支 ' || t, ${p.admin}::text, 'merged', 1, NULL, md5('scale-m-' || t)::uuid::text, ${p.admin}::text, ${at}, ${at} + interval '1 second'
       FROM ${series}`
    );
    await query(
      `INSERT INTO rx_team.candidates(team_id, app_id, candidate_id, pull_id, base, source, target, resolutions, conflicts,
         summary, digest, findings, schema_version, policy_revision, approval_base, source_authors, created_by, created_at)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-c-' || t)::uuid::text, md5('scale-p-' || t)::uuid::text, ${parent},
         md5('scale-b-' || t)::uuid::text, ${parent}, '[]', '[]', '{}', encode(sha256(convert_to('scale-c-' || t, 'UTF8')), 'hex'),
         '[]', ${p.schemaVersion}::int, ${p.policyVersion}::int, md5('scale-c-' || t)::uuid::text, ARRAY[${p.admin}::text],
         ${p.admin}::text, ${at} + interval '1 second'
       FROM ${series}`
    );
    await query(
      `UPDATE rx_team.pulls SET candidate_id = md5('scale-c-' || t)::uuid::text
       FROM ${series} WHERE team_id = ${p.team}::text AND app_id = ${p.app}::text AND pull_id = md5('scale-p-' || t)::uuid::text`
    );
    await query(
      `INSERT INTO rx_team.trunk_commits(team_id, app_id, commit_id, mainline_seq, candidate_id)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-m-' || t)::uuid::text, ${p.firstSeq}::bigint + t - ${p.from}::int,
         md5('scale-c-' || t)::uuid::text FROM ${series}`
    );
    await query(
      `INSERT INTO rx_team.trunk_commits(team_id, app_id, commit_id, merge_seq, squashed)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-b-' || t)::uuid::text, ${p.firstSeq}::bigint + t - ${p.from}::int, true
       FROM ${series}`
    );
    await query(
      `INSERT INTO admin_private.pull_meta(team_id, app_id, pull_id, revision, candidate_id, subscribers)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-p-' || t)::uuid::text, 1, md5('scale-c-' || t)::uuid::text,
         ARRAY[${p.admin}::text] FROM ${series}`
    );
    await query(
      `INSERT INTO admin_private.candidate_meta(team_id, app_id, candidate_id, resolutions, conflicts, checks, changes)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-c-' || t)::uuid::text, '[]', '[]', '[]',
         (SELECT jsonb_agg(jsonb_build_object('namespace', 'assets', 'entity', 'Asset', 'entityId', 'a' || x.j,
            'operation', 'update', 'patch', jsonb_build_object('purchasePrice', 1001 + x.j + x.m),
            'inversePatch', jsonb_build_object('purchasePrice', 1000 + x.j + x.m)) ORDER BY k)
          FROM generate_series(0, ${changedPerCommit - 1}) AS k
          CROSS JOIN LATERAL (SELECT (t::bigint * ${changedPerCommit} + k) % ${p.assets}::int AS j,
            (t::bigint * ${changedPerCommit} + k) / ${p.assets}::int AS m) AS x)
       FROM ${series}`
    );
    await query(
      `INSERT INTO public.admin_changes(team_id, app_id, merge_id, record_id, before_data, after_data)
       SELECT ${p.team}::text, ${p.app}::text, md5('scale-m-' || t)::uuid::text, 'a' || x.j,
         jsonb_build_object('entity', 'Asset', 'fields', ${asset('1000 + x.j + x.m')}),
         jsonb_build_object('entity', 'Asset', 'fields', ${asset('1001 + x.j + x.m')})
       FROM ${units}`
    );
    // 主干记录（平台的 rx_team.records）：被改过的资产的价格 = 1000 + j + 到第 until 个版本为止改过的次数
    await query(
      `UPDATE rx_team.records s SET fields = jsonb_set(s.fields, '{purchasePrice}',
         to_jsonb(1000 + j.j + ((${p.until}::bigint * ${changedPerCommit} - 1 - j.j) / ${p.assets}::int + 1)))
       FROM (SELECT DISTINCT x.j FROM ${units}) AS j
       WHERE s.team_id = ${p.team}::text AND s.app_id = ${p.app}::text AND s.entity = 'Asset' AND s.entity_id = 'a' || j.j`
    );
    const head = mainId(from + count - 1);
    await client.query(
      `UPDATE rx_team.refs SET head = $3, revision = revision + 1, updated_by = $4
       WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'`,
      [seed.teamId, seed.appId, head, admin.id]
    );
    await client.query(
      `UPDATE public.admin_workspace_versions SET mainline_versions = mainline_versions + $3,
         storage_bytes = storage_bytes + $3 * $4::bigint * 2 WHERE team_id = $1 AND app_id = $2`,
      [seed.teamId, seed.appId, count, context.versionBytes]
    );
    // 成员的分支用量（ADMIN-US-290 阶段 M 起在 admin_private.member_usage，没有行时为 0）
    await client.query(
      `INSERT INTO admin_private.member_usage AS u (team_id, app_id, user_id, branch_versions, branch_bytes)
       VALUES ($1, $2, $3, $4, $4 * $5::bigint)
       ON CONFLICT (team_id, app_id, user_id) DO UPDATE SET branch_versions = u.branch_versions + EXCLUDED.branch_versions,
         branch_bytes = u.branch_bytes + EXCLUDED.branch_bytes`,
      [seed.teamId, seed.appId, admin.id, count, context.versionBytes]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return mainId(from + count - 1);
}

/** 回执、审计与通知按 ADMIN-US-217 AC#6 的规模批量写入（同 retention-check 的 seed()）。 */
async function seedRetention(owner) {
  const now = Date.now();
  await owner.query(
    `INSERT INTO admin_private.operations(team_id, app_id, operation_id, actor_id, fingerprint, result, at)
     SELECT $1::text, $2::text, 'seed-receipt-' || i, $3::text, md5(i::text), '{"seed":true}'::jsonb,
       $4::bigint - (CASE WHEN i <= $5::int THEN (i % 29) ELSE 31 + (i % 29) END) * ${day}::bigint - (i % 1000)
     FROM generate_series(1, $5::int + $6::int) AS i`,
    [seed.teamId, seed.appId, admin.id, now, retention.receipts, retention.expired]
  );
  await owner.query(
    `INSERT INTO public.admin_audit(team_id, app_id, id, actor_id, action, details, created_at, pr_id)
     SELECT $1::text, $2::text, 'seed-audit-' || i, $3::text, 'merge_branch',
       jsonb_build_object('id', 'seed-audit-' || i, 'actorId', $3::text, 'action', 'merge_branch', 'operationId', 'seed-op-' || i,
         'at', (extract(epoch FROM t.ts) * 1000)::bigint, 'details', '{}'::jsonb), t.ts, md5('scale-p-' || (i % $5::int))::uuid::text
     FROM generate_series(1, $4::int) AS i,
       LATERAL (SELECT now() - make_interval(secs => 180.0 * 86400 * ($4::int - i) / $4::int)) AS t(ts)`,
    [seed.teamId, seed.appId, admin.id, retention.audit, Math.max(1, versions - behind)]
  );
  await owner.query(
    'UPDATE public.admin_workspace_versions SET audit_count = audit_count + $3::int WHERE team_id = $1 AND app_id = $2',
    [seed.teamId, seed.appId, retention.audit]
  );
  await owner.query(
    `INSERT INTO admin_private.notifications(team_id, app_id, id, user_id, pr_id, thread_id, candidate_id, read, at)
     SELECT $1::text, $2::text, md5('scale-n-' || i)::uuid::text, $3::text, md5('scale-p-' || (i % $5::int))::uuid::text, NULL, NULL, i % 2 = 0,
       $4::bigint - i * 1000
     FROM generate_series(1, $6::int) AS i`,
    [seed.teamId, seed.appId, admin.id, now, Math.max(1, versions - behind), retention.notices]
  );
}

/** 当前共享记录里这些标识的行（不计时；各项测量都按库里的现值改，不在本进程里维护一份副本）。 */
async function current(owner, ids) {
  const { rows } = await owner.query(
    'SELECT entity_id AS record_id, entity, fields FROM rx_team.records WHERE team_id = $1 AND app_id = $2 AND entity_id = ANY($3)',
    [seed.teamId, seed.appId, ids]
  );
  return Object.fromEntries(rows.map(row => [row.record_id, { entity: row.entity, fields: row.fields }]));
}

/**
 * 改这些记录的一个版本：`kind` 为 'text' 时改文本字段（资产的状态、维护记录的摘要、分类的说明），否则资产改状态、维护记录改费用、
 * 分类改说明。都不改资产价格：规模种子（含第 8 项中间批量写下的主干版本）只改价格，按公式维护共享记录里的价格。
 * `marker` 让每次的新值都不同。返回从当前共享头起步的版本。
 */
async function editCommit(owner, head, ids, kind, marker) {
  const before = await current(owner, ids);
  const after = structuredClone(before);
  for (const id of ids) {
    const row = after[id];
    if (row.entity === 'AssetCategory') row.fields.description = `说明 ${marker}`;
    else if (row.entity === 'Asset') row.fields.status = `状态 ${marker}`;
    else if (kind === 'text') row.fields.summary = `摘要 ${marker}`;
    else row.fields.cost = Number(row.fields.cost) + 1;
  }
  return taskCommit(head, `规模复测 ${marker}`, diffRecords(before, after, namespaces));
}

const window = (offset, size) => Array.from({ length: size }, (_, i) => allIds[(offset + i) % allIds.length]);

/**
 * 经 Edge Function 发命令：返回状态、结果、服务端耗时（Server-Timing）与端到端耗时。上移命令（阶段 E2，ADMIN-US-290）经平台入口：浏览器同一份
 * 客户端映射，一个命令一个请求，服务端耗时取那个响应的 Server-Timing；Admin 专属命令照旧走 `workspaces/:团队/:应用/commands`。
 */
async function post(url, who, data) {
  const wrapped = command(data);
  if (isPlatformCommand(wrapped)) {
    const sent = await liftedRequest({
      url,
      token: token(who),
      partition: { teamId: seed.teamId, appId: seed.appId },
      command: wrapped
    });
    const timing = /app;dur=([\d.]+)/.exec(sent.requests[0].headers.get('server-timing') ?? '');
    return { status: sent.status, body: sent.body, wallMs: sent.wallMs, serverMs: timing ? Number(timing[1]) : null };
  }
  const started = performance.now();
  const response = await fetch(`${url}/workspaces/${seed.teamId}/${seed.appId}/commands`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token(who)}`, 'content-type': 'application/json' },
    body: JSON.stringify(wrapped)
  });
  const body = await response.json().catch(() => ({}));
  const wallMs = performance.now() - started;
  const timing = /app;dur=([\d.]+)/.exec(response.headers.get('server-timing') ?? '');
  return { status: response.status, body, wallMs, serverMs: timing ? Number(timing[1]) : null };
}
async function required(url, who, data) {
  const sent = await post(url, who, data);
  if (sent.status !== 200 || sent.serverMs === null)
    throw new Error(`${data.type} failed: ${sent.status} ${JSON.stringify(sent.body)}`);
  return sent;
}

/** 测量模式的通道：每个请求一个新 worker，按顺序取关闭事件里的 CPU 与内存。 */
async function freshChannel(network, service) {
  const measure = await channel(network, service);
  let shutdowns = 0;
  return {
    stop: () => measure.edge.stop(),
    async send(who, data) {
      const sent = await post(measure.edge.url, who, data);
      const shutdown = await shutdownEvent(measure.edge, ++shutdowns);
      const memory = shutdown.event.memory_used ?? {};
      return {
        ...sent,
        cpuMs: shutdown.event.cpu_time_used,
        reason: shutdown.event.reason,
        memoryMb: round1((memory.total ?? 0) / 1048576)
      };
    }
  };
}

/** worker 复用的通道（线上限额）：先热身几次，冷启动不计入样本。 */
async function warmChannel(network, service) {
  const edge = (await channel(network, service, { EDGE_FRESH_WORKER: '0' })).edge;
  return edge;
}

/** 以登录成员的身份在一个只读事务里执行 EXPLAIN，返回共享块命中加读入。 */
async function blocksOf(owner, sql, args) {
  const client = await owner.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query(
      "SELECT set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)",
      [JSON.stringify({ sub: admin.id, role: 'authenticated', aud: 'authenticated' }), admin.id]
    );
    await client.query(sql, args);
    const { rows } = await client.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, args);
    const plan = rows[0]['QUERY PLAN'][0].Plan;
    return plan['Shared Hit Blocks'] + plan['Shared Read Blocks'];
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** jsonb 的文本写法（键与值、元素之间带一个空格）：PostgREST 把读取函数的 jsonb 结果按它原样交回。 */
function jsonbText(value) {
  if (Array.isArray(value)) return `[${value.map(jsonbText).join(', ')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .map(([key, item]) => `${JSON.stringify(key)}: ${jsonbText(item)}`)
      .join(', ')}}`;
  return JSON.stringify(value);
}
/**
 * 记下每次读取的响应体字节数的读取来源（团队页体积的口径，同 ADMIN-US-217 AC#6 retention-check 的 responseBytes：浏览器经 PostgREST
 * 下载的响应体）。这里直连数据库，按结果折算：投影的行按紧凑 JSON 计（PostgREST 的 json_agg；驱动把 bigint 读成字符串，多算两个引号），
 * 读取函数的结果按 jsonb 的文本写法计；计数在响应头里，不计。`parts` 按投影或函数名累计。
 */
function countingSource(source) {
  const parts = {};
  const add = (name, bytes) => {
    parts[name] = (parts[name] ?? 0) + bytes;
  };
  return {
    parts,
    source: {
      async rows(view, query) {
        const rows = await source.rows(view, query);
        add(view, Buffer.byteLength(JSON.stringify(rows)));
        return rows;
      },
      count: (view, where) => source.count(view, where),
      async call(fn, args) {
        const value = await source.call(fn, args);
        add(fn, Buffer.byteLength(jsonbText(value)));
        return value;
      }
    }
  };
}

async function mainlineAt(owner, seq) {
  const { rows } = await owner.query(
    'SELECT commit_id AS id FROM rx_team.trunk_commits WHERE team_id = $1 AND app_id = $2 AND mainline_seq = $3',
    [seed.teamId, seed.appId, seq]
  );
  return rows[0].id;
}
async function headSeq(owner) {
  const { rows } = await owner.query(
    `SELECT r.head AS id, coalesce(c.mainline_seq, 0)::int AS seq FROM rx_team.refs r LEFT JOIN rx_team.trunk_commits c
       ON c.team_id = r.team_id AND c.app_id = r.app_id AND c.commit_id = r.head
     WHERE r.team_id = $1 AND r.app_id = $2 AND r.ref = 'shared'`,
    [seed.teamId, seed.appId]
  );
  return rows[0];
}

const log = (...parts) => console.info(`[${new Date().toISOString().slice(11, 19)}]`, ...parts);

async function main() {
  if (versions < behind + 1) throw new Error(`BENCH_SCALE_VERSIONS must be at least ${behind + 1}`);
  const network = `admin-scale-bench-${randomUUID().slice(0, 8)}`;
  await run('docker', ['network', 'create', network]);
  const cleanups = [() => run('docker', ['network', 'rm', network])];
  const report = {
    generatedAt: new Date().toISOString(),
    label: process.env['BENCH_LABEL'] ?? '未标注',
    scale: { versions, records: recordCount, changedPerCommit, samples, capTiers, capSamples, retention },
    budgets,
    environment: {
      node: process.version,
      edgeRuntime: 'supabase/edge-runtime:v1.74.0',
      postgres: 'supabase/postgres:17.6.1.136'
    }
  };
  try {
    const database = await startDatabase(network, cleanups, [reviewer]);
    const owner = database.owner;
    // 上移命令的种子经平台入口（进程内，ADMIN-US-290 阶段 E2，`platform-route.mjs`），Admin 专属命令照旧交给仓储
    const repository = platformRepository(new CollaborationRepository(owner), owner);
    const as = (who, data) => repository.operation(who, seed.teamId, seed.appId, command(data));
    const reader = new CollaborationReader(() => pgReadSource(owner, admin.id), pgPlatformReads(owner, admin.id));

    // 1. 工作台、审核人与初始记录（经命令；审核人经平台的邀请与接受 RPC 加入，ADMIN-US-290 阶段 M）
    const seeding = performance.now();
    await repository.initialize(seed);
    const members = sqlTeamMembers(owner);
    const { token: reviewerToken } = await members.invite(admin, seed.teamId, {
      id: 'scale-reviewer',
      email: reviewer.email,
      permissions: [...rolePresets.reviewer],
      expiresAt: Date.now() + 86_400_000,
      expectedVersion: 0
    });
    await members.accept(reviewer, seed.teamId, 'scale-reviewer', reviewerToken);
    await as(admin, { type: 'policy', stages: [], expectedVersion: 1 });
    // 配额覆盖值调高（与部署命令 --set-quota 同一列）：默认的主干版本数配额就是 5 万，复测要在它之上继续合并
    await owner.query(
      'UPDATE admin_private.workspaces SET quota_versions = 100000000, quota_storage = 1099511627776 WHERE team_id = $1 AND app_id = $2',
      [seed.teamId, seed.appId]
    );
    const root = (await headSeq(owner)).id;
    const records = initialRecords();
    const first = taskCommit(root, '初始记录', diffRecords({}, records, namespaces));
    await as(admin, { type: 'task', id: 'scale-seed', name: '初始记录', expectedHead: root });
    await as(admin, { type: 'upload', register: null, taskId: 'scale-seed', expectedHead: root, commits: [first] });
    const seeded = await as(admin, {
      type: 'merge_branch',
      taskId: 'scale-seed',
      title: '初始记录',
      description: '',
      expectedSource: first.commitId
    });
    const space = (
      await owner.query(
        'SELECT schema_version, policy_revision AS policy_version FROM rx_team.workbenches WHERE team_id = $1 AND app_id = $2',
        [seed.teamId, seed.appId]
      )
    ).rows[0];
    const sample5 = taskCommit(seeded.head, '样本', [
      ...Array.from({ length: changedPerCommit }, (_, k) => ({
        namespace: 'assets',
        entity: 'Asset',
        entityId: `a${k}`,
        operation: 'update',
        patch: { purchasePrice: 1001 + k },
        inversePatch: { purchasePrice: 1000 + k }
      }))
    ]);
    const context = {
      schemaVersion: space.schema_version,
      policyVersion: space.policy_version,
      versionBytes: commitBytes(sample5)
    };

    // 2. 批量写下历史：主干到第 versions 个版本（含初始记录那一个）。context.next 是下一个规模种子版本的序号 t
    const bulk = versions - 1;
    const chunk = 5000;
    for (let from = 0; from < bulk; from += chunk) {
      await extendMainline(owner, context, from, Math.min(chunk, bulk - from));
      log(`seeded ${Math.min(from + chunk, bulk)} / ${bulk} mainline versions`);
    }
    context.next = bulk;
    await seedRetention(owner);
    await owner.query('VACUUM ANALYZE');
    const start = await headSeq(owner);
    const counts = (
      await owner.query(
        `SELECT (SELECT count(*)::int FROM rx_team.trunk_commits WHERE team_id = $1 AND mainline_seq IS NOT NULL) AS mainline,
                (SELECT count(*)::int FROM rx_team.commits WHERE team_id = $1) AS commits,
                (SELECT count(*)::int FROM rx_team.commit_changes WHERE team_id = $1) AS changes,
                (SELECT count(*)::int FROM rx_team.records WHERE team_id = $1) AS records,
                (SELECT count(*)::int FROM rx_team.pulls WHERE team_id = $1 AND state = 'merged') AS merged_requests,
                (SELECT count(*)::int FROM rx_team.candidates WHERE team_id = $1) AS previews,
                (SELECT count(*)::int FROM admin_private.tasks WHERE team_id = $1) AS branches,
                (SELECT count(*)::int FROM admin_private.operations WHERE team_id = $1) AS receipts,
                (SELECT count(*)::int FROM public.admin_audit WHERE team_id = $1) AS audit,
                (SELECT count(*)::int FROM admin_private.notifications WHERE team_id = $1) AS notifications,
                pg_database_size(current_database())::bigint AS database_bytes`,
        [seed.teamId]
      )
    ).rows[0];
    report.workspace = { ...counts, database_bytes: Number(counts.database_bytes), headSeq: start.seq };
    report.seedMs = Math.round(performance.now() - seeding);
    log('workspace', JSON.stringify(report.workspace));

    // 3. 读取（造数刚结束、历史版本都是改 5 条的规模种子时）：拉取下发，本机落后 1 个与 100 个版本，各 samples 次；读取块数另记（同 AC#2 的口径）
    const source = pgReadSource(owner, admin.id);
    const exchange = (known, limit = 100) =>
      source.call('admin_commit_exchange', {
        p_team_id: seed.teamId,
        p_app_id: seed.appId,
        p_ref: 'shared',
        p_known: known,
        p_limit: limit
      });
    const tip = await headSeq(owner);
    for (const lag of [1, 100]) {
      const known = await mainlineAt(owner, tip.seq - lag);
      const times = [];
      let page;
      for (let i = 0; i < samples + 3; i++) {
        const started = performance.now();
        page = await exchange([known]);
        if (i >= 3) times.push(performance.now() - started);
      }
      if (page.commits.length !== lag) throw new Error(`pull ${lag} returned ${page.commits.length} versions`);
      report[`pull${lag}`] = {
        ms: stats(times),
        blocks: await blocksOf(owner, 'SELECT public.admin_commit_exchange($1, $2, $3, $4, $5)', [
          seed.teamId,
          seed.appId,
          'shared',
          [known],
          100
        ]),
        bytes: Buffer.byteLength(JSON.stringify(page))
      };
    }
    log('pull', JSON.stringify({ pull1: report.pull1, pull100: report.pull100 }));

    // 首次载入：本机什么都没有，按客户端的页大小（100）从头读到主干头。第一页含初始记录那个版本（一次导入全部记录），
    // 首末页的比较从第二页起取
    const pages = [];
    let known = [];
    let bytes = 0;
    let loaded = 0;
    let remaining = null;
    const loadStarted = performance.now();
    for (;;) {
      const started = performance.now();
      const page = await exchange(known);
      pages.push(performance.now() - started);
      remaining ??= page.remaining;
      bytes += Buffer.byteLength(JSON.stringify(page));
      loaded += page.commits.length;
      if (!page.more) break;
      known = [page.commits.at(-1).commitId];
    }
    const rest = pages.length > 2 ? pages.slice(1) : pages;
    const edge = Math.min(10, Math.floor(rest.length / 2)) || 1;
    const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
    const firstPages = mean(rest.slice(0, edge));
    const lastPages = mean(rest.slice(-edge));
    report.firstLoad = {
      pages: pages.length,
      versions: loaded,
      remainingAtStart: remaining,
      totalMs: Math.round(performance.now() - loadStarted),
      downloadBytes: bytes,
      pageMs: stats(pages),
      firstPageMs: round1(pages[0]),
      firstPagesMeanMs: round1(firstPages),
      lastPagesMeanMs: round1(lastPages),
      drift: Math.round((Math.abs(lastPages - firstPages) / firstPages) * 1000) / 1000,
      window: edge
    };
    log('firstLoad', JSON.stringify(report.firstLoad));

    // 团队页：造数之后与全部合并之后各读一次（体积取两次中较大的判定）。体积是浏览器下载的响应体（responseBytes，按投影与读取函数
    // 分列在 responseParts），另记读取层拼出的团队页对象序列化之后的字节数（bytes，按字段分列在 parts）
    const teamPage = async () => {
      const counting = countingSource(pgReadSource(owner, admin.id));
      const team = await new CollaborationReader(() => counting.source, pgPlatformReads(owner, admin.id)).team(
        workspace,
        admin.id,
        teamWindow
      );
      const teamTimes = [];
      for (let i = 0; i < samples; i++) {
        const started = performance.now();
        await reader.team(workspace, admin.id, teamWindow);
        teamTimes.push(performance.now() - started);
      }
      return {
        responseBytes: Object.values(counting.parts).reduce((sum, value) => sum + value, 0),
        responseParts: counting.parts,
        bytes: Buffer.byteLength(JSON.stringify(team)),
        parts: Object.fromEntries(
          Object.entries(team).map(([key, value]) => [key, Buffer.byteLength(JSON.stringify(value ?? null))])
        ),
        ms: stats(teamTimes)
      };
    };
    report.teamPage = await teamPage();
    log('teamPage', JSON.stringify(report.teamPage));

    const warm = await warmChannel(network, database.service);
    cleanups.unshift(() => warm.stop());
    const fresh = await freshChannel(network, database.service);
    cleanups.unshift(() => fresh.stop());
    for (let i = 0; i < 3; i++)
      await post(warm.url, admin, { type: 'subscribe', prId: seedId('p', 0), subscribed: true });

    // 每段测量之前先 VACUUM ANALYZE：统计信息过期会主导毫秒级命令的差异（ADMIN-US-218 AC#1 的结论）
    await owner.query('VACUUM ANALYZE');
    // 4. 普通命令：评论、审核（退回修改）、已读、成员变更，各 samples 次。审核要有审批阶段：临时换成默认的一个审核阶段，测完换回
    const policy = (
      await owner.query('SELECT policy_revision AS policy_version FROM rx_team.workbenches WHERE team_id = $1', [
        seed.teamId
      ])
    ).rows[0].policy_version;
    await as(admin, {
      type: 'policy',
      stages: [{ id: 'review', name: '审核', after: [], minimum: 1, reviewers: [] }],
      expectedVersion: policy
    });
    const reviewHead = (await headSeq(owner)).id;
    const reviewCommit = await editCommit(owner, reviewHead, window(0, changedPerCommit), 'number', 'review');
    await as(admin, { type: 'task', id: 'scale-review', name: '审核中', expectedHead: reviewHead });
    await as(admin, {
      type: 'upload',
      register: null,
      taskId: 'scale-review',
      expectedHead: reviewHead,
      commits: [reviewCommit]
    });
    await as(admin, {
      type: 'submit',
      id: 'scale-review',
      taskId: 'scale-review',
      title: '审核中',
      description: '',
      expectedSource: reviewCommit.commitId
    });
    const ordinary = { thread: [], review: [], read_notice: [], member: [] };
    for (let i = 0; i < samples; i++)
      ordinary.thread.push(
        (
          await required(warm.url, admin, {
            type: 'thread',
            id: `scale-thread-${i}`,
            prId: 'scale-review',
            candidateId: null,
            recordId: null,
            field: null,
            body: '复测评论',
            required: false,
            mentions: []
          })
        ).serverMs
      );
    for (let i = 0; i < samples; i++)
      ordinary.review.push(
        (
          await required(warm.url, reviewer, {
            type: 'review',
            prId: 'scale-review',
            candidateId: null,
            expectedSource: reviewCommit.commitId,
            decision: 'request_changes',
            reason: '复测审核意见',
            expectedRevision: i
          })
        ).serverMs
      );
    for (let i = 0; i < samples; i++)
      ordinary.read_notice.push(
        (await required(warm.url, admin, { type: 'read_notice', id: seedId('n', 2 * i + 1) })).serverMs
      );
    for (let i = 0; i < samples; i++) {
      const started = performance.now();
      await members.setPermissions(
        admin,
        seed.teamId,
        reviewer.id,
        i % 2 === 0 ? [...rolePresets.reviewer, 'edit'] : [...rolePresets.reviewer],
        1 + i
      );
      ordinary.member.push(performance.now() - started);
    }
    await as(admin, { type: 'policy', stages: [], expectedVersion: policy + 1 });
    report.ordinary = Object.fromEntries(Object.entries(ordinary).map(([type, values]) => [type, stats(values)]));
    log('ordinary', JSON.stringify(report.ordinary));

    // 每段测量之前先 VACUUM ANALYZE：统计信息过期会主导毫秒级命令的差异（ADMIN-US-218 AC#1 的结论）
    await owner.query('VACUUM ANALYZE');
    // 5. 推送上传与一键合并到主干，改 5 条与 100 条：每轮新分支从主干头起步（登记经命令，不计时），上传与 merge_branch 经 Edge 计时。
    //    改 5 条的各轮另记工作台存储用量（配额口径）与数据库体积的增量
    const usage = async () =>
      (
        await owner.query(
          `SELECT storage_bytes::bigint AS storage, pg_database_size(current_database())::bigint AS database
           FROM public.admin_workspace_versions WHERE team_id = $1 AND app_id = $2`,
          [seed.teamId, seed.appId]
        )
      ).rows[0];
    // 改 100 条的在前：改 5 条的各轮留在主干的最后，合并之后的历史仍是每个版本改 5 条
    let offset = 0;
    for (const size of [100, changedPerCommit]) {
      const upload = [];
      const merge = [];
      const before = await usage();
      for (let i = 0; i < samples; i++) {
        const head = (await headSeq(owner)).id;
        const taskId = randomUUID();
        const commit = await editCommit(owner, head, window(offset, size), 'number', `P${size}-${i}`);
        offset += size;
        await as(admin, { type: 'task', id: taskId, name: '复测分支', expectedHead: head });
        upload.push(
          (
            await required(warm.url, admin, {
              type: 'upload',
              register: null,
              taskId,
              expectedHead: head,
              commits: [commit]
            })
          ).serverMs
        );
        merge.push(
          (
            await required(warm.url, admin, {
              type: 'merge_branch',
              taskId,
              title: '复测分支',
              description: '',
              expectedSource: commit.commitId
            })
          ).serverMs
        );
      }
      const after = await usage();
      report[`upload${size}`] = stats(upload);
      report[`oneClick${size}`] = stats(merge);
      if (size === changedPerCommit)
        report.storagePerMerge = {
          quotaBytes: Math.round(Number(after.storage - before.storage) / samples),
          databaseBytes: Math.round(Number(after.database - before.database) / samples)
        };
      log(`push ${size}`, JSON.stringify({ upload: report[`upload${size}`], oneClick: report[`oneClick${size}`] }));
    }

    // 每段测量之前先 VACUUM ANALYZE：统计信息过期会主导毫秒级命令的差异（ADMIN-US-218 AC#1 的结论）
    await owner.query('VACUUM ANALYZE');
    // 6. 合并之后的团队页：最近一窗里是复测自己的分支与变更请求
    report.teamPage.after = await teamPage();
    log('teamPage after', JSON.stringify(report.teamPage.after));

    // 每段测量之前先 VACUUM ANALYZE：统计信息过期会主导毫秒级命令的差异（ADMIN-US-218 AC#1 的结论）
    await owner.query('VACUUM ANALYZE');
    // 7. 合并已推送的分支，合并总量一档：分支登记与上传经命令（不计入），merge_branch 在测量模式的通道上测 Edge CPU 与内存
    report.cap = {};
    for (const tier of capTiers) {
      const results = [];
      for (let i = 0; i < capSamples; i++) {
        const head = (await headSeq(owner)).id;
        const taskId = randomUUID();
        const commit = await editCommit(owner, head, window(0, tier), 'number', `C${tier}-${i}`);
        await as(admin, { type: 'task', id: taskId, name: '复测分支', expectedHead: head });
        await as(admin, { type: 'upload', register: null, taskId, expectedHead: head, commits: [commit] });
        const sent = await fresh.send(admin, {
          type: 'merge_branch',
          taskId,
          title: '复测分支',
          description: '',
          expectedSource: commit.commitId
        });
        results.push(sent);
        if (sent.status !== 200) log(`cap ${tier} #${i} failed: ${sent.status} ${JSON.stringify(sent.body)}`);
        if ((i + 1) % 25 === 0) log(`cap ${tier} ${i + 1} / ${capSamples}`);
      }
      const ok = results.filter(sample => sample.status === 200);
      report.cap[tier] = {
        failures: results.length - ok.length,
        failureStatuses: [...new Set(results.filter(sample => sample.status !== 200).map(sample => sample.status))],
        cpuMs: stats(results.map(sample => sample.cpuMs ?? 0)),
        memoryMb: stats(results.map(sample => sample.memoryMb)),
        serverMs: ok.length ? stats(ok.map(sample => sample.serverMs)) : null
      };
      log(`cap ${tier}`, JSON.stringify(report.cap[tier]));
    }
    // 每段测量之前先 VACUUM ANALYZE：统计信息过期会主导毫秒级命令的差异（ADMIN-US-218 AC#1 的结论）
    await owner.query('VACUUM ANALYZE');
    // 8. 起点落后 100 个版本的分支：生成合并预览并合并（merge_branch 一条命令）。每个样本在当时的主干头上开一条分支、推送改 100 条的
    //    版本（经命令，不计时），再批量写下 100 个改 5 条的主干版本（与造数同一个写法），然后合并：起点恰好落后 100 个版本，中间的主干版本
    //    与目标规模的历史同形。前一半在复用通道上测耗时、后一半在测量模式的通道上测 Edge CPU 与内存；规模种子只改资产价格，这里与前面
    //    各项都不改价格，分支与中间的版本按字段合并、没有冲突。主干因此再长 samples × 2 × 100 个版本，这一项放在最后
    const behindTiming = [];
    const behindResource = [];
    const behindTotal = samples * 2;
    for (let k = 0; k < behindTotal; k++) {
      // 这一段里主干每个样本长 100 个版本：每 50 个样本重新收集一次统计信息（相当于 autovacuum 的 ANALYZE）
      if (k > 0 && k % 50 === 0) await owner.query('ANALYZE');
      const head = (await headSeq(owner)).id;
      const taskId = randomUUID();
      const commit = await editCommit(owner, head, window((k % 100) * 100, 100), 'text', `G${k}`);
      await as(admin, { type: 'task', id: taskId, name: '复测分支', expectedHead: head });
      await as(admin, { type: 'upload', register: null, taskId, expectedHead: head, commits: [commit] });
      await extendMainline(owner, context, context.next, behind);
      context.next += behind;
      const base = (
        await owner.query(
          `SELECT coalesce(c.mainline_seq, 0)::int AS seq FROM admin_private.tasks t LEFT JOIN rx_team.trunk_commits c
             ON c.team_id = t.team_id AND c.app_id = t.app_id AND c.commit_id = t.base WHERE t.team_id = $1 AND t.id = $2`,
          [seed.teamId, taskId]
        )
      ).rows[0].seq;
      const before = await headSeq(owner);
      if (before.seq - base !== behind) throw new Error(`behind branch #${k} is ${before.seq - base} versions behind`);
      const data = {
        type: 'merge_branch',
        taskId,
        title: '复测分支',
        description: '',
        expectedSource: commit.commitId
      };
      if (k < samples) behindTiming.push((await required(warm.url, admin, data)).serverMs);
      else {
        const sent = await fresh.send(admin, data);
        if (sent.status !== 200) throw new Error(`behind merge failed: ${sent.status} ${JSON.stringify(sent.body)}`);
        behindResource.push(sent);
      }
      if ((k + 1) % 50 === 0) log(`behind ${k + 1} / ${behindTotal}`);
    }
    report.behind100 = {
      serverMs: stats(behindTiming),
      cpuMs: stats(behindResource.map(sample => sample.cpuMs)),
      memoryMb: stats(behindResource.map(sample => sample.memoryMb)),
      freshServerMs: stats(behindResource.map(sample => sample.serverMs))
    };
    log('behind100', JSON.stringify(report.behind100));
    report.finalHeadSeq = (await headSeq(owner)).seq;
    report.checks = checks(report);
  } finally {
    for (const cleanup of cleanups) await cleanup().catch(() => undefined);
  }
  if (process.env['BENCH_OUT']) await writeFile(process.env['BENCH_OUT'], `${JSON.stringify(report, null, 2)}\n`);
  for (const check of report.checks)
    log(`${check.pass ? 'PASS' : 'FAIL'} ${check.item}: ${check.measured} (≤ ${check.limit})`);
}

await main();

import { getEntityMetadata, type EntityType, type RxDB } from '@aiao/rxdb';
import { computeCommitExchangeRecordFingerprint } from '@aiao/rxdb-plugin-working-tree/exchange';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { diffRecords } from '../changes.js';
import { checkRecords } from '../checks.js';
import type { ChangeSet, Command, Commit, Identity, Records, Resolution } from '../model.js';
import { mergeRecords } from '../records.js';
import { namespaceOf, systemFieldOf } from '../schema.js';
import { assetSchema } from '../schema.testing.js';
import { applyMigrations } from '../server/migrate.js';
import { pgReads } from '../server/reads.testing.js';
import { installRealtime } from '../server/realtime-fixture.js';
import { CollaborationRepository } from '../server/repository.js';
import { readLocalRecords } from './local-records.testing.js';
import { openTeamDatabase, type TeamDatabase } from './team-database.js';
import { assetEntities } from './team-entities.testing.js';
import { grantsSession, pgliteTeamFactory, teamIdentity } from './team-fixture.testing.js';

/**
 * ADMIN-US-226 V5（Node 层）：本机把分支的修改重放到最新主干，结果与服务端对同一组起点、来源、目标与冲突选择生成的合并预览比对。
 *
 * 拓扑沿用 `team-exchange.integration.spec.ts`：服务端是临时 Docker PostgreSQL 上的协作仓储，团队库是 Node 里启用了 working-tree 的
 * PGlite。每个场景：服务端上建起点 B（合并进主干）、来源 S（一条带 PR 的任务）与目标 T（另一条任务合并进主干），对 S 的 PR 发
 * `candidate` 命令得到合并预览；本机导入主干到 T、在 T 上建分支，用同一个 `mergeRecords()` 算出合并结果，先用同一份检查规则
 * （`checkRecords()`）求检查结果，检查通过才把结果相对 T 的差异作为一批写入（`entityManager.mutations`，整批成功或整批不写），
 * 再从团队库读回。比对：记录内容的规范化文本（只看清单里的业务字段，系统字段是每台设备自己的簿记）、冲突清单、检查结果逐项相同；
 * 检查不通过（撞唯一键、引用已删除的记录）时本机不写入、分支不动。可以写入的场景再把重放后的分支存成版本、推送并生成合并预览：
 * 推送被接受，新的预览没有冲突、检查通过。结论与数据写进验证记录（`v5-replay-parity.json`）。
 */
const run = promisify(execFile);
const container = `admin-replay-parity-${randomUUID()}`;
let pool: pg.Pool;
let repository: CollaborationRepository;
let started = false;
const admin: Identity = { id: randomUUID(), email: 'replay-parity@example.test', verified: true };
const teamId = randomUUID();
const appId = 'assets';
const command = (data: Record<string, unknown>) => ({ operationId: randomUUID(), ...data }) as Command;
const op = (data: Record<string, unknown>) => repository.operation(admin, teamId, appId, command(data));
const reads = () => pgReads(pool);
const head = async () => (await reads().branch(admin, teamId, appId)).head;
const system = systemFieldOf(assetSchema);
const namespace = namespaceOf(assetSchema);
const results: Record<string, unknown>[] = [];

beforeAll(async () => {
  const password = randomUUID();
  await run('docker', [
    'run',
    '--rm',
    '-d',
    '--name',
    container,
    '-e',
    `POSTGRES_PASSWORD=${password}`,
    '-p',
    '127.0.0.1::5432',
    'supabase/postgres:17.6.1.136'
  ]);
  started = true;
  const { stdout } = await run('docker', ['port', container, '5432']);
  const connection = {
    host: '127.0.0.1',
    port: Number(stdout.trim().split(':').at(-1)),
    password,
    database: 'postgres',
    connectionTimeoutMillis: 2000
  };
  pool = new pg.Pool({ ...connection, user: 'postgres', max: 6 });
  await vi.waitFor(
    async () => {
      await pool.query('SELECT 1');
    },
    { timeout: 45000, interval: 500 }
  );
  const superuser = new pg.Client({ ...connection, user: 'supabase_admin' });
  await superuser.connect();
  try {
    await installRealtime(superuser);
  } finally {
    await superuser.end();
  }
  await applyMigrations(pool);
  repository = new CollaborationRepository(pool);
  await repository.initialize({
    teamId,
    appId,
    name: 'Replay',
    bootstrapKey: randomUUID(),
    admin,
    schema: assetSchema
  });
  // 免审批：B 与 T 由管理员直接合并进主干
  await op({ type: 'policy', stages: [], expectedVersion: 1 });
}, 90000);

afterAll(async () => {
  const file = path.resolve(
    import.meta.dirname,
    '../../../../requirements/plans/evidence/sync-workbench-validation/v5-replay-parity.json'
  );
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify({ measuredAt: new Date().toISOString(), data: results }, null, 2)}\n`);
  await pool?.end();
  if (started) await run('docker', ['stop', container]);
}, 20000);

/** 一个任务提交（平台交换记录）：唯一的父是 `parent`，单元共用提交 ID，指纹由平台函数计算。 */
function commitOf(parent: string, changes: ChangeSet[]): Commit {
  const id = randomUUID();
  const draft = {
    commitId: id,
    parentIds: [parent],
    kind: 'normal' as const,
    message: 'v5',
    authorId: admin.id,
    createdAt: new Date().toISOString(),
    units: changes.map(change => ({ ...change, unitId: id, transactionId: null, origin: 'local' as const }))
  };
  return { ...draft, contentFingerprint: computeCommitExchangeRecordFingerprint(draft) };
}

/** 从当前主干头开一条任务、上传一个把记录从 `before` 改成 `after` 的版本并建 PR；返回 PR 标识与任务头。 */
async function branchOff(before: Records, after: Records, from?: string) {
  const start = from ?? (await head());
  const id = randomUUID();
  await op({ type: 'task', id, name: id, expectedHead: start });
  const commit = commitOf(start, diffRecords(before, after, namespace));
  await op({ type: 'upload', register: null, taskId: id, expectedHead: start, commits: [commit] });
  await op({ type: 'pr', id, taskId: id, title: id, description: '', target: 'shared' });
  await op({ type: 'pr_state', prId: id, status: 'review', expectedRevision: 0 });
  return { prId: id, start, source: commit.commitId };
}

/** 服务端对 PR 生成合并预览并读出完整内容（记录、冲突与检查）。 */
async function candidate(prId: string, resolutions: Resolution[]) {
  const state = await reads().read(admin, teamId, appId);
  const pr = state.prs.find(item => item.id === prId)!;
  const created = (await op({ type: 'candidate', prId, expectedRevision: pr.revision, resolutions })) as {
    candidateId: string;
  };
  return reads().readCandidate(admin, teamId, appId, created.candidateId);
}

/** 把一组改动直接合并进主干（免审批），返回新的主干头。 */
async function mergeIn(before: Records, after: Records) {
  const { prId } = await branchOff(before, after);
  const preview = await candidate(prId, []);
  expect(preview.conflicts, 'setup merge has conflicts').toEqual([]);
  expect(preview.checks, 'setup merge fails checks').toEqual([]);
  await op({
    type: 'merge',
    prId,
    candidateId: preview.id,
    expectedSource: preview.source,
    expectedTarget: preview.target
  });
  return head();
}

/** 记录内容的规范化文本：只留清单里的业务字段，记录与字段都按标识排序。 */
function canonical(records: Records): string {
  const rows = Object.keys(records)
    .sort()
    .map(id => {
      const row = records[id];
      const fields = Object.keys(row.fields)
        .filter(field => !system(row.entity, field))
        .sort()
        .map(field => [field, row.fields[field] ?? null]);
      return [id, row.entity, fields];
    });
  return JSON.stringify(rows);
}

const typeOf = (rxdb: RxDB, entity: string): EntityType =>
  rxdb.config.entities.find(type => getEntityMetadata(type).name === entity)!;

/** 本机团队库：导入服务端主干到当前头，在头上建分支并切过去。 */
async function localSpace(): Promise<{ space: TeamDatabase; branch: string }> {
  const scope = { userId: admin.id, teamId, appId };
  const space = await openTeamDatabase(
    pgliteTeamFactory(assetEntities),
    scope,
    teamIdentity(scope),
    grantsSession(scope, ['read', 'edit']).session
  );
  const seen: string[] = [];
  for (;;) {
    const page = await reads().exchange(admin, teamId, appId, { branch: 'shared' }, seen);
    if (page.commits.length) {
      const status = await space.tree.status();
      const imported = await space.tree.importCommits(page.commits, {
        expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
        expectedHeadRevision: status.headRevision,
        expectedWorkingTreeRevision: status.workingTreeRevision
      });
      if (!imported.ok) throw new Error(`import rejected: ${JSON.stringify(imported)}`);
    }
    if (!page.more) break;
    seen.push(page.commits.at(-1)!.commitId);
  }
  const branch = `replay-${randomUUID().slice(0, 8)}`;
  const top = (await space.tree.listCommits({ limit: 1 })).headCommitId!;
  const created = await space.tree.createBranchFromCommit(branch, top);
  if (!created.ok) throw new Error(`branch rejected: ${created.reason}`);
  await space.switchBranch(branch);
  return { space, branch };
}

/** 把合并结果相对 T 的差异作为一批写进当前分支：新增、按字段修改、删除在同一次 `mutations` 里，整批成功或整批不写。 */
async function writeDiff(space: TeamDatabase, target: Records, merged: Records): Promise<void> {
  const rxdb = space.rxdb;
  const batch = { create: new Map(), update: new Map(), remove: new Map() } as Parameters<
    typeof rxdb.entityManager.mutations
  >[0];
  const add = (kind: 'create' | 'update' | 'remove', type: EntityType, instance: unknown) => {
    const set = batch[kind].get(type) ?? new Set();
    set.add(instance as never);
    batch[kind].set(type, set);
  };
  for (const id of new Set([...Object.keys(target), ...Object.keys(merged)])) {
    const before = target[id];
    const after = merged[id];
    if (before && after && canonical({ [id]: before }) === canonical({ [id]: after })) continue;
    const type = typeOf(rxdb, (after ?? before).entity);
    if (!before) {
      const fields = Object.fromEntries(Object.entries(after.fields).filter(([field]) => !system(after.entity, field)));
      add('create', type, rxdb.entityManager.instantiate(type, { ...fields, id } as never));
      continue;
    }
    const found = await firstValueFrom(rxdb.entityManager.getRepository(type).get(id as never));
    if (!after) {
      add('remove', type, found);
      continue;
    }
    for (const [field, value] of Object.entries(after.fields))
      if (!system(after.entity, field)) Object.assign(found as object, { [field]: value });
    add('update', type, found);
  }
  await rxdb.entityManager.mutations(batch);
}

/**
 * 比对一个场景：服务端的合并预览与本机重放。检查不通过时本机不写入、分支保持在 T（工作树为空、内容等于 T）；
 * 检查通过时写入、读回比对，再把这条分支存成版本推送上去、对最新主干生成预览。
 */
async function compare(
  name: string,
  scenario: { base: Records; source: Records; target: Records; resolutions?: Resolution[] }
) {
  const baseHead = await mergeIn({}, scenario.base);
  const { prId } = await branchOff(scenario.base, scenario.source, baseHead);
  const targetHead = await mergeIn(scenario.base, scenario.target);
  const { records: target } = await reads().readRecords(admin, teamId, appId);
  const resolutions = scenario.resolutions ?? [];
  // 选择之前：两边列出的冲突逐项相同（有选择的场景先不带选择生成一次预览）
  const unresolvedLocal = mergeRecords(scenario.base, scenario.source, target, [], system);
  if (resolutions.length) {
    const unresolvedServer = await candidate(prId, []);
    expect(unresolvedLocal.conflicts, `${name}: conflicts before choice`).toEqual(unresolvedServer.conflicts);
  }
  const server = await candidate(prId, resolutions);
  const local = mergeRecords(scenario.base, scenario.source, target, resolutions, system);
  const localChecks = checkRecords(assetSchema, local.records);
  const { space, branch } = await localSpace();
  const outcome: Record<string, unknown> = {
    name,
    conflictsBeforeChoice: unresolvedLocal.conflicts.length,
    conflicts: server.conflicts.length,
    checks: server.checks.length
  };
  try {
    expect(local.conflicts, `${name}: conflicts`).toEqual(server.conflicts);
    expect(localChecks, `${name}: checks`).toEqual(server.checks);
    expect(canonical(local.records), `${name}: merged records`).toBe(canonical(server.records));
    if (localChecks.length) {
      // 检查不通过：不写入，分支不动
      const status = await space.tree.status();
      expect(status.branchId).toBe(branch);
      expect(status.entryCount).toBe(0);
      const stored = await readLocalRecords(space.rxdb, space.rxdb.config.entities, assetSchema);
      expect(canonical(stored)).toBe(canonical(target));
      outcome['replay'] = 'refused-by-checks';
      return outcome;
    }
    await writeDiff(space, target, local.records);
    const stored = await readLocalRecords(space.rxdb, space.rxdb.config.entities, assetSchema);
    expect(canonical(stored), `${name}: replayed records`).toBe(canonical(server.records));
    outcome['replay'] = 'written';
    // 推送重放后的分支：存成版本、导出、作为新任务上传并生成合并预览
    if ((await space.tree.status()).entryCount > 0) {
      const status = await space.tree.status();
      const committed = await space.tree.commit('v5 replay', {
        expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
        expectedHeadRevision: status.headRevision,
        expectedWorkingTreeRevision: status.workingTreeRevision,
        authorId: admin.id,
        operationId: randomUUID()
      });
      expect(committed.ok, JSON.stringify(committed)).toBe(true);
      const { commits } = await space.tree.exportCommits({ afterCommitId: targetHead });
      const taskId = randomUUID();
      await op({ type: 'task', id: taskId, name: taskId, expectedHead: targetHead });
      await op({
        type: 'upload',
        register: null,
        taskId,
        expectedHead: targetHead,
        commits: JSON.parse(JSON.stringify(commits))
      });
      await op({ type: 'pr', id: taskId, taskId, title: taskId, description: '', target: 'shared' });
      await op({ type: 'pr_state', prId: taskId, status: 'review', expectedRevision: 0 });
      const pushed = await candidate(taskId, []);
      expect(pushed.conflicts, `${name}: pushed conflicts`).toEqual([]);
      expect(pushed.checks, `${name}: pushed checks`).toEqual([]);
      outcome['pushed'] = 'accepted-clean';
    }
    return outcome;
  } catch (error) {
    outcome['error'] = String(error).slice(0, 2000);
    throw error;
  } finally {
    results.push(outcome);
    await space.close();
  }
}

/** 一条资产（分类 `category`）。 */
const asset = (name: string, category: string, extra: Record<string, unknown> = {}) => ({
  entity: 'Asset',
  fields: { name, status: '在用', purchasePrice: 100, purchaseDate: null, categoryId: category, ...extra }
});
const category = (name: string) => ({ entity: 'AssetCategory', fields: { name, description: null } });

describe('ADMIN-US-226 V5：本机重放与服务端合并预览逐字一致', () => {
  it('主干删除了分支改过的记录（冲突，采用保留目标）', async () => {
    const [c, x] = [randomUUID(), randomUUID()];
    const base = { [c]: category(`分类-${c}`), [x]: asset(`资产-${x}`, c) };
    const outcome = await compare('target-deleted-source-modified', {
      base,
      source: { ...base, [x]: asset(`资产-${x}`, c, { status: '维修中' }) },
      target: { [c]: base[c] },
      resolutions: [{ key: `${x}/$record`, choice: 'target' }]
    });
    expect(outcome['conflictsBeforeChoice']).toBe(1);
  }, 120000);

  it('分支删除了主干改过的记录（冲突，采用来源）', async () => {
    const [c, x] = [randomUUID(), randomUUID()];
    const base = { [c]: category(`分类-${c}`), [x]: asset(`资产-${x}`, c) };
    const outcome = await compare('source-deleted-target-modified', {
      base,
      source: { [c]: base[c] },
      target: { ...base, [x]: asset(`资产-${x}`, c, { purchasePrice: 999 }) },
      resolutions: [{ key: `${x}/$record`, choice: 'source' }]
    });
    expect(outcome['conflictsBeforeChoice']).toBe(1);
  }, 120000);

  it('双方新建的记录撞唯一键：两边都是检查不通过，本机不写入、分支不动', async () => {
    const c = randomUUID();
    const name = `撞名-${c}`;
    const base = { [c]: category(`分类-${c}`) };
    const outcome = await compare('unique-collision', {
      base,
      source: { ...base, [randomUUID()]: asset(name, c) },
      target: { ...base, [randomUUID()]: asset(name, c) }
    });
    expect(outcome['replay']).toBe('refused-by-checks');
    expect(outcome['checks']).toBeGreaterThan(0);
  }, 120000);

  it('分支新建的记录引用了主干已删除的记录：两边都是检查不通过，本机不写入、分支不动', async () => {
    const [c, keep] = [randomUUID(), randomUUID()];
    const base = { [c]: category(`分类-${c}`), [keep]: category(`保留-${keep}`) };
    const outcome = await compare('dangling-reference', {
      base,
      source: { ...base, [randomUUID()]: asset(`悬空-${c}`, c) },
      target: { [keep]: base[keep] }
    });
    expect(outcome['replay']).toBe('refused-by-checks');
    expect(outcome['checks']).toBeGreaterThan(0);
  }, 120000);

  it('同一字段冲突并带选择（采用来源），另各改一个不同的字段', async () => {
    const [c, x] = [randomUUID(), randomUUID()];
    const base = { [c]: category(`分类-${c}`), [x]: asset(`资产-${x}`, c) };
    const outcome = await compare('same-field-with-choice', {
      base,
      source: { ...base, [x]: asset(`资产-${x}`, c, { status: '维修中', purchasePrice: 250 }) },
      target: { ...base, [x]: asset(`资产-${x}（已盘点）`, c, { status: '闲置' }) },
      resolutions: [{ key: `${x}/status`, choice: 'source' }]
    });
    expect(outcome['conflictsBeforeChoice']).toBe(1);
    expect(outcome['pushed']).toBe('accepted-clean');
  }, 120000);

  /** 带种子的随机历史：B 有若干分类与资产，S、T 各自随机改字段、删除与新建；冲突按种子随机选来源或目标。 */
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    it(`带种子的随机历史 #${seed}`, async () => {
      let state = seed * 2654435761;
      const random = () => {
        state = (state * 1103515245 + 12345) % 2147483648;
        return state / 2147483648;
      };
      const categories = Array.from({ length: 3 }, () => randomUUID());
      const assets = Array.from({ length: 12 }, () => randomUUID());
      const base: Records = {};
      for (const id of categories) base[id] = category(`分类-${id}`);
      for (const id of assets) base[id] = asset(`资产-${id}`, categories[Math.floor(random() * 3)]);
      const mutate = (label: string) => {
        const next: Records = structuredClone(base);
        for (const id of assets) {
          const dice = random();
          if (dice < 0.12) delete next[id];
          else if (dice < 0.4) next[id].fields['status'] = `${label}-${Math.floor(random() * 3)}`;
          else if (dice < 0.6) next[id].fields['purchasePrice'] = Math.floor(random() * 1000);
        }
        if (random() < 0.5) next[randomUUID()] = asset(`新建-${label}-${randomUUID()}`, categories[0]);
        return next;
      };
      const source = mutate('S');
      const target = mutate('T');
      const preview = mergeRecords(base, source, target, [], system);
      const resolutions = preview.conflicts.map(conflict => ({
        key: conflict.key,
        choice: random() < 0.5 ? ('source' as const) : ('target' as const)
      }));
      await compare(`random-${seed}`, { base, source, target, resolutions });
    }, 180000);
  }
});

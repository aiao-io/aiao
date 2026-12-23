/**
 * US-321 AC#1～#6 的真栈用例：一次性 Supabase 栈上只装本包的参考 SQL（01～06），命令入口以两种形态部署在栈的 docker 网络里——
 * Node（`node:26-slim` 里的 `node:http` + `pg`）与 Supabase Edge Runtime（v1.74，Deno + `npm:pg`），由 `scripts/stack.mjs`
 * 用 esbuild 打包、起容器并经环境变量给出地址。两个入口跑同一组用例（`describe.each`），各用自己的分区。
 *
 * 设备是真实的 AiaoRx（PGlite 内存库 + 历史 + 工作树 + 团队插件），推送与拉取全部经 `TeamCommitSync`：上传走命令入口，
 * 下载走 PostgREST 上的只读函数 `rx_team_commit_page()`。服务端有没有写入，以迁移所有者在库里数行为准。
 */
import { AiaoRx, Entity, EntityBase, PropertyType, SyncType } from '@aiao/rx';
import { AiaoRxAdapterPGlite } from '@aiao/rx-adapter-pglite';
import { aiaoRxPluginHistory } from '@aiao/rx-plugin-history';
import { aiaoRxPluginWorkingTree } from '@aiao/rx-plugin-working-tree';
import {
  computeCommitExchangeRecordFingerprint,
  type CommitExchangeRecord
} from '@aiao/rx-plugin-working-tree/exchange';
import { randomUUID } from 'node:crypto';
import { firstValueFrom } from 'rxjs';
import { TeamCommitError, type TeamCommitPartition } from '../../commit-protocol.js';
import type { TeamCommitClient } from '../../commits.js';
import { aiaoRxPluginTeam, type AiaoRxPluginTeam } from '../../plugin.js';
import {
  accessToken,
  account,
  clientOf,
  container,
  holdWorkbenches,
  literal,
  member,
  outcomeOf,
  runId,
  settle,
  sql,
  team,
  until,
  url,
  verified,
  waitingOn,
  type Account
} from './stack-env.js';

const entries: [string, string][] = [
  ['Node', process.env['TEAM_STACK_COMMANDS_NODE'] ?? ''],
  ['Edge Function', process.env['TEAM_STACK_COMMANDS_EDGE'] ?? '']
];

/** 团队里的一条草稿笔记：只经提交交换在设备之间流动（`SyncType.None`）。装饰器交回的增强类才是实体。 */
class DraftNoteBase extends EntityBase {
  declare title: string;
}
const DraftNote = Entity({
  name: 'DraftNote',
  tableName: 'draft_notes',
  sync: { type: SyncType.None, local: { adapter: 'pglite' } },
  properties: [{ name: 'title', type: PropertyType.string }]
})(DraftNoteBase);

/** 一台设备：某个用户的本地库，连着某个命令入口。 */
interface Device {
  readonly who: Account;
  readonly rx: AiaoRx;
  readonly team: AiaoRxPluginTeam;
  readonly client: TeamCommitClient;
}

const opened: AiaoRx[] = [];
let devices = 0;

/** 一台新设备：PGlite 内存库，启用工作树（写下它自己的基线），装上连着命令入口的团队插件。 */
async function device(who: Account, commandsUrl: string): Promise<Device> {
  const rx = new AiaoRx({
    dbName: `commits-${runId}-${devices++}`,
    context: { userId: who.id },
    entities: [DraftNote],
    sync: { type: SyncType.None, local: { adapter: 'pglite' } }
  });
  rx.adapter('pglite', db => new AiaoRxAdapterPGlite(db, { store: 'memory' }));
  rx.use(aiaoRxPluginHistory);
  rx.use(aiaoRxPluginWorkingTree);
  rx.use(aiaoRxPluginTeam, {
    supabase: clientOf(who.id),
    commands: { url: commandsUrl, accessToken: async () => accessToken(who.id) }
  });
  opened.push(rx);
  await rx.connect('pglite');
  await rx.workingTree.enable();
  const [plugin] = rx.getPlugins('team') as AiaoRxPluginTeam[];
  return { who, rx, team: plugin, client: plugin.commits as TeamCommitClient };
}

/** 新建一条笔记并提交，交出提交 ID。 */
async function write(target: Device, title: string): Promise<string> {
  const note = target.rx.entityManager.instantiate(DraftNote);
  note.title = title;
  // 同一进程里有好几台设备：经这台设备的实体管理器保存，不走按类解析的 note.save()
  await target.rx.entityManager.save(note);
  const status = await target.rx.workingTree.status();
  const result = await target.rx.workingTree.commit(`新增 ${title}`, {
    expectedBranch: { branchId: status.branchId, activationRevision: status.activationRevision },
    expectedHeadRevision: status.headRevision,
    expectedWorkingTreeRevision: status.workingTreeRevision,
    authorId: target.who.id,
    operationId: randomUUID()
  });
  expect(result.ok).toBe(true);
  return (result as { commitId: string }).commitId;
}

/** 新建并切到一条本地分支。 */
async function branch(target: Device, branchId: string): Promise<void> {
  await target.rx.versionManager.createBranch(branchId);
  await target.rx.versionManager.switchBranch(branchId);
}

const exportOf = async (target: Device, afterCommitId?: string): Promise<CommitExchangeRecord[]> => [
  ...(await target.rx.workingTree.exportCommits(afterCommitId === undefined ? {} : { afterCommitId })).commits
];
const titlesOf = async (target: Device): Promise<string[]> =>
  (
    await firstValueFrom(
      target.rx.entityManager.getRepository(DraftNote).find({ where: { combinator: 'and', rules: [] } })
    )
  )
    .map(note => note.title)
    .sort();
const countOf = (target: Device): Promise<number> =>
  firstValueFrom(target.rx.entityManager.getRepository(DraftNote).count({ where: { combinator: 'and', rules: [] } }));

/** 服务端在这个分区里的行数：提交、提交变更、引用与回执。 */
async function rowsOf(partition: TeamCommitPartition): Promise<string> {
  const where = `team_id = ${literal(partition.teamId)} AND app_id = ${literal(partition.appId)}`;
  return sql(`SELECT (SELECT count(*) FROM rx_team.commits WHERE ${where}) || '/' ||
    (SELECT count(*) FROM rx_team.commit_changes WHERE ${where}) || '/' ||
    (SELECT count(*) FROM rx_team.refs WHERE ${where}) || '/' ||
    (SELECT count(*) FROM rx_team.commit_operations WHERE ${where})`);
}

/** 断言抛出 {@link TeamCommitError} 并交出它。 */
async function rejection(work: Promise<unknown>): Promise<TeamCommitError> {
  const error: unknown = await work.then(
    () => undefined,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(TeamCommitError);
  return error as TeamCommitError;
}

const teamId = `c-${runId}`;
let alice: Account;
let bob: Account;
let reader: Account;
let outsider: Account;
let unverified: Account;

beforeAll(async () => {
  [alice, bob, reader, outsider, unverified] = await Promise.all(
    ['c-alice', 'c-bob', 'c-reader', 'c-outsider', 'c-unverified'].map(name => account(name))
  );
  await team(teamId, alice);
  await member(teamId, bob, ['read', 'edit']);
  await member(teamId, reader, ['read']);
  await member(teamId, unverified, ['read', 'edit']);
  await verified(unverified, false);
});
// 每个用例只用自己开的设备，用例结束就关：攒到文件末尾一起关时，PGlite 内存库会让测试进程占到 14 GB
afterEach(async () => {
  for (const rx of opened.splice(0)) await rx.disconnectAll();
});

describe.skipIf(!url || !container).each(entries)('US-321 提交图远端交换（命令入口：%s）', (entry, commandsUrl) => {
  const partitionOf = (name: string): TeamCommitPartition => ({
    teamId,
    appId: `${entry.startsWith('Node') ? 'node' : 'edge'}-${name}`
  });

  it('AC#1 设备 A 在任务分支上提交两次并上传；设备 B 下载导入：提交身份一致、分支头快进到 A 的头', async () => {
    const partition = partitionOf('ac1');
    const a = await device(alice, commandsUrl);
    await branch(a, 'task-1');
    await write(a, '第一条');
    const head = await write(a, '第二条');
    const pushed = await a.team.commitSync(partition).push({ ref: 'tasks/1', expectedHead: null });
    expect(pushed).toEqual({ ok: true, head, uploaded: 3, created: 3 });

    const b = await device(bob, commandsUrl);
    await branch(b, 'task-1');
    const pulled = await b.team.commitSync(partition).pull({ ref: 'tasks/1', afterCommitId: null });
    expect(pulled).toEqual({ ok: true, head, imported: 3 });
    // 提交 ID、父链、作者、消息、时间与指纹逐字段相同（交换记录就是这些字段）
    expect(await exportOf(b)).toEqual(await exportOf(a));
    expect((await b.rx.workingTree.exportCommits()).headCommitId).toBe(head);
    expect((await exportOf(b)).map(commit => commit.authorId)).toEqual([null, alice.id, alice.id]);
    expect(await titlesOf(b)).toEqual(['第一条', '第二条']);
    expect(await b.client.head(partition, 'tasks/1')).toEqual({ head, revision: 1 });
  });

  it('AC#2 超时重试以同一操作 ID 再上传：返回原回执、不重复建提交；同一 ID 配不同内容被拒', async () => {
    const partition = partitionOf('ac2');
    const a = await device(alice, commandsUrl);
    await write(a, '一');
    const commits = await exportOf(a);
    const request = { operationId: `op-${randomUUID()}`, ref: 'main', expectedHead: null, commits };
    const first = await a.client.upload(partition, request);
    expect(first).toMatchObject({ ok: true, receipt: { ref: 'main', revision: 1, created: 2 } });
    const rows = await rowsOf(partition);
    expect(await a.client.upload(partition, request)).toEqual(first);
    expect(await rowsOf(partition)).toBe(rows);

    const head = commits[commits.length - 1].commitId;
    await write(a, '二');
    const other = await rejection(
      a.client.upload(partition, { ...request, expectedHead: head, commits: await exportOf(a, head) })
    );
    expect(other.code).toBe('idempotency');
    expect(await rowsOf(partition)).toBe(rows);
  });

  it('AC#3 设备 B 先推进了同一任务：A 以旧的预期头上传被拒并拿到当前头；另存为新分支后上传成功，原提交身份保留', async () => {
    const partition = partitionOf('ac3');
    const a = await device(alice, commandsUrl);
    await branch(a, 'task-3');
    const base = await write(a, '共同起点');
    await a.team.commitSync(partition).push({ ref: 'tasks/3', expectedHead: null });
    const b = await device(bob, commandsUrl);
    await branch(b, 'task-3');
    await b.team.commitSync(partition).pull({ ref: 'tasks/3', afterCommitId: null });

    const bobs = await write(b, 'B 的改动');
    expect(await b.team.commitSync(partition).push({ ref: 'tasks/3', expectedHead: base })).toMatchObject({
      ok: true,
      head: bobs
    });
    const alices = await write(a, 'A 的改动');
    const sync = a.team.commitSync(partition);
    expect(await sync.push({ ref: 'tasks/3', expectedHead: base })).toEqual({
      ok: false,
      reason: 'diverged',
      head: bobs,
      uploaded: 0
    });

    // 另存为新分支：从 A 自己的头建分支、切过去，从分叉点之后推到新引用
    expect((await a.rx.workingTree.createBranchFromCommit('task-3-alice', alices)).ok).toBe(true);
    await a.rx.versionManager.switchBranch('task-3-alice');
    expect(await sync.push({ ref: 'tasks/3-alice', expectedHead: null, since: base })).toEqual({
      ok: true,
      head: alices,
      uploaded: 1,
      created: 1
    });
    const page = await a.client.download(partition, { ref: 'tasks/3-alice', afterCommitId: base });
    expect(page.commits).toEqual(await exportOf(a, base));
    expect(page.commits[0]).toMatchObject({ commitId: alices, parentIds: [base], authorId: alice.id });
    expect(await a.client.head(partition, 'tasks/3')).toMatchObject({ head: bobs });
  });

  it('AC#4 提交作者不是当前会话用户，或指纹与内容不符：被拒，服务端没有任何写入', async () => {
    const partition = partitionOf('ac4');
    const a = await device(alice, commandsUrl);
    await write(a, '作者是 alice');
    const commits = await exportOf(a);
    const b = await device(bob, commandsUrl);
    const before = await rowsOf(partition);
    const forged = await rejection(
      b.client.upload(partition, { operationId: `op-${randomUUID()}`, ref: 'main', expectedHead: null, commits })
    );
    expect(forged.code).toBe('forbidden');
    expect(forged.details).toEqual({ commitId: commits[1].commitId });

    const [root, authored] = commits;
    const tampered = [root, { ...authored, units: [{ ...authored.units[0], patch: { title: '改过' } }] }];
    const mismatch = await rejection(
      a.client.upload(partition, {
        operationId: `op-${randomUUID()}`,
        ref: 'main',
        expectedHead: null,
        commits: tampered
      })
    );
    expect(mismatch.code).toBe('invalid');
    expect(mismatch.details).toEqual({ problem: 'fingerprint_mismatch', commitId: commits[1].commitId });
    expect(await rowsOf(partition)).toBe(before);
    expect(before).toBe('0/0/0/0');
  });

  it('AC#5 分支上的提交超过一页：分批上传、按页下载取完，父先于子，与一次性导出一致', async () => {
    const partition = partitionOf('ac5');
    const a = await device(alice, commandsUrl);
    for (let index = 1; index <= 104; index++) await write(a, `第 ${index} 条`);
    const exported = await exportOf(a);
    expect(exported).toHaveLength(105);
    const pushed = await a.team.commitSync(partition).push({ ref: 'main', expectedHead: null });
    expect(pushed).toMatchObject({ ok: true, uploaded: 105, created: 105 });
    expect(await a.client.head(partition, 'main')).toEqual({ head: exported[104].commitId, revision: 2 });

    // 一页 40 个：三页取完，每页父先于子、接在上一页的最后一个之后
    const pages: CommitExchangeRecord[][] = [];
    let after: string | null = null;
    for (let more = true; more;) {
      const page = await a.client.download(partition, { ref: 'main', afterCommitId: after, limit: 40 });
      pages.push([...page.commits]);
      after = page.commits[page.commits.length - 1].commitId;
      more = page.more;
    }
    expect(pages.map(page => page.length)).toEqual([40, 40, 25]);
    expect(pages.flat()).toEqual(exported);

    // 另一台设备按默认页（100 个）拉取：两页，导入之后与一次性导出逐字段相同
    const b = await device(bob, commandsUrl);
    expect(await b.team.commitSync(partition).pull({ ref: 'main', afterCommitId: null })).toEqual({
      ok: true,
      head: exported[104].commitId,
      imported: 105
    });
    expect(await exportOf(b)).toEqual(exported);
    expect(await countOf(b)).toBe(104);
  });

  it('AC#6 调用者不属于该分区（或只读、邮箱未验证）：上传被拒、下载读到空，不泄露提交内容', async () => {
    const partition = partitionOf('ac6');
    const a = await device(alice, commandsUrl);
    await write(a, '团队内部');
    await a.team.commitSync(partition).push({ ref: 'main', expectedHead: null });
    const rows = await rowsOf(partition);
    const commits = await exportOf(a);

    const stranger = await device(outsider, commandsUrl);
    const upload = await rejection(
      stranger.client.upload(partition, {
        operationId: `op-${randomUUID()}`,
        ref: 'other',
        expectedHead: null,
        commits
      })
    );
    expect(upload.code).toBe('forbidden');
    expect(upload.details).toEqual({});
    expect((await rejection(stranger.client.download(partition, { ref: 'main', afterCommitId: null }))).code).toBe(
      'forbidden'
    );
    const raw = await clientOf(outsider.id).rpc('rx_team_commit_page', {
      p_team_id: teamId,
      p_app_id: partition.appId,
      p_ref: 'main',
      p_after: null,
      p_limit: 100
    });
    expect(raw).toMatchObject({ data: null, error: null });
    expect(await stranger.client.head(partition, 'main')).toBeNull();
    expect((await clientOf(outsider.id).from('rx_team_refs').select('*')).data).toEqual([]);
    expect((await clientOf(outsider.id).schema('rx_team').from('commits').select('*')).error).not.toBeNull();

    const readOnly = await device(reader, commandsUrl);
    expect(
      (
        await rejection(
          readOnly.client.upload(partition, {
            operationId: `op-${randomUUID()}`,
            ref: 'other',
            expectedHead: null,
            commits
          })
        )
      ).code
    ).toBe('forbidden');
    expect((await readOnly.client.download(partition, { ref: 'main', afterCommitId: null })).commits).toEqual(commits);

    const pending = await device(unverified, commandsUrl);
    expect(
      (
        await rejection(
          pending.client.upload(partition, {
            operationId: `op-${randomUUID()}`,
            ref: 'other',
            expectedHead: null,
            commits
          })
        )
      ).code
    ).toBe('forbidden');
    expect((await rejection(pending.client.download(partition, { ref: 'main', afterCommitId: null }))).code).toBe(
      'forbidden'
    );
    expect(await rowsOf(partition)).toBe(rows);
  });

  it('上传与撤掉同一个人的 edit 同时进行：不死锁，上传先完成，撤权排在它之后生效', async () => {
    const partition = partitionOf('revoke-race');
    const writer = await account(`c-writer-${partition.appId}`);
    await member(teamId, writer, ['read', 'edit']);
    const w = await device(writer, commandsUrl);
    await write(w, '撤权之前');
    const commits = await exportOf(w);
    const manager = await device(alice, commandsUrl);
    const [current] = (await manager.team.members.list(teamId)).filter(item => item.userId === writer.id);
    const release = await holdWorkbenches();
    // 上传已经锁住他的成员行（FOR SHARE），停在读主干名上；之后写提交时外键要对团队行取 KEY SHARE
    const uploading = settle(
      w.client.upload(partition, { operationId: `op-${randomUUID()}`, ref: 'main', expectedHead: null, commits })
    );
    // 上传停住之后再撤权：撤权先锁团队行，再等那一行成员
    const revoking = settle(
      until(waitingOn('SELECT trunk FROM rx_team.workbenches%')).then(() =>
        manager.team.members.setPermissions(teamId, writer.id, ['read'], current.generation)
      )
    );
    try {
      await until(waitingOn('%rx_team_set_permissions%'));
    } finally {
      await release();
    }
    const [uploaded, revoked] = await Promise.all([uploading, revoking]);
    expect([uploaded, revoked].map(outcomeOf)).toEqual(['ok', 'ok']);
    expect(uploaded).toMatchObject({ value: { ok: true, receipt: { ref: 'main', created: 2 } } });
    expect(revoked).toMatchObject({ value: { generation: current.generation + 1 } });
    expect(await rowsOf(partition)).toBe('2/1/1/1');
    const head = commits[commits.length - 1].commitId;
    await write(w, '撤权之后');
    const after = await rejection(
      w.client.upload(partition, {
        operationId: `op-${randomUUID()}`,
        ref: 'main',
        expectedHead: head,
        commits: await exportOf(w, head)
      })
    );
    expect(after.code).toBe('forbidden');
  });
});

describe.skipIf(!url || !container)('US-321 下载：服务端写下的合并提交（US-322 的形状）随侧枝一起下发', () => {
  it('合并提交与它带进来的侧枝在同一页、父先于子，另一台设备原样导入', async () => {
    const partition: TeamCommitPartition = { teamId, appId: 'merge' };
    const commandsUrl = entries[0][1];
    const a = await device(alice, commandsUrl);
    const base = await write(a, '主干');
    await a.team.commitSync(partition).push({ ref: 'main', expectedHead: null });
    await branch(a, 'task-m');
    await write(a, '任务一');
    const taskHead = await write(a, '任务二');
    await a.team.commitSync(partition).push({ ref: 'tasks/m', expectedHead: null, since: base });

    // 服务端合并（US-322 的引擎会这样写）：第一父是主干头，第二父是任务头，单元是任务相对主干的全部改动
    const sideUnits = (await exportOf(a, base))
      .flatMap(commit => commit.units)
      .map(unit => ({ ...unit, unitId: randomUUID() }));
    const merge = {
      commitId: randomUUID(),
      parentIds: [base, taskHead],
      kind: 'merge' as const,
      message: '合并 tasks/m',
      authorId: alice.id,
      createdAt: new Date('2026-12-18T12:00:00.000Z'),
      units: sideUnits
    };
    const contentFingerprint = computeCommitExchangeRecordFingerprint(merge);
    const where = `${literal(teamId)}, ${literal('merge')}`;
    await sql(`INSERT INTO rx_team.commits (team_id, app_id, commit_id, parent_ids, kind, message, author_id, created_at,
        content_fingerprint, uploaded_by)
      VALUES (${where}, ${literal(merge.commitId)}, ARRAY[${literal(base)}, ${literal(taskHead)}], 'merge',
        ${literal(merge.message)}, ${literal(alice.id)}, '2026-12-18T12:00:00.000Z', ${literal(contentFingerprint)}, ${literal(alice.id)});
      INSERT INTO rx_team.commit_changes (team_id, app_id, commit_id, sequence, unit_id, transaction_id, namespace, entity,
        entity_id, operation, patch, inverse_patch, origin)
      SELECT ${where}, ${literal(merge.commitId)}, x.ordinality - 1, x.value ->> 'unitId', x.value ->> 'transactionId',
        x.value ->> 'namespace', x.value ->> 'entity', x.value ->> 'entityId', x.value ->> 'operation',
        nullif(x.value -> 'patch', 'null'::jsonb), nullif(x.value -> 'inversePatch', 'null'::jsonb), x.value ->> 'origin'
      FROM jsonb_array_elements(${literal(JSON.stringify(sideUnits))}::jsonb) WITH ORDINALITY AS x(value, ordinality);
      UPDATE rx_team.refs SET head = ${literal(merge.commitId)}, revision = revision + 1
      WHERE team_id = ${literal(teamId)} AND app_id = 'merge' AND ref = 'main';`);
    const stored = await a.client.download(partition, { ref: 'main', afterCommitId: base, limit: 1 });
    expect(stored.commits.map(commit => commit.commitId)).toEqual([
      ...(await exportOf(a, base)).map(commit => commit.commitId),
      merge.commitId
    ]);
    expect(stored.more).toBe(false);

    const b = await device(bob, commandsUrl);
    expect(await b.team.commitSync(partition).pull({ ref: 'main', afterCommitId: null, pageSize: 1 })).toMatchObject({
      ok: true,
      head: merge.commitId
    });
    expect(await titlesOf(b)).toEqual(['主干', '任务一', '任务二']);
  });
});

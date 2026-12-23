/**
 * US-334 钩子位置的契约：
 * - A 部分：不装扩展时每条命令对存储的调用序列（锁、读、写、通知与回执的先后），扩展点落地前后逐条不变；
 * - B 部分：装上一个只记位置的扩展，钩子在序列里的位置——检查、推导与重放钩子在回执查找之后，`afterCommand` 在平台最后一次写入
 *   之后、通知与回执之前，重放只带 `beforeReplay`；
 * - C 部分：目标引用已被压缩合并收走（US-336 的终态）时，装了扩展先问 `beforeUpload`、放行了才以 `source_merged` 拒绝；不装扩展
 *   时照旧先是 `source_merged`（Admin ADMIN-US-290 E2 的平台后续 P-E4）；
 * - D 部分：`beforePullCommand` 每条 PR 与工作台命令调一次（组合命令以外层的命令名），在平台的锁（团队行、成员行、PR 行）与回执
 *   查找之后、平台的任何校验与写入之前，重放时不调（同上，P-E2）。
 */
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import { teamExtensionError, type TeamPullCommandCheck, type TeamServerExtension } from '../server/extension.js';
import { editTeamPull, listTeamPulls, readTeamWorkbench, submitTeamPull } from '../server/pull-engine.js';
import { parseTeamPullEditCommand, parseTeamSubmitCommand } from '../server/pull-parse.js';
import type { TeamAppBinding, TeamPullStore } from '../server/pull-store.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { commandTour } from './command-fixtures.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import { deskMemory, type DeskState, type DeskTx } from './extension-fixtures.js';
import {
  admin,
  author,
  finance,
  merger,
  now,
  PriceDesk,
  prices,
  priceSchema,
  priceUnit,
  reviewer,
  taskCommit
} from './pull-fixtures.js';

/** 记下每个事务里调用了哪些存储方法（引用锁带上名字，PR 读取带上是否加锁）。 */
class RecordingDatabase extends MemoryTeamDatabase {
  readonly calls: string[][] = [];

  override transaction<T>(work: (store: TeamPullStore, app: TeamAppBinding<void>) => Promise<T>): Promise<T> {
    const calls: string[] = [];
    this.calls.push(calls);
    return super.transaction((store, app) => work(recording(store, calls), app));
  }

  /** 最近一个事务的调用序列。 */
  last(): string[] {
    return this.calls.at(-1) ?? [];
  }
}

/** 一次调用记成的文字。 */
function callText(name: string, args: readonly unknown[]): string {
  if (name === 'lockRef') return `lockRef:${String(args[1])}`;
  if (name === 'readPull') return args[2] === true ? 'readPull:lock' : 'readPull';
  return name;
}

function recording(store: TeamPullStore, calls: string[]): TeamPullStore {
  return new Proxy(store, {
    get: (target, property, receiver) => {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value !== 'function') return value;
      const method = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        calls.push(callText(String(property), args));
        return method.apply(target, args);
      };
    }
  });
}

/** 一个开好工作台、主干上有一个空根的价目表。 */
async function desk() {
  const database = new RecordingDatabase();
  const opened = await new PriceDesk(undefined, database).open();
  return { desk: opened, database };
}

describe('A：不装扩展时的存储调用序列', () => {
  it('上传：新引用、已有引用、根与主干的种子', async () => {
    const database = new RecordingDatabase();
    const fresh = new PriceDesk(undefined, database);
    await fresh.register(admin, priceSchema);
    await fresh.upload(author, 'main', null, [rootCommit('root')]);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "canWrite",
        "lockRef:main",
        "readReceipt",
        "readTrunk",
        "readCommits",
        "lockRoot",
        "insertCommits",
        "writeRef",
        "announceRef",
        "writeReceipt",
        "sweepReceipts",
      ]
    `);
    const unit = () => [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })];
    await fresh.upload(author, 'tasks/a', null, [taskCommit('a-1', 'root', author, unit())]);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "canWrite",
        "lockRef:tasks/a",
        "readReceipt",
        "readTrunk",
        "readCommits",
        "insertCommits",
        "writeRef",
        "announceRef",
        "writeReceipt",
        "sweepReceipts",
      ]
    `);
    await fresh.upload(author, 'tasks/a', 'a-1', [taskCommit('a-2', 'a-1', author, unit())]);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "canWrite",
        "lockRef:tasks/a",
        "readReceipt",
        "readTrunk",
        "readCommits",
        "insertCommits",
        "writeRef",
        "announceRef",
        "writeReceipt",
        "sweepReceipts",
      ]
    `);
    const notes = new PriceDesk({ teamId: 'acme', appId: 'notes' }, database);
    await notes.upload(author, 'main', null, [rootCommit('r2')]);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "canWrite",
        "lockRef:main",
        "readReceipt",
        "readTrunk",
        "readCommits",
        "lockRoot",
        "insertCommits",
        "writeRef",
        "announceRef",
        "writeReceipt",
        "sweepReceipts",
      ]
    `);
  });

  it('建 PR、生成候选、三种审核、合并、关闭与重开', async () => {
    const { desk: d, database } = await desk();
    await d.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await d.create(author, 'tasks/t');
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readWorkbench",
        "readHead",
        "openPullOf",
        "insertPull",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.candidate(author, pull.pullId);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readPull:lock",
        "readWorkbench",
        "readHead",
        "readHead",
        "readTaskChain",
        "readMainlineAfter",
        "readRecords",
        "findRecords",
        "insertCandidate",
        "updatePull",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.requestChanges(finance, pull.pullId);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readPull:lock",
        "readWorkbench",
        "readCandidates",
        "readHead",
        "readHead",
        "readReviews",
        "members",
        "insertReview",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.dismiss(admin, pull.pullId, finance);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readPull:lock",
        "readWorkbench",
        "readCandidates",
        "readHead",
        "readHead",
        "readReviews",
        "members",
        "insertReview",
        "insertAudit",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.approve(reviewer, pull.pullId);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readPull:lock",
        "readWorkbench",
        "readCandidates",
        "readHead",
        "readHead",
        "readReviews",
        "members",
        "insertReview",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.merge(merger, pull.pullId);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readPull:lock",
        "readWorkbench",
        "readCandidates",
        "readHead",
        "readHead",
        "readReviews",
        "members",
        "lockRef:main",
        "lockRef:tasks/t",
        "readTaskChain",
        "readMainlineAfter",
        "readRecords",
        "findRecords",
        "insertCommits",
        "writeRecords",
        "recordMerge",
        "writeRef",
        "updatePull",
        "insertAudit",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.task(author, 'u', [priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 2 })]);
    const other = await d.create(author, 'tasks/u');
    await d.setState(author, other.pullId, 'closed');
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readPull:lock",
        "updatePull",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.setState(author, other.pullId, 'open');
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readPull:lock",
        "openPullOf",
        "updatePull",
        "announce",
        "writePullReceipt",
      ]
    `);
  });

  it('登记 schema（第一次与之后）、改规则与三种读取', async () => {
    const database = new RecordingDatabase();
    const d = new PriceDesk(undefined, database);
    await d.register(admin, priceSchema);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readWorkbench",
        "lockRef:main",
        "allRecords",
        "writeWorkbench",
        "insertAudit",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.upload(author, 'main', null, [rootCommit('root')]);
    await d.register(admin, { ...priceSchema, version: 2 });
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readWorkbench",
        "allRecords",
        "writeWorkbench",
        "insertAudit",
        "announce",
        "writePullReceipt",
      ]
    `);
    await d.policy(admin, { stages: [], keepApprovals: false });
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
        "readWorkbench",
        "writeWorkbench",
        "insertAudit",
        "announce",
        "writePullReceipt",
      ]
    `);
    await readTeamWorkbench(d.as(reviewer));
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "members",
        "readWorkbench",
      ]
    `);
    await listTeamPulls(d.as(reviewer));
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "members",
        "listPulls",
      ]
    `);
    await d.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await d.create(author, 'tasks/t');
    await d.view(reviewer, pull.pullId);
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "members",
        "readPull",
        "readWorkbench",
        "readReviews",
        "members",
      ]
    `);
  });

  it('重放：上传、建 PR 与合并以同一操作 ID 重发', async () => {
    const { desk: d, database } = await desk();
    const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const body = uploadBody('tasks/t', null, [task], 'op-replay-upload');
    const upload = () => uploadTeamCommits(d.database, author, parseTeamCommitUpload(d.partition, body), { now });
    await upload();
    await upload();
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "canWrite",
        "lockRef:tasks/t",
        "readReceipt",
      ]
    `);
    const pull = await d.create(author, 'tasks/t', { operationId: 'op-replay-create' });
    await d.create(author, 'tasks/t', { operationId: 'op-replay-create' });
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
      ]
    `);
    await d.candidate(author, pull.pullId);
    await d.approve(reviewer, pull.pullId);
    await d.merge(merger, pull.pullId, { operationId: 'op-replay-merge' });
    await d.merge(merger, pull.pullId, { operationId: 'op-replay-merge' });
    expect(database.last()).toMatchInlineSnapshot(`
      [
        "lockTeam",
        "members",
        "readPullReceipt",
      ]
    `);
  });
});

/** 装了测试应用存储的记录库（B 部分）。 */
class RecordingDesk extends MemoryTeamDatabase<DeskTx, DeskState> {
  readonly calls: string[][] = [];

  constructor() {
    super({ extension: deskMemory });
  }

  override transaction<T>(work: (store: TeamPullStore, app: TeamAppBinding<DeskTx>) => Promise<T>): Promise<T> {
    const calls: string[] = [];
    this.calls.push(calls);
    return super.transaction((store, app) => work(recording(store, calls), app));
  }

  last(): string[] {
    return this.calls.at(-1) ?? [];
  }
}

/** 每个钩子都在，只在调用序列里记一个 `▶钩子名`，交回中性的值。 */
function marking(database: RecordingDesk): TeamServerExtension<DeskTx> {
  const mark = (hook: string) => database.last().push(`▶${hook}`);
  return {
    beforeUpload: async () => void mark('beforeUpload'),
    beforeOpenPull: async () => void mark('beforeOpenPull'),
    pullSteward: async (_context, pull) => {
      mark('pullSteward');
      return pull.authorId;
    },
    excludedReviewers: async () => {
      mark('excludedReviewers');
      return [];
    },
    mergeBlockers: async () => {
      mark('mergeBlockers');
      return [];
    },
    beforeReplay: async () => void mark('beforeReplay'),
    afterCommand: async () => void mark('afterCommand')
  };
}

/** 平台的写入（含通知与回执）。 */
const writes = new Set([
  'insertCommits',
  'writeRef',
  'writeWorkbench',
  'writeRecords',
  'recordMerge',
  'insertPull',
  'updatePull',
  'insertCandidate',
  'insertReview',
  'insertAudit',
  'announce',
  'announceRef',
  'writeReceipt',
  'writePullReceipt',
  'sweepReceipts'
]);

/** 通知与回执（上传之后的通知 `announceRef` 是 US-343 加的）。 */
const notices = new Set(['announce', 'announceRef', 'writeReceipt', 'writePullReceipt']);

/** 钩子的位置：检查、推导与重放钩子在回执查找之后；afterCommand 之后只剩通知与回执；重放只有 beforeReplay。 */
function assertPlacement(calls: readonly string[]): void {
  const lookup = calls.findIndex(call => call === 'readReceipt' || call === 'readPullReceipt');
  const hooks = calls.flatMap((call, index) => (call.startsWith('▶') ? [index] : []));
  for (const index of hooks) expect(index).toBeGreaterThan(lookup);
  const replayed = lookup >= 0 && !calls.some(call => writes.has(call));
  if (replayed) expect(calls.filter(call => call.startsWith('▶'))).toEqual(['▶beforeReplay']);
  const after = calls.indexOf('▶afterCommand');
  if (after < 0) return;
  const tail = calls.slice(after + 1);
  expect(tail).toEqual(
    calls.includes('readReceipt') ? ['announceRef', 'writeReceipt', 'sweepReceipts'] : ['announce', 'writePullReceipt']
  );
  expect(calls.slice(0, after).filter(call => notices.has(call))).toEqual([]);
}

describe('B：钩子在调用序列里的位置', () => {
  it('每条命令：检查与推导在回执查找之后，afterCommand 在最后一次写入之后、通知与回执之前；重放只带 beforeReplay', async () => {
    const database = new RecordingDesk();
    const plain = new PriceDesk(prices, database);
    await plain.register(admin, priceSchema);
    await plain.upload(author, 'main', null, [rootCommit('root')]);
    const d = new PriceDesk(prices, database, marking(database));
    const sequences: Record<string, string[]> = {};
    const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const body = uploadBody('tasks/t', null, [task], 'op-b-upload');
    await d.uploadBody(author, body);
    sequences['upload'] = database.last();
    await d.uploadBody(author, body);
    sequences['upload replay'] = database.last();
    const pull = await d.create(author, 'tasks/t', { operationId: 'op-b-create' });
    sequences['create'] = database.last();
    await d.create(author, 'tasks/t', { operationId: 'op-b-create' });
    sequences['create replay'] = database.last();
    await d.candidate(author, pull.pullId);
    sequences['candidate'] = database.last();
    await d.approve(reviewer, pull.pullId);
    sequences['review'] = database.last();
    await d.view(reviewer, pull.pullId);
    sequences['read'] = database.last();
    await d.merge(merger, pull.pullId, { operationId: 'op-b-merge' });
    sequences['merge'] = database.last();
    await d.merge(merger, pull.pullId, { operationId: 'op-b-merge' }).catch(() => undefined);
    await d.task(author, 'u', [priceUnit('insert', 'p2', { id: 'p2', sku: 'B', amount: 2 })]);
    const other = await d.create(author, 'tasks/u');
    await d.setState(author, other.pullId, 'closed');
    sequences['close'] = database.last();
    await d.setState(author, other.pullId, 'open');
    sequences['reopen'] = database.last();
    await d.policy(admin, { stages: [], keepApprovals: false });
    sequences['policy'] = database.last();
    await d.register(admin, { ...priceSchema, version: 2 });
    sequences['schema'] = database.last();
    for (const calls of Object.values(sequences)) assertPlacement(calls);
    expect(sequences).toMatchInlineSnapshot(`
      {
        "candidate": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "readPull:lock",
          "readWorkbench",
          "▶pullSteward",
          "readHead",
          "readHead",
          "readTaskChain",
          "readMainlineAfter",
          "readRecords",
          "findRecords",
          "insertCandidate",
          "updatePull",
          "▶afterCommand",
          "announce",
          "writePullReceipt",
        ],
        "close": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "readPull:lock",
          "readWorkbench",
          "▶pullSteward",
          "updatePull",
          "▶afterCommand",
          "announce",
          "writePullReceipt",
        ],
        "create": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "readWorkbench",
          "readHead",
          "▶beforeOpenPull",
          "openPullOf",
          "insertPull",
          "▶afterCommand",
          "announce",
          "writePullReceipt",
        ],
        "create replay": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "▶beforeReplay",
        ],
        "merge": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "readPull:lock",
          "readWorkbench",
          "readCandidates",
          "readHead",
          "readHead",
          "readReviews",
          "members",
          "▶pullSteward",
          "▶excludedReviewers",
          "▶mergeBlockers",
          "lockRef:main",
          "lockRef:tasks/t",
          "readTaskChain",
          "readMainlineAfter",
          "readRecords",
          "findRecords",
          "insertCommits",
          "writeRecords",
          "recordMerge",
          "writeRef",
          "updatePull",
          "insertAudit",
          "▶afterCommand",
          "announce",
          "writePullReceipt",
        ],
        "policy": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "readWorkbench",
          "writeWorkbench",
          "insertAudit",
          "▶afterCommand",
          "announce",
          "writePullReceipt",
        ],
        "read": [
          "members",
          "readPull",
          "readWorkbench",
          "readCandidates",
          "readHead",
          "readHead",
          "readReviews",
          "members",
          "▶pullSteward",
          "▶excludedReviewers",
          "▶mergeBlockers",
        ],
        "reopen": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "readPull:lock",
          "readWorkbench",
          "▶pullSteward",
          "▶beforeOpenPull",
          "openPullOf",
          "updatePull",
          "▶afterCommand",
          "announce",
          "writePullReceipt",
        ],
        "review": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "readPull:lock",
          "readWorkbench",
          "readCandidates",
          "readHead",
          "readHead",
          "readReviews",
          "members",
          "▶pullSteward",
          "▶excludedReviewers",
          "insertReview",
          "▶afterCommand",
          "announce",
          "writePullReceipt",
        ],
        "schema": [
          "lockTeam",
          "members",
          "readPullReceipt",
          "readWorkbench",
          "allRecords",
          "writeWorkbench",
          "insertAudit",
          "▶afterCommand",
          "announce",
          "writePullReceipt",
        ],
        "upload": [
          "canWrite",
          "lockRef:tasks/t",
          "readReceipt",
          "readTrunk",
          "▶beforeUpload",
          "readCommits",
          "insertCommits",
          "writeRef",
          "▶afterCommand",
          "announceRef",
          "writeReceipt",
          "sweepReceipts",
        ],
        "upload replay": [
          "canWrite",
          "lockRef:tasks/t",
          "readReceipt",
          "▶beforeReplay",
        ],
      }
    `);
  });

  it('扩展一个钩子都不给：每条命令的调用序列与不装扩展时相同', async () => {
    const run = async (extension: TeamServerExtension | undefined) => {
      const database = new RecordingDatabase();
      const d = new PriceDesk(prices, database, extension);
      await d.register(admin, priceSchema);
      await d.upload(author, 'main', null, [rootCommit('root')]);
      await d.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
      const pull = await d.create(author, 'tasks/t');
      await d.candidate(author, pull.pullId);
      await d.approve(reviewer, pull.pullId);
      await d.merge(merger, pull.pullId);
      return database.calls;
    };
    expect(await run({})).toEqual(await run(undefined));
  });
});

/** 来源引用 `tasks/t`（头是 `t-1`）已被压缩合并收走的价目表：前面的步骤都不经扩展。 */
async function mergedSource() {
  const database = new RecordingDesk();
  const plain = new PriceDesk(prices, database);
  await plain.open({
    stages: [{ name: 'review', minimum: 1, reviewers: [] }],
    keepApprovals: false,
    mergeMethod: 'squash'
  });
  await plain.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
  const { pullId } = await plain.create(author, 'tasks/t');
  await plain.candidate(author, pullId);
  await plain.approve(reviewer, pullId);
  await plain.merge(merger, pullId);
  const late = taskCommit('t-2', 't-1', author, [priceUnit('update', 'p1', { amount: 2 }, { amount: 1 })]);
  /** 装上（或不装）扩展，交出向它再上传一个新提交的函数：交回拒绝的错误，预期头可以给过期的。 */
  const attach = (extension: TeamServerExtension<DeskTx> | undefined) => {
    const desk = new PriceDesk(prices, database, extension);
    return (expectedHead: string | null = 't-1') =>
      desk.upload(author, 'tasks/t', expectedHead, [late]).then(
        () => undefined,
        (error: unknown) => error
      );
  };
  return { database, pullId, attach };
}

describe('C：上传到已被压缩合并收走的来源引用', () => {
  const upToTrunk = ['canWrite', 'lockRef:tasks/t', 'readReceipt', 'readTrunk'];

  it('装了扩展：beforeUpload 的拒绝先于 source_merged，钩子拿到引用的终态；什么都不写', async () => {
    const { database, pullId, attach } = await mergedSource();
    const seen: unknown[] = [];
    const push = attach({
      beforeUpload: async ({ current }) => {
        seen.push(current);
        throw teamExtensionError('forbidden', 'ext:not_branch_owner', '只有分支的所有者能推送');
      }
    });
    const before = structuredClone(database.state);
    expect(await push()).toMatchObject({ code: 'forbidden', details: { problem: 'ext:not_branch_owner' } });
    expect(seen).toEqual([expect.objectContaining({ head: 't-1', squashedBy: pullId })]);
    expect(database.last()).toEqual(upToTrunk);
    expect(database.state).toEqual(before);
  });

  it('装了扩展而 beforeUpload 放行：以 source_merged 拒绝，先于 diverged；afterCommand 不被调用', async () => {
    const { database, pullId, attach } = await mergedSource();
    const merged = { code: 'state', details: { problem: 'source_merged', ref: 'tasks/t', pullId } };
    const push = attach(marking(database));
    for (const expectedHead of ['t-1', null]) {
      expect(await push(expectedHead)).toMatchObject(merged);
      expect(database.last()).toEqual([...upToTrunk, '▶beforeUpload']);
    }
  });

  it('不装扩展、或扩展不给 beforeUpload：照旧先是 source_merged，先于 diverged', async () => {
    const { database, pullId, attach } = await mergedSource();
    const merged = { code: 'state', details: { problem: 'source_merged', ref: 'tasks/t', pullId } };
    for (const extension of [undefined, {}]) {
      expect(await attach(extension)(null)).toMatchObject(merged);
      expect(database.last()).toEqual(upToTrunk);
    }
  });
});

/** 走一遍全部命令，交出每一步的目标 PR 与那个事务的存储调用序列。 */
async function touredCalls(extensionOf: (database: RecordingDesk) => TeamServerExtension<DeskTx>) {
  const database = new RecordingDesk();
  const steps: { label: string; pullId: string | null; calls: string[] }[] = [];
  await commandTour(new PriceDesk(prices, database, extensionOf(database)), async ({ label, pullId, body, send }) => {
    await send(body);
    steps.push({ label, pullId, calls: [...database.last()] });
  });
  return steps;
}

describe('D：beforePullCommand', () => {
  const mark = '▶beforePullCommand';

  it('位置：平台的锁与回执查找之后、平台的任何校验与写入之前；除了它与先锁一次目标 PR，调用序列与不给它时相同', async () => {
    const plain = await touredCalls(() => ({}));
    const hooked = await touredCalls(database => ({
      beforePullCommand: async () => void database.last().push(mark)
    }));
    const locked = ['lockTeam', 'members', 'readPullReceipt'];
    const expected = plain.map(step => {
      expect(step.calls.slice(0, locked.length)).toEqual(locked);
      const target = step.pullId === null ? [] : ['readPull:lock'];
      return { ...step, calls: [...locked, ...target, mark, ...step.calls.slice(locked.length)] };
    });
    expect(hooked).toEqual(expected);
  });

  it('每条命令一次：外层的命令名（组合命令也是）、解析过的请求与目标 PR 此刻的行；重放与 idempotency 都不调', async () => {
    const checks: TeamPullCommandCheck[] = [];
    const database = new RecordingDesk();
    const d = new PriceDesk(prices, database, {
      beforePullCommand: async (_context, check) => void checks.push(check)
    });
    await commandTour(d, async ({ name, pullId, body, send }) => {
      const pull = pullId === null ? null : structuredClone(database.state.pulls[`acme|prices|${pullId}`]);
      checks.length = 0;
      const sent = { ...body, meta: { admin: { type: name } } };
      await send(sent);
      expect(checks).toMatchObject([{ name, input: sent, pull }]);
      await send(sent);
      await expect(send(body)).rejects.toMatchObject({ code: 'idempotency' });
      expect(checks).toHaveLength(1);
    });
  });

  it('上下文：调用者的成员状态、操作 ID 与当前时刻；请求与 PR 都是副本，改了不影响这条命令', async () => {
    const seen: unknown[] = [];
    const database = new RecordingDesk();
    const d = await new PriceDesk(prices, database, {
      beforePullCommand: async ({ caller, operationId, userId, partition, now: at }, check) => {
        seen.push({ caller, operationId, userId, partition, at });
        Object.assign(check.input, { title: '被钩子改了' });
        Object.assign(check.pull ?? {}, { state: 'closed', revision: 9 });
      }
    }).open();
    await d.task(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    seen.length = 0;
    const pull = await d.create(author, 'tasks/t', { operationId: 'op-d-create', title: '调价' });
    expect(pull.title).toBe('调价');
    expect(seen).toEqual([
      {
        caller: { userId: author, permissions: ['read', 'edit'], generation: expect.any(Number) },
        operationId: 'op-d-create',
        userId: author,
        partition: prices,
        at: now
      }
    ]);
    await d.candidate(author, pull.pullId);
    expect((await d.view(author, pull.pullId)).pull).toMatchObject({ state: 'open', revision: 2, title: '调价' });
  });

  /** 一个待审核的 PR 与发一条平台会拒绝的命令：交回拒绝的错误。 */
  const doomed: Record<string, (d: PriceDesk<DeskTx, DeskState>, pullId: string) => Promise<unknown>> = {
    forbidden: (d, pullId) => d.approve(author, pullId),
    not_found: d =>
      editTeamPull(
        d.as(author),
        'missing',
        parseTeamPullEditCommand({ operationId: 'op-d', expectedRevision: 1, title: 'x' })
      ),
    state: (d, pullId) => d.setState(author, pullId, 'open'),
    stale: d => {
      const body = { operationId: 'op-d', sourceRef: 'tasks/u', title: 'u', expectedSourceHead: 'moved' };
      return submitTeamPull(d.as(author), parseTeamSubmitCommand(body));
    },
    conflict: (d, pullId) =>
      editTeamPull(
        d.as(author),
        pullId,
        parseTeamPullEditCommand({ operationId: 'op-d', expectedRevision: 9, title: 'x' })
      ),
    blocked: (d, pullId) => d.merge(merger, pullId)
  };

  it.each(Object.entries(doomed))('平台会以 %s 拒绝的命令：扩展的拒绝在先，放行了才轮到平台', async (code, send) => {
    const database = new RecordingDesk();
    const plain = await new PriceDesk(prices, database).open();
    for (const name of ['t', 'u'])
      await plain.task(author, name, [priceUnit('insert', name, { id: name, sku: name, amount: 1 })]);
    const { pullId } = await plain.create(author, 'tasks/t');
    await plain.candidate(author, pullId);
    const before = structuredClone(database.state);
    const attempt = (extension: TeamServerExtension<DeskTx>) =>
      send(new PriceDesk(prices, database, extension), pullId).then(
        () => undefined,
        (error: unknown) => error
      );
    const refusing: TeamServerExtension<DeskTx> = {
      beforePullCommand: async () => {
        throw teamExtensionError('conflict', 'ext:admin_revision', '页面已经过期', { revision: 3 });
      }
    };
    expect(await attempt(refusing)).toMatchObject({
      code: 'conflict',
      details: { problem: 'ext:admin_revision', revision: 3 }
    });
    const seen: string[] = [];
    const passing: TeamServerExtension<DeskTx> = {
      beforePullCommand: async (_context, { pull }) => void seen.push(pull?.pullId ?? 'none')
    };
    expect(await attempt(passing)).toMatchObject({ code });
    expect(seen).toEqual([code === 'not_found' || code === 'stale' ? 'none' : pullId]);
    // PriceDesk 每次构造都重新登记成员（代次加一）：其余状态逐项不变
    expect({ ...database.state, members: null }).toEqual({ ...before, members: null });
  });
});

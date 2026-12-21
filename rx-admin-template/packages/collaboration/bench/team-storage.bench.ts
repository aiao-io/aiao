import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Permission } from '../src/model.js';
import { rolePresets } from '../src/roles.js';
import {
  changesOf,
  goldenContext,
  of,
  recordId,
  send,
  Session,
  tokenOf,
  version,
  workbench,
  type Answer,
  type Bench
} from '../src/server/command-golden.testing.js';
import { CollaborationRepository } from '../src/server/repository.js';
import { setTeamMember } from '../src/server/team-members.testing.js';
import { startTestDatabase, type TestDatabase } from '../src/server/test-database.testing.js';
import { percentile, round } from './append-lock-stats.js';
import { platformContext, type PlatformContext } from './platform-route.js';

/**
 * 阶段 C 之前的基准（ADMIN-US-290 构建计划 S0 的 T3，判据 C24）：13 种上移命令现在由 Admin 引擎执行，阶段 C 起交给平台引擎、每条变更请求
 * 命令在团队行上串行（构建计划 F11、§6）。这里在 {@link startTestDatabase} 起的一次性库上量下阶段 C 之前的三组数，阶段 C 之后（T32）照同样
 * 的做法再量一次比较：
 * - B1：一个客户端闭环跑变更请求的生命周期——经命令入口上传（首次登记）、送审、重新生成预览、批准、合并，各命令的耗时分位；
 * - B2：4 个与 16 个客户端同时跑同样的生命周期，另在送审之后发一条讨论与一条回复（Admin 专属命令），记各命令的吞吐与耗时分位；主干前进让
 *   预览过期时，所有者重新生成预览再批准或合并（主干保护开着「保留批准」，干净的前进沿用已有批准），这类重试记作争用，不算失败；
 * - B3：B2 的同时另有一个客户端经平台的 `rx_team_set_permissions` 轮流改几名成员的权限（与浏览器同一条 RPC，以登录管理员的身份），记它的
 *   次数与耗时分位（阶段 M 的已知风险：引擎命令共享锁团队的全部成员行，四个以上客户端持续并发时它排不进去，D-43 第 5 项）。
 * 命令经 `command-golden.testing.ts` 的进程内命令入口发出（与 Node 入口、Edge Function 同一个处理函数，不含网络）；阶段 E2 起十二种上移命令改经
 * 平台路线（`platform-route.ts`：浏览器同一份客户端映射、平台客户端与运行时处理函数装配，请求落在 `teams/:团队/apps/:应用/...`），讨论与回复这类
 * Admin 专属命令照旧走 Admin 的命令入口，场景与阶段 C 相同，D-46 据此在阶段 E2 复测判据 C24。任何意外的失败都让基准
 * 失败。结果写成 JSON，数字记进 ADMIN-US-290 的验收证据。
 *
 * 环境变量：BENCH_TEAM_SINGLE_MS（B1 的时长，默认 15000）、BENCH_TEAM_LEVELS（B2 的客户端数，默认 4,16）、BENCH_TEAM_DURATION_MS（B2、B3
 * 每段时长，默认 10000）、BENCH_TEAM_TARGETS（B3 轮流改权限的成员数，默认 5）、BENCH_TEAM_OUT（结果 JSON 的路径，默认
 * `test-output/team-storage/` 下按时间命名）。
 */

/** 读一个正整数的环境变量；写错时报错，不悄悄换成默认值。 */
function positiveEnv(name: string, value: string): number {
  const text = process.env[name] ?? value;
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`${name} 要是正整数：${text}`);
  return parsed;
}

const config = {
  singleMs: positiveEnv('BENCH_TEAM_SINGLE_MS', '15000'),
  levels: (process.env['BENCH_TEAM_LEVELS'] ?? '4,16').split(',').map(level => positiveEnv('level', level)),
  durationMs: positiveEnv('BENCH_TEAM_DURATION_MS', '10000'),
  targets: positiveEnv('BENCH_TEAM_TARGETS', '5'),
  out: process.env['BENCH_TEAM_OUT'] ?? ''
};
const clients = Math.max(1, ...config.levels);

/** 一类命令在一段测量里的结果：次数、吞吐（次/秒）、耗时分位（毫秒）、争用（预期的重试）与失败的错误码计数。 */
interface Measured {
  readonly count: number;
  readonly throughput: number;
  readonly latencyMs: { p50: number; p95: number; max: number } | null;
  readonly contention: number;
  readonly errors: Record<string, number>;
}

/** 一段测量里各类命令的耗时、争用与失败。 */
class Tally {
  private readonly latencies = new Map<string, number[]>();
  private readonly contention = new Map<string, number>();
  private readonly errors = new Map<string, Record<string, number>>();

  /** 计一条命令：成功记耗时，`stale`（主干前进让预览过期）记争用，其余记失败。 */
  async time(kind: string, work: () => Promise<Answer>): Promise<Answer> {
    const started = performance.now();
    const answer = await work();
    const elapsed = performance.now() - started;
    if (answer.status === 200) this.list(kind).push(elapsed);
    else if (answer.body['error'] === 'stale') this.contention.set(kind, (this.contention.get(kind) ?? 0) + 1);
    else {
      const counts = this.errors.get(kind) ?? {};
      const code = String(answer.body['error']);
      counts[code] = (counts[code] ?? 0) + 1;
      this.errors.set(kind, counts);
    }
    return answer;
  }
  /** 计一次 RPC（B3）：成功记耗时，抛错记失败（错误码是 SQLSTATE 或消息）。 */
  async rpc(kind: string, work: () => Promise<unknown>): Promise<void> {
    const started = performance.now();
    try {
      await work();
      this.list(kind).push(performance.now() - started);
    } catch (error) {
      const { code, message } = error as { code?: unknown; message?: unknown };
      const counts = this.errors.get(kind) ?? {};
      const key = typeof code === 'string' ? code : String(message).slice(0, 80);
      counts[key] = (counts[key] ?? 0) + 1;
      this.errors.set(kind, counts);
    }
  }
  summary(durationMs: number): Record<string, Measured> {
    const kinds = new Set([...this.latencies.keys(), ...this.contention.keys(), ...this.errors.keys()]);
    return Object.fromEntries(
      [...kinds].sort().map(kind => {
        const values = this.latencies.get(kind) ?? [];
        const measured: Measured = {
          count: values.length,
          throughput: round((values.length * 1000) / durationMs, 1),
          latencyMs:
            values.length ?
              {
                p50: round(percentile(values, 0.5), 2),
                p95: round(percentile(values, 0.95), 2),
                max: round(Math.max(...values), 2)
              }
            : null,
          contention: this.contention.get(kind) ?? 0,
          errors: this.errors.get(kind) ?? {}
        };
        return [kind, measured];
      })
    );
  }
  private list(kind: string): number[] {
    const found = this.latencies.get(kind);
    if (found) return found;
    const created: number[] = [];
    this.latencies.set(kind, created);
    return created;
  }
}

/** 一个客户端：编者、审核者与它的操作 ID 计数。 */
interface Client {
  readonly index: number;
  readonly editor: string;
  readonly reviewer: string;
  serial: number;
}

/** 变更请求此刻在平台上的样子（平台入口的 GET，与浏览器读取层同一个来源）。 */
function pullOf(context: PlatformContext, bench: Bench, prId: string) {
  return context.route.pull(tokenOf(of(bench, 'admin')), bench, prId);
}

/** 变更请求当前预览的标识、来源与目标：标识读平台的 PR，来源与目标读 Admin 附表的投影 `admin_candidate_meta`（浏览器同一个来源）。 */
async function previewOf(context: PlatformContext, s: Session, prId: string) {
  const { candidateId } = await pullOf(context, s.bench, prId);
  if (candidateId === null) throw new Error(`变更请求 ${prId} 没有预览`);
  const [row] = await s.rows(
    'SELECT source, target FROM public.admin_candidate_meta WHERE team_id = $1 AND app_id = $2 AND id = $3',
    [candidateId]
  );
  return { id: candidateId, source: String(row['source']), target: String(row['target']) };
}

/** 预览过期时最多重新生成几次（主干一直在前进时放弃这一轮）。 */
const refreshes = 8;

/**
 * 一轮生命周期：上传（首次登记）→ 送审 →（B2）讨论与回复 →（B1）重新生成预览 → 批准 → 合并。批准与合并遇到预览过期时所有者重新生成
 * 预览再试。
 */
async function lifecycle(
  context: PlatformContext,
  s: Session,
  tally: Tally,
  client: Client,
  mix: boolean
): Promise<void> {
  const bench = s.bench;
  const name = `c${client.index}-${++client.serial}`;
  const op = () => `${bench.slug}-${name}-op${++client.serial}`;
  const editor = of(bench, client.editor);
  const base = await s.shared();
  const id = recordId(bench, name);
  const commit = version(
    bench,
    `${name}-1`,
    base,
    editor,
    changesOf(bench, {}, { [id]: { entity: 'AssetCategory', fields: { name } } })
  );
  const taskId = `${bench.slug}-${name}`;
  const uploaded = await tally.time('upload', () =>
    send(context, bench, editor, {
      type: 'upload',
      operationId: op(),
      taskId,
      expectedHead: base,
      register: { name, base },
      commits: [commit]
    })
  );
  if (uploaded.status !== 200) return;
  const prId = `${taskId}-pr`;
  const submitted = await tally.time('submit', () =>
    send(context, bench, editor, {
      type: 'submit',
      operationId: op(),
      id: prId,
      taskId,
      title: name,
      description: '',
      expectedSource: commit.commitId
    })
  );
  if (submitted.status !== 200) return;
  if (mix) await discuss(context, bench, tally, client, prId, op);
  else await refresh(context, s, tally, editor.name, prId, op);
  const approve = async () => {
    const preview = await previewOf(context, s, prId);
    return send(context, bench, of(bench, client.reviewer), {
      type: 'review',
      operationId: op(),
      prId,
      candidateId: preview.id,
      expectedSource: preview.source,
      decision: 'approve',
      reason: '',
      expectedRevision: 0
    });
  };
  if (!(await retried(context, s, tally, 'review', prId, editor.name, op, approve))) return;
  const merge = async () => {
    const preview = await previewOf(context, s, prId);
    return send(context, bench, of(bench, 'merger'), {
      type: 'merge',
      operationId: op(),
      prId,
      candidateId: preview.id,
      expectedSource: preview.source,
      expectedTarget: preview.target
    });
  };
  await retried(context, s, tally, 'merge', prId, editor.name, op, merge);
}

/** 执行一条批准或合并；预览过期时所有者重新生成预览再试，返回最终是否成功。 */
async function retried(
  context: PlatformContext,
  s: Session,
  tally: Tally,
  kind: string,
  prId: string,
  owner: string,
  op: () => string,
  work: () => Promise<Answer>
): Promise<boolean> {
  for (let attempt = 0; attempt <= refreshes; attempt++) {
    const answer = await tally.time(kind, work);
    if (answer.status === 200) return true;
    if (answer.body['error'] !== 'stale') return false;
    await refresh(context, s, tally, owner, prId, op);
  }
  return false;
}

/** 所有者重新生成预览（计作 `candidate`）。 */
async function refresh(
  context: PlatformContext,
  s: Session,
  tally: Tally,
  owner: string,
  prId: string,
  op: () => string
) {
  const { revision } = await pullOf(context, s.bench, prId);
  await tally.time('candidate', () =>
    send(context, s.bench, of(s.bench, owner), {
      type: 'candidate',
      operationId: op(),
      prId,
      expectedRevision: revision,
      resolutions: []
    })
  );
}

/** 一条讨论与一条回复（Admin 专属命令，计作 `thread`、`reply`）。 */
async function discuss(
  context: PlatformContext,
  bench: Bench,
  tally: Tally,
  client: Client,
  prId: string,
  op: () => string
) {
  const threadId = `${prId}-thread`;
  const thread = await tally.time('thread', () =>
    send(context, bench, of(bench, client.reviewer), {
      type: 'thread',
      operationId: op(),
      id: threadId,
      prId,
      candidateId: null,
      recordId: null,
      field: null,
      body: 'looks fine?',
      required: false,
      mentions: []
    })
  );
  if (thread.status !== 200) return;
  await tally.time('reply', () =>
    send(context, bench, of(bench, client.editor), {
      type: 'reply',
      operationId: op(),
      threadId,
      body: 'yes',
      mentions: []
    })
  );
}

/** B3：轮流改目标成员的权限（编辑者 ↔ 编辑者加审核），以登录管理员的身份经平台 RPC。 */
async function adjustLoop(db: TestDatabase, bench: Bench, tally: Tally, deadline: number): Promise<void> {
  const targets = Array.from({ length: config.targets }, (_, index) => of(bench, `target${index}`));
  for (let round = 0; performance.now() < deadline; round++) {
    const target = targets[round % targets.length];
    const permissions: readonly Permission[] =
      Math.floor(round / targets.length) % 2 === 0 ? [...rolePresets.editor, 'review'] : rolePresets.editor;
    await tally.rpc('set_permissions', () =>
      setTeamMember(db.pool, bench.teamId, of(bench, 'admin'), target.id, permissions)
    );
  }
}

/** 一段测量：`count` 个客户端闭环跑生命周期，`adjust` 为真时另有改权限的客户端。 */
async function measure(
  context: PlatformContext,
  s: Session,
  roster: readonly Client[],
  options: { mix: boolean; adjust: boolean; durationMs: number }
) {
  const tally = new Tally();
  const started = performance.now();
  const deadline = started + options.durationMs;
  const loop = async (client: Client) => {
    while (performance.now() < deadline) await lifecycle(context, s, tally, client, options.mix);
  };
  await Promise.all([
    ...roster.map(loop),
    ...(options.adjust ? [adjustLoop(context.db, s.bench, tally, deadline)] : [])
  ]);
  return {
    clients: roster.length,
    mix: options.mix,
    adjust: options.adjust,
    commands: tally.summary(performance.now() - started)
  };
}

async function writeResult(result: Record<string, unknown>): Promise<string> {
  const file =
    config.out ?
      path.resolve(config.out)
    : path.join(import.meta.dirname, '..', 'test-output', 'team-storage', `team-storage-${Date.now()}.json`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  return file;
}

/** 预算：建工作台，B1 一段，B2 每档两段（不改权限、改权限），加上余量。 */
const budgetMs = 300_000 + config.singleMs + config.levels.length * 2 * (config.durationMs + 60_000);

describe('平台路线的基准（ADMIN-US-290 构建计划 S0 的 T3，阶段 E2 复测）', () => {
  let db: TestDatabase | null = null;
  let context: PlatformContext;
  let session: Session;
  let roster: Client[];

  beforeAll(async () => {
    const database = await startTestDatabase({ name: 'admin-team-storage-bench', poolSize: clients * 2 + 6 });
    db = database;
    context = platformContext(goldenContext(database, new CollaborationRepository(database.pool)));
    roster = Array.from({ length: clients }, (_, index) => ({
      index,
      editor: `editor${index}`,
      reviewer: `reviewer${index}`,
      serial: 0
    }));
    const bench = await workbench(context, {
      slug: 'bench',
      people: [
        ['merger', 'merger'],
        ...roster.flatMap(client => [[client.editor, 'editor'] as const, [client.reviewer, 'reviewer'] as const]),
        ...Array.from({ length: config.targets }, (_, index) => [`target${index}`, 'editor'] as const)
      ]
    });
    session = new Session(context, bench);
    // 需要审核、保留批准：主干干净地前进时沿用已有批准，并发合并时只需重新生成预览
    await session.silent('admin', {
      type: 'policy',
      stages: [{ id: 'review', name: '审核', minimum: 1, reviewers: [], after: [] }],
      expectedVersion: 1,
      keepApprovals: true
    });
  }, 600_000);
  afterAll(async () => {
    await db?.stop();
  });

  it(
    'B1 单客户端各命令的耗时分位；B2 4 与 16 个客户端的吞吐与耗时分位；B3 同时调整权限的次数与耗时',
    async () => {
      const single = await measure(context, session, roster.slice(0, 1), {
        mix: false,
        adjust: false,
        durationMs: config.singleMs
      });
      console.log(`[team-storage] B1 ${JSON.stringify(single)}`);
      const levels = [];
      for (const count of config.levels)
        for (const adjust of [false, true]) {
          const result = await measure(context, session, roster.slice(0, count), {
            mix: true,
            adjust,
            durationMs: config.durationMs
          });
          console.log(`[team-storage] ${adjust ? 'B3' : 'B2'} ${JSON.stringify(result)}`);
          levels.push(result);
        }
      const file = await writeResult({ generatedAt: new Date().toISOString(), config, single, levels });
      console.log(`[team-storage] 结果写在 ${file}`);
      const failures = [single, ...levels].flatMap(level =>
        Object.entries(level.commands).filter(([, measured]) => Object.keys(measured.errors).length)
      );
      expect(failures).toEqual([]);
      for (const kind of ['upload', 'submit', 'candidate', 'review', 'merge'])
        expect(single.commands[kind]?.count, kind).toBeGreaterThan(0);
      for (const level of levels) {
        expect(level.commands['merge']?.count).toBeGreaterThan(0);
        if (level.adjust) expect(level.commands['set_permissions']?.count).toBeGreaterThan(0);
      }
    },
    budgetMs
  );
});

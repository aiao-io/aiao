import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Identity } from '../src/model.js';
import { rolePresets } from '../src/roles.js';
import { parseSchemaManifest } from '../src/schema.js';
import { CollaborationRepository } from '../src/server/repository.js';
import { joinTeam, setTeamMember } from '../src/server/team-members.testing.js';
import { registerUsers, startTestDatabase, type TestDatabase } from '../src/server/test-database.testing.js';
import { percentile, round } from './append-lock-stats.js';
import { operation, person } from './append-lock-workload.js';

/**
 * 成员行锁的基准（ADMIN-US-290 阶段 M 的 T14 建，阶段 C 的 S4 按平台的锁顺序重量，D-43 第 5 项）。
 *
 * 阶段 M 的引擎命令在取治理行锁之后经 `admin_private.lock_members()` 共享锁团队的**全部**成员行，四个以上引擎客户端持续并发时平台的成员命令
 * （`rx_team_set_permissions` 等）大约每 10 秒才排进去一次。阶段 C 起 Admin 专属命令按平台的锁顺序只锁用到的行（构建计划 C10、§6）：分支登记
 * （`task`）只共享锁调用者自己的成员行（平台的 `rx_team.pull_members()`）与新分支的引用，治理行与 `lock_members()` 不在了。这里在
 * {@link startTestDatabase} 起的一次性库（与集成用例同一个镜像、同一份安装清单）上建一个 BENCH_MEMBER_COUNT（默认 200）名成员的团队，回答两个问题：
 * - 锁调用者的成员行本身多贵：单独调用 `rx_team.pull_members()`（一名成员）的耗时；
 * - 引擎命令与调整权限并发时彼此拖慢多少、有没有死锁：每档 N 个引擎客户端闭环登记分支（`task` 命令），先单独跑（基线），再加一个调整权限的
 *   客户端轮流改 BENCH_MEMBER_TARGETS（默认 10）名成员的权限（编辑者 ↔ 编辑者加审核，与平台的 RPC 同一条路径，以登录管理员的身份调用），记下
 *   两边的吞吐、耗时分位与失败（错误码）。被改权限的成员不发引擎命令；两边只在版本行（写事务的最后一条语句）上排队。任何失败（死锁 40P01、
 *   锁超时等）都让基准失败。
 *
 * 环境变量：BENCH_MEMBER_COUNT（默认 200）、BENCH_MEMBER_TARGETS（默认 10）、BENCH_MEMBER_LEVELS（引擎客户端数，默认 1,4,16）、
 * BENCH_MEMBER_DURATION_MS（每段测量时长，默认 10000）、BENCH_MEMBER_OUT（结果 JSON 的路径，默认 `test-output/member-lock/` 下按时间命名）。
 */

/** 读一个正整数的环境变量；写错时报错，不悄悄换成默认值。 */
function positiveEnv(name: string, value: string): number {
  const text = process.env[name] ?? value;
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(`${name} 要是正整数：${text}`);
  return parsed;
}

const config = {
  members: positiveEnv('BENCH_MEMBER_COUNT', '200'),
  targets: positiveEnv('BENCH_MEMBER_TARGETS', '10'),
  levels: (process.env['BENCH_MEMBER_LEVELS'] ?? '1,4,16').split(',').map(level => positiveEnv('level', level)),
  durationMs: positiveEnv('BENCH_MEMBER_DURATION_MS', '10000'),
  out: process.env['BENCH_MEMBER_OUT'] ?? ''
};
if (config.targets >= config.members)
  throw new Error('BENCH_MEMBER_TARGETS 要少于 BENCH_MEMBER_COUNT（其余成员发引擎命令）');

/** 一类操作在一段测量里的结果：次数、吞吐（次/秒）、耗时分位（毫秒）与失败的错误码计数。 */
interface Measured {
  readonly count: number;
  readonly throughput: number;
  readonly latencyMs: { p50: number; p95: number; max: number } | null;
  readonly errors: Record<string, number>;
}

/** 一段测量里的耗时与失败。 */
class Tally {
  readonly latencies: number[] = [];
  readonly errors: Record<string, number> = {};

  async time(work: () => Promise<unknown>): Promise<void> {
    const started = performance.now();
    try {
      await work();
      this.latencies.push(performance.now() - started);
    } catch (error) {
      const { code, message } = error as { code?: unknown; message?: unknown };
      const key = typeof code === 'string' ? code : String(message).slice(0, 80);
      this.errors[key] = (this.errors[key] ?? 0) + 1;
    }
  }

  summary(durationMs: number): Measured {
    const values = this.latencies;
    return {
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
      errors: this.errors
    };
  }
}

/** 基准用的团队：管理员、工作台、主干头、成员与轮流被改权限的那几名。 */
interface Team {
  readonly admin: Identity;
  readonly workspace: { teamId: string; appId: string };
  readonly head: string;
  readonly members: readonly Identity[];
  readonly targets: readonly Identity[];
}

/** 建工作台（无需审核），登记 `count` 名成员，都经平台的邀请与接受 RPC 以编辑者加入。 */
async function prepareTeam(db: TestDatabase, repository: CollaborationRepository): Promise<Team> {
  const admin = person('member-lock-admin');
  const members = Array.from({ length: config.members }, (_, index) => person(`member-lock-${index}`));
  await registerUsers(db, [admin, ...members]);
  const schema = parseSchemaManifest(
    JSON.parse(
      await readFile(new URL('../../../rx-admin-template/schema/collaboration-schema.json', import.meta.url), 'utf8')
    )
  );
  const workspace = { teamId: `member-lock-${randomUUID().slice(0, 8)}`, appId: 'assets' };
  await repository.initialize({ ...workspace, name: 'member-lock', bootstrapKey: randomUUID(), admin, schema });
  for (const member of members) await joinTeam(db.pool, workspace.teamId, admin, member, rolePresets.editor);
  const { rows } = await db.pool.query<{ head: string | null }>(
    "SELECT head FROM rx_team.refs WHERE team_id = $1 AND app_id = $2 AND ref = 'shared'",
    [workspace.teamId, workspace.appId]
  );
  const head = rows[0]?.head;
  if (!head) throw new Error('基准的工作台没有主干头');
  return { admin, workspace, head, members, targets: members.slice(0, config.targets) };
}

/** 单独调用 `rx_team.pull_members()`（一个事务里共享锁一名成员的行再回滚，Admin 专属命令取的成员锁）`count` 次的耗时分位。 */
async function probeMemberLock(db: TestDatabase, team: Team, count: number) {
  const client = await db.pool.connect();
  try {
    const tally = new Tally();
    const started = performance.now();
    const actor = team.members[config.targets];
    for (let index = 0; index < count; index++)
      await tally.time(async () => {
        await client.query('BEGIN');
        try {
          const { rows } = await client.query<{ n: string }>(
            'SELECT count(*) AS n FROM rx_team.pull_members($1, $2::text[])',
            [team.workspace.teamId, [actor.id]]
          );
          if (Number(rows[0].n) !== 1) throw new Error(`pull_members 锁了 ${rows[0].n} 行`);
        } finally {
          await client.query('ROLLBACK');
        }
      });
    return tally.summary(performance.now() - started);
  } finally {
    client.release();
  }
}

/** 一档：`clients` 个引擎客户端闭环登记分支，`adjust` 为真时另有一个客户端轮流改目标成员的权限。 */
async function runLevel(
  repository: CollaborationRepository,
  db: TestDatabase,
  team: Team,
  clients: number,
  adjust: boolean
) {
  const engine = new Tally();
  const adjusting = new Tally();
  const deadline = performance.now() + config.durationMs;
  const started = performance.now();
  const engineLoop = async (index: number) => {
    // 发引擎命令的是没有被改权限的成员（目标成员之后的那些），客户端多于他们时轮流用
    const actor = team.members[config.targets + (index % (config.members - config.targets))];
    while (performance.now() < deadline)
      await engine.time(() =>
        operation(repository, actor, team.workspace, {
          type: 'task',
          id: randomUUID(),
          name: `member-lock-${index}`,
          expectedHead: team.head
        })
      );
  };
  const adjustLoop = async () => {
    let round = 0;
    while (performance.now() < deadline) {
      const target = team.targets[round % team.targets.length];
      const permissions =
        Math.floor(round / team.targets.length) % 2 === 0 ?
          [...rolePresets.editor, 'review' as const]
        : [...rolePresets.editor];
      await adjusting.time(() => setTeamMember(db.pool, team.workspace.teamId, team.admin, target.id, permissions));
      round++;
    }
  };
  await Promise.all([
    ...Array.from({ length: clients }, (_, index) => engineLoop(index)),
    ...(adjust ? [adjustLoop()] : [])
  ]);
  const elapsed = performance.now() - started;
  return {
    clients,
    adjust,
    engine: engine.summary(elapsed),
    setPermissions: adjust ? adjusting.summary(elapsed) : null
  };
}

async function writeResult(result: Record<string, unknown>): Promise<string> {
  const file =
    config.out ?
      path.resolve(config.out)
    : path.join(import.meta.dirname, '..', 'test-output', 'member-lock', `member-lock-${Date.now()}.json`);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(result, null, 2)}\n`);
  return file;
}

/** 预算：建团队（每名成员两次 RPC），每档基线与并发两段，加上余量。 */
const budgetMs = 600_000 + config.levels.length * 2 * (config.durationMs + 30_000);

describe('成员行锁的基准（ADMIN-US-290 阶段 M 建，阶段 C 起只锁用到的成员行）', () => {
  let db: TestDatabase | null = null;
  let repository: CollaborationRepository;
  let team: Team;

  beforeAll(async () => {
    const database = await startTestDatabase({
      name: 'admin-member-lock-bench',
      poolSize: Math.max(...config.levels) + 4
    });
    db = database;
    repository = new CollaborationRepository(database.pool);
    team = await prepareTeam(database, repository);
  }, 900_000);
  afterAll(async () => {
    await db?.stop();
  });

  it(
    '锁一名成员行的耗时；引擎命令与调整权限并发时的吞吐、耗时分位，没有死锁与失败',
    async () => {
      if (!db) throw new Error('基准库没有起来');
      const memberLock = await probeMemberLock(db, team, 200);
      console.log(`[member-lock] pull_members(1 行) ${JSON.stringify(memberLock.latencyMs)}`);
      const levels = [];
      for (const clients of config.levels)
        for (const adjust of [false, true]) {
          const result = await runLevel(repository, db, team, clients, adjust);
          console.log(`[member-lock] ${JSON.stringify(result)}`);
          levels.push(result);
        }
      const file = await writeResult({
        generatedAt: new Date().toISOString(),
        config,
        memberLock,
        levels
      });
      console.log(`[member-lock] 结果写在 ${file}`);
      const measured = [
        memberLock,
        ...levels.flatMap(level => (level.setPermissions ? [level.engine, level.setPermissions] : [level.engine]))
      ];
      const failures = measured.map(item => item.errors).filter(errors => Object.keys(errors).length);
      expect(failures).toEqual([]);
      for (const level of levels) {
        expect(level.engine.count).toBeGreaterThan(0);
        if (level.adjust) expect(level.setPermissions?.count).toBeGreaterThan(0);
      }
    },
    budgetMs
  );
});

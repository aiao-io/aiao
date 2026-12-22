/**
 * 平台命令在写之前的 Admin 守卫在 PostgreSQL 上（ADMIN-US-290 阶段 E2，T19）：上移命令金样的每个场景照走一遍，每一步在经阶段 C 的命令
 * 入口执行之前，先在一个会回滚的事务里照平台的钩子那样跑一次 `guardPullCommand()`——Admin 存储是平台只读的那一种，写入或加锁的语句
 * 根本发不出去。守卫拒绝时，命令入口随后的回答必须是同一个错误码、说明与详情；守卫放行时，命令入口只能成功，或以守卫之外的那几种原因
 * 拒绝（`team-guards.testing.ts` 的 `afterGuards`）。
 */
import type { TeamPull, TeamPullView, TeamWorkbench } from '@aiao/rx-plugin-team';
import {
  pgTeamBoundDatabase,
  TeamCommitError,
  type TeamCommitPartition,
  type TeamPullStore
} from '@aiao/rx-plugin-team/server';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CollaborationError } from '../model.js';
import type { TeamRequestFacts } from '../team-commands/request.js';
import { goldenContext, of, Session, workbench, type Answer, type GoldenContext } from './command-golden.testing.js';
import { scenarios } from './command-scenarios.testing.js';
import { CollaborationRepository } from './repository.js';
import { pgAdminAppStore, type AdminAppStore } from './team-app-store.js';
import { adminErrorOf } from './team-errors.js';
import type { FinishedPullCommand } from './team-finish.js';
import { guardPullCommand } from './team-guards.js';
import { afterGuards, checkOf, targetOf, translatedAway } from './team-guards.testing.js';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

let db: TestDatabase;
let context: GoldenContext;

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-guards' });
  context = goldenContext(db, new CollaborationRepository(db.pool));
}, 120_000);

afterAll(async () => {
  await db?.stop();
});

const guardedTypes: readonly string[] = [
  'pr',
  'submit',
  'merge_branch',
  'pr_state',
  'candidate',
  'review',
  'dismiss',
  'merge',
  'approve_merge',
  'auto_merge',
  'policy'
] satisfies FinishedPullCommand['type'][];

/**
 * 到不了钩子的几种拒绝（命令入口现在的说法）：冲突选择由翻译拒绝，其余由平台的解析拒绝。走平台之后说法由那边给，守卫自己对它们的判断在
 * `team-guards.spec.ts` 里不经解析核对。
 */
const beforeHook = [
  'candidate/stale/冲突位置已变化，请刷新预览',
  'dismiss/invalid/请求字段不合法',
  'policy/invalid/审批前置阶段必须位于当前阶段之前',
  'policy/invalid/审批阶段或人数无效',
  'policy/invalid/请求字段不合法',
  'review/candidate/尚未生成最终合并预览，检查未通过'
].toSorted();

/** 守卫对一步的回答：放行、拒绝（换回 Admin 的正文），或请求在到钩子之前就被翻译、平台的解析拒绝。 */
type Verdict =
  | { readonly kind: 'passed' }
  | { readonly kind: 'refused'; readonly body: Readonly<Record<string, unknown>> }
  | { readonly kind: 'earlier' };

/** 翻译之前先读的平台状态，经平台自己的存储；变更请求不在时照一条刚删掉的读。 */
async function factsOf(
  session: Session,
  store: TeamPullStore,
  partition: TeamCommitPartition,
  sent: FinishedPullCommand,
  pull: TeamPull | null
): Promise<TeamRequestFacts> {
  const candidateId = pull?.candidateId ?? null;
  const [candidate = null] = candidateId === null ? [] : await store.readCandidates(partition, [candidateId]);
  const promoting = sent.type === 'submit' && pull !== null && pull.state === 'open' && pull.draft === true;
  const bench = await store.readWorkbench(partition);
  return {
    draft: promoting ? { revision: (await session.pr(pull.pullId)).revision } : null,
    view: { pull: pull ?? { revision: 0 }, candidate } as TeamPullView,
    workbench: { policy: bench?.policy } as TeamWorkbench
  };
}

/** 在一个会回滚的事务里做一段工作；工作之后事务号仍没有分配：没有写过一行，也没有锁过一行。 */
async function readOnly<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    const { rows } = await client.query<{ xid: string | null }>('SELECT pg_current_xact_id_if_assigned()::text AS xid');
    expect(rows).toEqual([{ xid: null }]);
    return result;
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
}

/** 一步命令在平台的钩子里会得到什么。 */
const verdictOf = (session: Session, userId: string, sent: FinishedPullCommand): Promise<Verdict> =>
  readOnly(client =>
    pgTeamBoundDatabase<AdminAppStore>(client, sql => pgAdminAppStore(sql)).transaction(async (store, binding) => {
      const { teamId, appId } = session.bench;
      const partition = { teamId, appId };
      const pullId = targetOf(sent);
      const pull = pullId === null ? null : await store.readPull(partition, pullId, false);
      const facts = await factsOf(session, store, partition, sent, pull);
      const check = await checkOf(sent, facts, pull).catch((error: unknown) => {
        if (error instanceof TeamCommitError || error instanceof CollaborationError) return null;
        throw error;
      });
      if (check === null) return { kind: 'earlier' };
      try {
        await guardPullCommand({ app: binding.read(), partition, userId }, check);
        return { kind: 'passed' };
      } catch (error) {
        if (!(error instanceof TeamCommitError)) throw error;
        const { code, message, details } = adminErrorOf(error, { command: sent.type });
        return { kind: 'refused', body: { error: code, message, details } };
      }
    })
  );

/** 命令入口的一次拒绝，写成 `<命令>/<错误码>/<说明>`。 */
const refusalKey = (type: string, { body }: Answer) => `${type}/${String(body['error'])}/${String(body['message'])}`;

/** 每一步先问守卫、再经命令入口执行，两边的回答逐步对上；重发（自带操作 ID）按回执重放，平台不调钩子，不比。 */
class GuardedSession extends Session {
  /** 比过的步：`<命令>:<守卫的回答>` */
  readonly compared: string[] = [];
  /** 在到钩子之前就被拒绝的步，写成命令入口给出的拒绝 */
  readonly earlier: string[] = [];

  override async step(name: string, actor: string | null, command: Record<string, unknown>): Promise<Answer> {
    const type = String(command['type']);
    if (actor === null || !guardedTypes.includes(type) || 'operationId' in command)
      return super.step(name, actor, command);
    const sent = structuredClone({ operationId: this.id(`guard-${this.compared.length}`), ...command }) as unknown;
    const verdict = await verdictOf(this, of(this.bench, actor).id, sent as FinishedPullCommand);
    const answer = await super.step(name, actor, command);
    this.compare(`${this.bench.slug}/${name}`, type, verdict, answer);
    return answer;
  }

  private compare(where: string, type: string, verdict: Verdict, answer: Answer): void {
    this.compared.push(`${type}:${verdict.kind}`);
    if (verdict.kind === 'earlier') {
      expect(answer.status, where).not.toBe(200);
      this.earlier.push(refusalKey(type, answer));
      return;
    }
    if (verdict.kind === 'refused') {
      expect(answer.status, where).not.toBe(200);
      expect(answer.body, where).toEqual(verdict.body);
      return;
    }
    const allowed = [...afterGuards, ...translatedAway];
    expect(
      answer.status === 200 || allowed.includes(refusalKey(type, answer)),
      `${where}: ${JSON.stringify(answer)}`
    ).toBe(true);
  }
}

describe('平台命令的守卫在 PostgreSQL 上：只读，与阶段 C 的命令入口逐步相同', () => {
  it('上移命令金样的每一步，守卫给出的拒绝就是命令入口的拒绝', { timeout: 900_000 }, async () => {
    const compared: string[] = [];
    const earlier: string[] = [];
    for (const scenario of scenarios) {
      const bench = await workbench(context, { slug: scenario.slug, ...scenario.bench });
      const session = new GuardedSession(context, bench);
      await scenario.run(session);
      compared.push(...session.compared);
      earlier.push(...session.earlier);
    }
    // 每种命令都既有放行的、也有拒绝的一步比过：不是因为一步都没比而通过
    const kinds = new Set(compared);
    expect(guardedTypes.filter(type => !kinds.has(`${type}:passed`) || !kinds.has(`${type}:refused`))).toEqual([]);
    expect([...new Set(earlier)].toSorted()).toEqual(beforeHook);
  });
});

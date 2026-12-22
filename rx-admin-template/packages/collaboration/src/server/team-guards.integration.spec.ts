/**
 * 平台命令在写之前的 Admin 守卫在 PostgreSQL 上（ADMIN-US-290 阶段 E2，T19）：走平台的命令的金样每个场景照走一遍，每一步在经组合入口
 * 执行之前，先在平台命令用的那种事务（`adminTeamDatabase()`）里照平台的钩子那样跑一次 `guardPullCommand()`——Admin 存储是平台只读
 * 的那一种，写入或加锁的语句根本发不出去。守卫拒绝、或请求在到钩子之前就被翻译与平台的解析拒绝时，命令入口随后的回答必须是同一个错误码、
 * 说明与详情；守卫放行时，它读到的状态经暂存交到可写的存储上，命令入口只能成功，或以守卫之外的那几种原因拒绝（`team-guards.testing.ts` 的
 * `afterGuards`）。命令入口的回答本身由金样核对（`team-commands.integration.spec.ts`）。
 */
import type { TeamPull, TeamPullView, TeamWorkbench } from '@aiao/rx-plugin-team';
import {
  TeamCommitError,
  type TeamAppBinding,
  type TeamCommitPartition,
  type TeamPullStore
} from '@aiao/rx-plugin-team/server';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CollaborationError } from '../model.js';
import type { TeamRequestFacts } from '../team-commands/request.js';
import { of, Session, workbench, type Answer, type GoldenContext } from './command-golden.testing.js';
import { scenarios } from './command-scenarios.testing.js';
import type { AdminCommandStore } from './team-app-store.js';
import { adminTeamDatabase } from './team-database.js';
import { adminErrorOf } from './team-errors.js';
import type { FinishedPullCommand } from './team-finish.js';
import { compositeGoldenContext, handlerFetch } from './team-golden-path.testing.js';
import { guardPullCommand, rulesOf } from './team-guards.js';
import { afterGuards, checkOf, refusedBeforeHook, targetOf } from './team-guards.testing.js';
import { startTestDatabase, type TestDatabase } from './test-database.testing.js';

let db: TestDatabase;
let context: GoldenContext;

beforeAll(async () => {
  db = await startTestDatabase({ name: 'admin-guards' });
  context = compositeGoldenContext(db, db.pool);
  vi.stubGlobal('fetch', handlerFetch(context.handler));
}, 120_000);

afterAll(async () => {
  vi.unstubAllGlobals();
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

/** 到不了钩子的几种拒绝：阶段的规则、批准没有带预览与冲突选择由翻译拒绝，其余由平台的解析拒绝；说法都与命令入口的相同，逐步比过。 */
const beforeHook = [
  'candidate/stale/冲突位置已变化，请刷新预览',
  'dismiss/invalid/请求字段不合法',
  'policy/invalid/审批前置阶段必须位于当前阶段之前',
  'policy/invalid/审批阶段或人数无效',
  'policy/invalid/请求字段不合法',
  'policy/invalid/需要审核时才能开启保留批准',
  'review/candidate/尚未生成最终合并预览，检查未通过'
].toSorted();

/** 对一步的回答：守卫放行、守卫拒绝，或请求在到钩子之前就被翻译、平台的解析拒绝；拒绝都换回 Admin 的正文。 */
type Verdict =
  | { readonly kind: 'passed' }
  | { readonly kind: 'refused' | 'earlier'; readonly body: Readonly<Record<string, unknown>> };
const bodyOf = ({ code, message, details }: CollaborationError) => ({ error: code, message, details });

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

type Binding = TeamAppBinding<AdminCommandStore>;

/** 守卫放行的各步发出的语句条数，按命令分。 */
const statementsOf = new Map<string, Set<number>>();

/** 在平台命令用的那种事务里做一段工作；工作之后事务号仍没有分配：没有写过一行，也没有锁过一行。 */
async function readOnly<T>(
  work: (store: TeamPullStore, binding: Binding, sent: () => number) => Promise<T>
): Promise<T> {
  const client = await db.pool.connect();
  let sent = 0;
  const counted = new Proxy(client, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key, target);
      if (typeof value !== 'function') return value;
      if (key === 'query') sent++;
      return value.bind(target) as unknown;
    }
  });
  const pool = { connect: () => Promise.resolve(counted) } as unknown as Pool;
  return adminTeamDatabase(pool, { attempts: 1 }).transaction(async (store, binding) => {
    const result = await work(store, binding, () => sent);
    const { rows } = await client.query<{ xid: string | null }>('SELECT pg_current_xact_id_if_assigned()::text AS xid');
    expect(rows).toEqual([{ xid: null }]);
    return result;
  });
}

/** 守卫放行之后：`afterCommand` 拿到的可写存储，暂存里就是守卫判过的那份状态。 */
async function expectHandedOver(
  binding: Binding,
  partition: TeamCommitPartition,
  userId: string,
  sent: FinishedPullCommand
): Promise<void> {
  const { before, rules } = binding.write().scratch();
  const loader = binding.read().loader(partition);
  await loader.workbench();
  expect(before).toEqual(await rulesOf(loader, sent, { id: userId }));
  expect(rules).toBe(before);
}

/** 一步命令在平台的钩子里会得到什么。 */
const verdictOf = (session: Session, userId: string, sent: FinishedPullCommand): Promise<Verdict> =>
  readOnly(async (store, binding, statements) => {
    const { teamId, appId } = session.bench;
    const partition = { teamId, appId };
    const pullId = targetOf(sent);
    const pull = pullId === null ? null : await store.readPull(partition, pullId, false);
    const facts = await factsOf(session, store, partition, sent, pull);
    const check = await checkOf(sent, facts, pull).catch((error: unknown) => refusedBeforeHook(error, sent.type));
    if (check instanceof Error) return { kind: 'earlier', body: bodyOf(check) };
    const before = statements();
    try {
      await guardPullCommand({ app: binding.read(), partition, userId }, check);
    } catch (error) {
      if (!(error instanceof TeamCommitError)) throw error;
      return { kind: 'refused', body: bodyOf(adminErrorOf(error, { command: sent.type })) };
    }
    statementsOf.set(sent.type, (statementsOf.get(sent.type) ?? new Set()).add(statements() - before));
    await expectHandedOver(binding, partition, userId, sent);
    return { kind: 'passed' };
  });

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
    if (verdict.kind !== 'passed') {
      expect(answer.status, where).not.toBe(200);
      expect(answer.body, where).toEqual(verdict.body);
      if (verdict.kind === 'earlier') this.earlier.push(refusalKey(type, answer));
      return;
    }
    expect(
      answer.status === 200 || afterGuards.includes(refusalKey(type, answer)),
      `${where}: ${JSON.stringify(answer)}`
    ).toBe(true);
  }
}

describe('平台命令的守卫在 PostgreSQL 上：只读，与命令入口逐步相同', () => {
  it('走平台的命令的金样每一步，守卫给出的拒绝就是命令入口的拒绝', { timeout: 900_000 }, async () => {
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
    // 守卫要的状态随工作台一条语句读好（C24）：放行的每一步都只发一条，不随变更请求、审核记录与讨论的多少变
    const once = guardedTypes.map(type => [type, [1]]);
    expect(Object.fromEntries([...statementsOf].map(([type, counts]) => [type, [...counts]]))).toEqual(
      Object.fromEntries(once)
    );
  });
});

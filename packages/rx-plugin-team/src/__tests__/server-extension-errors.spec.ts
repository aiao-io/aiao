/**
 * US-334 AC#8 的核心：扩展的错误怎么归类。
 * - 钩子抛的 TeamCommitError：错误码不能是平台保留的、`details.problem` 要带 `ext:` 前缀，否则当作扩展的编程错误；
 * - 不是 TeamCommitError 的错误：平台可重试的 SQLSTATE 一律 `unavailable`（扩展改不了）；其余交给 `mapError`，`transient`
 *   只对约束错误（23 类）成立；
 * - 交回值不合规（掌舵人、回避名单、阻塞、output、announce）同样是编程错误。
 */
import { TeamCommitError, teamExtensionOutputLimit } from '../commit-protocol.js';
import {
  blockersFrom,
  callHook,
  classifiedError,
  effectsFrom,
  excludedFrom,
  hookReadsOf,
  mergeAnnounce,
  stewardFrom,
  teamExtensionError,
  TeamExtensionFault,
  type TeamHookName
} from '../server/extension.js';
import { TeamReadOnlyViolation } from '../server/pg-commit-store.js';
import { author, PriceDesk, prices, priceUnit } from './pull-fixtures.js';

const sqlError = (code: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(`sqlstate ${code}`), { code, ...extra });

async function failureOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => {
      throw new Error('expected a failure');
    },
    (error: unknown) => error
  );
}

function faultOf(work: () => unknown, hook: TeamHookName): TeamExtensionFault {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(TeamExtensionFault);
    expect((error as TeamExtensionFault).hook).toBe(hook);
    return error as TeamExtensionFault;
  }
  throw new Error('expected a fault');
}

describe('callHook：钩子抛的错误', () => {
  it('合规的拒绝原样抛出：teamExtensionError 把 problem 放进细节', async () => {
    const refusal = teamExtensionError('forbidden', 'ext:not_branch_owner', '不是分支的所有者', { ref: 'tasks/1' });
    expect(refusal).toMatchObject({ code: 'forbidden', details: { ref: 'tasks/1', problem: 'ext:not_branch_owner' } });
    expect(await failureOf(callHook('beforeUpload', () => Promise.reject(refusal)))).toBe(refusal);
    expect(await callHook('beforeUpload', async () => 'ok')).toBe('ok');
  });

  it.each(['unauthenticated', 'idempotency', 'internal', 'diverged', 'unavailable'] as const)(
    '保留的错误码 %s：变成 TeamExtensionFault，cause 是原错误',
    async code => {
      const original = new TeamCommitError(code, 'x', { problem: 'ext:any' });
      const fault = await failureOf(callHook('afterCommand', () => Promise.reject(original)));
      expect(fault).toBeInstanceOf(TeamExtensionFault);
      expect(fault).toMatchObject({ hook: 'afterCommand', cause: original });
    }
  );

  it.each([{}, { problem: 'not_branch_owner' }, { problem: 'ext:Upper' }, { problem: 'ext:' }, { problem: 7 }])(
    '没有带 ext: 前缀的 problem（%j）：变成 TeamExtensionFault',
    async details => {
      const original = new TeamCommitError('forbidden', 'x', details);
      expect(await failureOf(callHook('beforeOpenPull', () => Promise.reject(original)))).toBeInstanceOf(
        TeamExtensionFault
      );
    }
  );

  it('只读的应用存储上写入或加锁：变成 TeamExtensionFault；别的错误原样（之后交给 mapError）', async () => {
    const violation = new TeamReadOnlyViolation('INSERT INTO x VALUES (1)');
    expect(await failureOf(callHook('mergeBlockers', () => Promise.reject(violation)))).toMatchObject({
      hook: 'mergeBlockers',
      cause: violation
    });
    const raw = sqlError('ZA999');
    expect(await failureOf(callHook('afterCommand', () => Promise.reject(raw)))).toBe(raw);
    const fault = new TeamExtensionFault('pullSteward', 'x', { cause: null });
    expect(await failureOf(callHook('afterCommand', () => Promise.reject(fault)))).toBe(fault);
  });
});

describe('classifiedError：事务回滚之后的错误', () => {
  const conflict = teamExtensionError('conflict', 'ext:catalog_conflict', '目录冲突');
  const mapError = (error: unknown) => {
    const code = Reflect.get(error as object, 'code');
    if (code === 'ZA999') return conflict;
    if (code === '23505') return 'transient' as const;
    if (code === 'ZA998') return 'transient' as const;
    if (code === 'ZA997') return new TeamCommitError('unavailable', 'x', { problem: 'ext:x' });
    if (code === 'ZA996') throw new Error('mapError 自己坏了');
    return null;
  };

  it('TeamCommitError 与 TeamExtensionFault 原样', () => {
    const platform = new TeamCommitError('stale', 'x');
    const fault = new TeamExtensionFault('afterCommand', 'x', { cause: null });
    expect(classifiedError(platform, mapError)).toBe(platform);
    expect(classifiedError(fault, mapError)).toBe(fault);
  });

  it.each(['40001', '40P01', '57014', '55P03', '53300', '57P01', '08006'])(
    '平台可重试的 SQLSTATE %s：unavailable，mapError 改不了',
    code => {
      expect(classifiedError(sqlError(code), () => conflict)).toMatchObject({
        code: 'unavailable',
        details: { sqlstate: code }
      });
    }
  );

  it('23505：平台的表（没有 schema 或 rx_team）可重试；应用的表交给 mapError', () => {
    expect(classifiedError(sqlError('23505'), () => null)).toMatchObject({ code: 'unavailable' });
    expect(classifiedError(sqlError('23505', { schema: 'rx_team' }), () => null)).toMatchObject({
      code: 'unavailable'
    });
    const app = sqlError('23505', { schema: 'app' });
    expect(classifiedError(app, () => null)).toBe(app);
    expect(classifiedError(app, mapError)).toMatchObject({ code: 'unavailable', details: { sqlstate: '23505' } });
  });

  it('mapError 给的拒绝带上 cause；transient 只对 23 类成立；null 交回原错误；mapError 抛错或给保留码是编程错误', () => {
    const raw = sqlError('ZA999');
    expect(classifiedError(raw, mapError)).toBe(conflict);
    expect(conflict.cause).toBe(raw);
    expect(classifiedError(sqlError('ZA998'), mapError)).toMatchObject({ hook: 'mapError' });
    const unmapped = sqlError('ZA995');
    expect(classifiedError(unmapped, mapError)).toBe(unmapped);
    expect(classifiedError(unmapped, undefined)).toBe(unmapped);
    expect(classifiedError(sqlError('ZA997'), mapError)).toBeInstanceOf(TeamExtensionFault);
    expect(classifiedError(sqlError('ZA996'), mapError)).toBeInstanceOf(TeamExtensionFault);
  });
});

describe('交回值的校验', () => {
  it('掌舵人：1～128 位、没有 NUL 的字符串', () => {
    expect(stewardFrom('bob')).toBe('bob');
    for (const bad of ['', 'x'.repeat(129), 'a\u0000', 7, null]) faultOf(() => stewardFrom(bad), 'pullSteward');
  });

  it('回避名单：至多一万个合规的标识', () => {
    expect(excludedFrom(['a', 'b'])).toEqual(['a', 'b']);
    for (const bad of ['a', [''], [1], Array.from({ length: 10_001 }, (_, i) => `u${i}`)])
      faultOf(() => excludedFrom(bad), 'excludedReviewers');
  });

  it('阻塞：原因带 ext: 前缀且不重复，细节是 JSON 对象，总共至多 64 KiB', () => {
    const blockers = [{ reason: 'ext:required_threads', details: { count: 2 } }];
    expect(blockersFrom(blockers)).toEqual(blockers);
    const bad = [
      'x',
      [{ reason: 'required_threads', details: {} }],
      [{ reason: 'ext:a', details: [] }],
      [{ reason: 'ext:a', details: {}, extra: 1 }],
      [
        { reason: 'ext:a', details: {} },
        { reason: 'ext:a', details: {} }
      ],
      [{ reason: 'ext:a', details: { pad: 'x'.repeat(65_536) } }]
    ];
    for (const value of bad) faultOf(() => blockersFrom(value), 'mergeBlockers');
  });

  it('afterCommand 的结果：output 是 JSON 对象、至多 64 KiB；announce 至多 16 类 256 个标识；上传不收 announce', () => {
    expect(effectsFrom(undefined, false)).toEqual({});
    const announce = { kinds: ['notices'], ids: ['n1'] };
    expect(effectsFrom({ output: { prId: 'p' }, announce }, false)).toEqual({ output: { prId: 'p' }, announce });
    const bad: unknown[] = [
      'x',
      { output: { run: () => 1 } },
      { output: { name: 'a\u0000' } },
      { output: { pad: 'x'.repeat(teamExtensionOutputLimit) } },
      { output: ['a'] },
      { other: 1 },
      { announce: { kinds: ['k'] } },
      { announce: { kinds: Array.from({ length: 17 }, (_, i) => `k${i}`), ids: [] } },
      { announce: { kinds: [], ids: Array.from({ length: 257 }, (_, i) => `i${i}`) } },
      { announce: { kinds: [''], ids: [] } }
    ];
    for (const value of bad) faultOf(() => effectsFrom(value, false), 'afterCommand');
    faultOf(() => effectsFrom({ announce }, true), 'afterCommand');
  });

  it('通知合并：平台的在前，去重，保持顺序', () => {
    expect(
      mergeAnnounce({ kinds: ['pulls'], ids: ['p1'] }, { kinds: ['notices', 'pulls'], ids: ['n1', 'p1'] })
    ).toEqual({
      kinds: ['pulls', 'notices'],
      ids: ['p1', 'n1']
    });
    expect(mergeAnnounce({ kinds: ['refs', 'pulls'], ids: ['main', 'p1'] }, undefined)).toEqual({
      kinds: ['refs', 'pulls'],
      ids: ['main', 'p1']
    });
  });
});

describe('JSON 校验与钩子的平台读法', () => {
  it('只有普通对象：Date、类的实例、过深的嵌套与循环引用都不合规；没有原型的对象合规', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic['self'] = cyclic;
    let deep: Record<string, unknown> = {};
    for (let level = 0; level < 70; level++) deep = { next: deep };
    for (const output of [{ when: new Date(0) }, { error: new Error('x') }, cyclic, deep])
      faultOf(() => effectsFrom({ output }, false), 'afterCommand');
    const bare = Object.assign(Object.create(null) as Record<string, unknown>, { a: 1 });
    expect(effectsFrom({ output: bare }, false)).toEqual({ output: { a: 1 } });
    const announce = { kinds: ['notices'], ids: [] };
    expect(effectsFrom({ announce }, false)).toEqual({ announce });
  });

  it('每个读法都转给平台存储、不加锁，交回的是副本', async () => {
    const desk = await new PriceDesk().open();
    await desk.land(author, 't', [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/t');
    const head = desk.trunk();
    const key = { namespace: 'public', entity: 'Price', entityId: 'p1' };
    const read = await desk.database.transaction(async store => {
      const reads = hookReadsOf(store);
      const results = await Promise.all([
        reads.readTrunk(prices),
        reads.readWorkbench(prices),
        reads.readHead(prices, 'main'),
        reads.readCommits(prices, [head]),
        reads.readCommitRecords(prices, [head]),
        reads.readTaskChain(prices, 't-1', 10),
        reads.readMainlineAfter(prices, 0),
        reads.readRecords(prices, [key]),
        reads.findRecords(prices, { namespace: 'public', entity: 'Price' }, 'sku', ['A']),
        reads.openPullOf(prices, 'tasks/t'),
        reads.listPulls(prices, 10),
        reads.readCandidates(prices, []),
        reads.readReviews(prices, pull.pullId),
        reads.readPull(prices, pull.pullId)
      ]);
      const pulled = results[13] as { title: string };
      pulled.title = 'changed by a hook';
      return { results, stored: await store.readPull(prices, pull.pullId, false) };
    });
    expect(read.results.slice(0, 3)).toMatchObject(['main', { trunk: 'main' }, head]);
    expect(read.results[7]).toMatchObject([{ fields: { sku: 'A' } }]);
    expect(read.results[9]).toMatchObject({ pullId: pull.pullId });
    expect(read.stored?.title).toBe('tasks/t');
    expect(desk.database.lockLog.at(-1)).toEqual([]);
  });

  it('readCandidatePreview：来源引用此刻与主干合并得到的候选，与随后生成的候选相同；主干动过、有冲突也照算；交回的是副本', async () => {
    const desk = await new PriceDesk().open();
    await desk.task(author, 'a', [priceUnit('insert', 'pa', { id: 'pa', sku: 'A', amount: 1 })]);
    const pull = await desk.create(author, 'tasks/a');
    const preview = () =>
      desk.database.transaction(async store => {
        const reads = hookReadsOf(store);
        const result = await reads.readCandidatePreview(prices, 'tasks/a', []);
        (result.delta.inserts as unknown[]).length = 0;
        return reads.readCandidatePreview(prices, 'tasks/a', []);
      });
    const before = await preview();
    const candidate = await desk.candidate(author, pull.pullId);
    expect(before).toMatchObject({
      base: candidate.base,
      source: candidate.source,
      target: candidate.target,
      digest: candidate.digest,
      conflicts: [],
      findings: []
    });
    expect(before.delta.inserts.map(record => record.entityId)).toEqual(['pa']);
    await desk.land(author, 'b', [priceUnit('insert', 'pb', { id: 'pb', sku: 'B', amount: 2 })]);
    const after = await preview();
    expect(after.target).toBe(desk.trunk());
    expect(after.base).toBe(candidate.base);
    expect(after.delta.inserts.map(record => record.entityId)).toEqual(['pa']);
  });

  it('readCandidatePreview：没有工作台、来源引用或主干时按生成候选的同一种拒绝，不猜', async () => {
    const desk = await new PriceDesk().open();
    const problem = async (partition: typeof prices, ref: string) => {
      const failure = await failureOf(
        desk.database.transaction(store => hookReadsOf(store).readCandidatePreview(partition, ref, []))
      );
      expect(failure).toBeInstanceOf(TeamCommitError);
      return (failure as TeamCommitError).details['problem'];
    };
    expect(await problem({ teamId: 'nobody', appId: 'none' }, 'tasks/a')).toBe('no_workbench');
    expect(await problem(prices, 'tasks/missing')).toBe('no_source');
  });
});

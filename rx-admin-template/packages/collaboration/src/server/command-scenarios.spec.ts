import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { assetSchema } from '../schema.testing.js';
import {
  adminEntry,
  Labels,
  person,
  Session,
  type Bench,
  type CommandSender,
  type GoldenContext
} from './command-golden.testing.js';
import { withGoldenDeltas, type GoldenDelta, type Recording } from './command-scenarios.testing.js';

/**
 * 金样的重放与比对自己的核对（ADMIN-US-290 阶段 E2，构建计划 T22）：同一张场景表要经两条执行路径重放、与同一份金样比对，差异项写错、没发生
 * 或没写原因都要判失败，不能悄悄放过一处不同。场景本身经数据库重放，在 `lifted-commands.integration.spec.ts`。
 */

/** 一份很小的金样：一步写下东西，一步被拒。 */
const captured = (): Recording => ({
  'merge: merging': [
    {
      step: 'merge',
      actor: '<merger>',
      command: 'merge',
      status: 200,
      body: { head: '<commit:1>' },
      receipts: 1,
      rows: { admin_workspaces: { changed: [{ key: '<team>', set: { storage_bytes: '10' } }] } }
    },
    { step: 'merge again', actor: '<merger>', command: 'merge', status: 409, body: { error: 'stale' } }
  ]
});
const storage = ['rows', 'admin_workspaces', 'changed', 0, 'set', 'storage_bytes'];
/** 有意的差异：合并之后的存储用量多两个字节。 */
const delta: GoldenDelta = {
  scenario: 'merge',
  step: 'merge',
  path: storage,
  golden: '10',
  now: '12',
  why: 'the platform stores two more bytes'
};
/** 金样照差异项改过之后的样子，也就是有了这些差异的执行路径录下的。 */
const recordedWith = (change: (steps: Recording[string]) => void): Recording => {
  const recorded = captured();
  change(recorded['merge: merging']);
  return recorded;
};
const twoMoreBytes = () =>
  recordedWith(steps => {
    steps[0] = {
      ...steps[0],
      rows: { admin_workspaces: { changed: [{ key: '<team>', set: { storage_bytes: '12' } }] } }
    };
  });

describe('与金样比对时写明的差异', () => {
  it('换进金样之后逐项相同，金样自己不改', () => {
    const expected = captured();
    expect(twoMoreBytes()).toEqual(withGoldenDeltas(expected, twoMoreBytes(), [delta]));
    expect(expected).toEqual(captured());
  });

  it('差异可以是多出一项或少掉一项', () => {
    const recorded = recordedWith(steps => {
      const { receipts, ...merged } = steps[0];
      expect(receipts).toBe(1);
      steps[0] = merged;
      steps[1] = { ...steps[1], notifications: [{ kind: 'stale' }] };
    });
    const deltas: GoldenDelta[] = [
      { ...delta, path: ['receipts'], golden: 1, now: undefined },
      { ...delta, step: 'merge again', path: ['notifications'], golden: undefined, now: [{ kind: 'stale' }] }
    ];
    expect(recorded).toEqual(withGoldenDeltas(captured(), recorded, deltas));
  });

  it('没有写明的不同照样判失败', () => {
    const recorded = recordedWith(steps => {
      steps[1] = { ...steps[1], body: { error: 'refused' } };
    });
    expect(recorded).not.toEqual(withGoldenDeltas(captured(), recorded, []));
  });

  it('没有发生的差异判失败，说出是哪一项', () => {
    expect(() => withGoldenDeltas(captured(), captured(), [delta])).toThrow(/unused delta merge\/merge/);
  });

  it.each<[string, Partial<GoldenDelta>, RegExp]>([
    ['没有写原因', { why: ' ' }, /reason of merge\/merge/],
    ['金样在那个位置不是旧值', { golden: '11' }, /golden value of merge\/merge/],
    ['新旧值相同', { golden: '10', now: '10' }, /'10' to not deeply equal '10'/],
    ['没有这个场景', { scenario: 'mer' }, /delta scenario mer/],
    ['没有这一步', { step: 'merge twice' }, /delta step merge\/merge twice/],
    [
      '位置的上一级在金样里就没有',
      { path: ['rows', 'admin_prs', 'added'], golden: undefined },
      /parent of merge\/merge/
    ]
  ])('写错的差异判失败：%s', (_, wrong, message) => {
    expect(() => withGoldenDeltas(captured(), twoMoreBytes(), [{ ...delta, ...wrong }])).toThrow(message);
  });

  it('同一处不能写两次', () => {
    expect(() => withGoldenDeltas(captured(), twoMoreBytes(), [delta, { ...delta, now: '14' }])).toThrow(
      /golden value of merge\/merge/
    );
  });
});

/** 只答录一步要读的几样的连接池：工作台的根与全是 0 的读数，其余都没有行。 */
function quietPool(): pg.Pool {
  const mark = { audit_seq: '0', notice_seq: '0', revision: '0', audit_count: '0', receipts: '0', messages: [] };
  const query = async (sql: string) => {
    if (sql.startsWith('SELECT root')) return { rows: [{ root: 'root' }] };
    return { rows: sql.includes('AS audit_seq') ? [mark] : [] };
  };
  return { query, connect: async () => ({ query, release: () => undefined }) } as unknown as pg.Pool;
}

describe('命令的执行路径', () => {
  /** 每次发送留一条回执、把自己的名字写进响应的执行路径。 */
  function sender(name: string, sent: string[]): CommandSender {
    let receipts = 0;
    return {
      send: async ({ actor, command }) => {
        receipts += 1;
        sent.push(`${name} ${String(command['type'])} ${actor?.name ?? 'anonymous'}`);
        return { status: 200, body: { via: name } };
      },
      receipts: async () => receipts
    };
  }

  it('按命令的类型选；准备场景的与录下的都经它发，响应与回执条数取自它', async () => {
    const sent: string[] = [];
    const [team, admin] = [sender('team', sent), sender('admin', sent)];
    const context: GoldenContext = {
      db: { pool: quietPool() } as GoldenContext['db'],
      repository: {} as GoldenContext['repository'],
      handler: async () => Promise.reject(new Error('the senders replace the command entry')),
      tokens: new Map(),
      senderOf: type => (type === 'merge' ? team : admin)
    };
    const people = new Map([['admin', person('admin')]]);
    const bench: Bench = { slug: 's', teamId: 't', appId: 'assets', schema: assetSchema, people, labels: new Labels() };
    const session = new Session(context, bench);
    expect(await session.silent('admin', { type: 'merge' })).toEqual({ via: 'team' });
    await session.step('merge', 'admin', { type: 'merge' });
    await session.step('thread', null, { type: 'thread' });
    expect(session.steps).toEqual([
      { step: 'merge', actor: '<admin>', command: 'merge', status: 200, body: { via: 'team' }, receipts: 1 },
      { step: 'thread', actor: '<anonymous>', command: 'thread', status: 200, body: { via: 'admin' }, receipts: 1 }
    ]);
    expect(sent).toEqual(['team merge admin', 'team merge admin', 'admin thread anonymous']);
  });

  it('Admin 的命令入口：带调用者的令牌，没有登录的人不带', async () => {
    const seen: (string | null)[] = [];
    const context: GoldenContext = {
      db: { pool: quietPool() } as GoldenContext['db'],
      repository: {} as GoldenContext['repository'],
      handler: async request => {
        seen.push(`${request.method} ${new URL(request.url).pathname}`, request.headers.get('authorization'));
        return Response.json(await request.json(), { status: 201 });
      },
      tokens: new Map(),
      senderOf: () => adminEntry
    };
    const who = person('editor');
    const bench: Bench = {
      slug: 's',
      teamId: 't',
      appId: 'assets',
      schema: assetSchema,
      people: new Map(),
      labels: new Labels()
    };
    const command = { type: 'pr', operationId: 'op-1' };
    expect(await adminEntry.send({ context, bench, actor: who, command })).toEqual({ status: 201, body: command });
    await adminEntry.send({ context, bench, actor: null, command });
    const entry = 'POST /workspaces/t/assets/commands';
    expect(seen).toEqual([entry, `Bearer token-${who.id}`, entry, null]);
  });
});

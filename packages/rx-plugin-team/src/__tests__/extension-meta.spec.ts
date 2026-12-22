/**
 * US-334 AC#5：上传与建 PR 的请求体可带一个不透明的 `meta`（JSON 对象，规范化之后至多 16 KiB）。平台不解释它，原样交给钩子；
 * 不给即不出现；不是对象、含 NUL 或超限都以 `invalid`（`field: meta`）拒绝。其余 PR 与工作台命令同样收它、计入请求指纹，
 * 经事件的 `input` 交到 `afterCommand`（Admin ADMIN-US-290 E2 的平台后续 P-E2）。
 */
import { TeamCommitError, teamExtensionMetaLimit } from '../commit-protocol.js';
import { parseTeamCommitUpload } from '../server/commit-engine.js';
import type { TeamCommandEvent, TeamServerExtension } from '../server/extension.js';
import { parseTeamPullCreateCommand } from '../server/pull-parse.js';
import { MemoryTeamDatabase } from '../testing/memory-team-database.js';
import { commandTour } from './command-fixtures.js';
import { acme, rootCommit, uploadBody } from './commit-fixtures.js';
import { PriceDesk, prices } from './pull-fixtures.js';

const upload = (meta?: unknown) => ({
  ...uploadBody('tasks/x', null, [rootCommit()], 'op-meta'),
  ...(meta === undefined ? {} : { meta })
});
const create = (meta?: unknown) => ({
  operationId: 'op-create',
  sourceRef: 'tasks/x',
  title: 't',
  ...(meta === undefined ? {} : { meta })
});

/** 恰好落在上限上的对象：规范化文本 `{"pad":"…"}` 共 `bytes` 字节。 */
const padded = (bytes: number) => ({ pad: 'x'.repeat(bytes - '{"pad":""}'.length) });

function metaRejection(work: () => unknown): TeamCommitError {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(TeamCommitError);
    return error as TeamCommitError;
  }
  throw new Error('expected a rejection');
}

describe('meta：上传与建 PR 的不透明字段', () => {
  it('不给时不出现；给对象时原样交出', () => {
    expect(Object.hasOwn(parseTeamCommitUpload(acme, upload()), 'meta')).toBe(false);
    expect(Object.hasOwn(parseTeamPullCreateCommand(create()), 'meta')).toBe(false);
    const meta = { register: { name: '改价', base: 'root' }, tags: ['a', 1, true, null] };
    expect(parseTeamCommitUpload(acme, upload(meta)).meta).toEqual(meta);
    expect(parseTeamPullCreateCommand(create(meta)).meta).toEqual(meta);
    expect(parseTeamCommitUpload(acme, upload(padded(teamExtensionMetaLimit))).meta).toEqual(
      padded(teamExtensionMetaLimit)
    );
  });

  it.each([
    ['数组', ['a']],
    ['字符串', 'meta'],
    ['null', null],
    ['含 NUL 的值', { name: 'a\u0000b' }],
    ['含 NUL 的键', { ['a\u0000']: 1 }],
    ['超过 16 KiB', padded(teamExtensionMetaLimit + 1)]
  ])('%s：上传与建 PR 都以 invalid（field: meta）拒绝', (_name, meta) => {
    for (const work of [
      () => parseTeamCommitUpload(acme, upload(meta)),
      () => parseTeamPullCreateCommand(create(meta))
    ])
      expect(metaRejection(work)).toMatchObject({
        code: 'invalid',
        details: { problem: 'invalid_request', field: 'meta' }
      });
  });

  it('别的多余字段照旧拒绝', () => {
    expect(metaRejection(() => parseTeamCommitUpload(acme, { ...upload(), extra: 1 })).details).toEqual({
      problem: 'invalid_request',
      field: 'extra'
    });
  });
});

/** 逐条走一遍 PR 与工作台命令时，每条都带上的 `meta`。 */
const admin = { admin: { type: 'pr', fingerprint: 'f-1' }, tags: ['a', null] };
const reordered = { tags: ['a', null], admin: { fingerprint: 'f-1', type: 'pr' } };
const refusedMeta = { code: 'invalid', details: { problem: 'invalid_request', field: 'meta' } };

/** 装了扩展的价目表：扩展只把事件记下来。 */
function recordingDesk() {
  const events: TeamCommandEvent[] = [];
  const extension: TeamServerExtension = { afterCommand: async (_context, event) => void events.push(event) };
  return { desk: new PriceDesk(prices, undefined, extension), events };
}

describe('meta：每条 PR 与工作台命令', () => {
  it('同一个操作 ID 换了 meta（或去掉它）即 idempotency；只换键序是同一个请求，原样交回回执', async () => {
    const { desk, events } = recordingDesk();
    const names = new Set<string>();
    await commandTour(desk, async ({ name, body, send }) => {
      names.add(name);
      const first = await send({ ...body, meta: admin });
      const count = events.length;
      expect(await send({ ...body, meta: reordered })).toEqual(first);
      for (const other of [{ ...body, meta: { ...admin, tags: [] } }, body])
        await expect(send(other)).rejects.toMatchObject({ code: 'idempotency' });
      expect(events).toHaveLength(count);
    });
    expect([...names].sort()).toEqual([
      'approve_merge',
      'auto_merge',
      'candidate',
      'close',
      'create',
      'draft',
      'edit',
      'merge',
      'merge_branch',
      'policy',
      'reopen',
      'retarget',
      'review',
      'schema',
      'submit',
      'transition'
    ]);
  });

  it('事件的 input 是这条命令解析过的请求：带着 meta；不带时没有这一项', async () => {
    const { desk, events } = recordingDesk();
    await commandTour(desk, async ({ name, body, send }) => {
      await send({ ...body, meta: admin });
      expect(events.at(-1)).toMatchObject({ command: name, input: { ...body, meta: admin } });
    });
    const plain = recordingDesk();
    await commandTour(plain.desk, async ({ name, body, send }) => {
      await send(body);
      const event = plain.events.at(-1);
      expect(event).toMatchObject({ command: name, input: body });
      expect(Object.hasOwn(event?.input ?? {}, 'meta')).toBe(false);
    });
  });

  it('不合规的 meta 在解析时拒绝；不装扩展时带 meta 即 invalid，两者都不开事务', async () => {
    const database = new MemoryTeamDatabase();
    await commandTour(new PriceDesk(prices, database), async ({ body, send }) => {
      const { transactions } = database;
      for (const meta of [['a'], null, { name: 'a\u0000b' }, padded(teamExtensionMetaLimit + 1), admin])
        await expect(async () => send({ ...body, meta })).rejects.toMatchObject(refusedMeta);
      expect(database.transactions).toBe(transactions);
      await send(body);
    });
  });
});

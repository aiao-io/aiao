/**
 * US-334 AC#5：上传与建 PR 的请求体可带一个不透明的 `meta`（JSON 对象，规范化之后至多 16 KiB）。平台不解释它，原样交给钩子；
 * 不给即不出现；不是对象、含 NUL 或超限都以 `invalid`（`field: meta`）拒绝。
 */
import { TeamCommitError, teamExtensionMetaLimit } from '../commit-protocol.js';
import { parseTeamCommitUpload } from '../server/commit-engine.js';
import { parseTeamPullCreateCommand } from '../server/pull-parse.js';
import { acme, rootCommit, uploadBody } from './commit-fixtures.js';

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

/**
 * 平台的结果与回执里 Admin 的那一份（ADMIN-US-290 阶段 E2，构建计划 T13、§4.4）：只取扩展交回的 `extension.admin`，没有就报错，不拿平台自己
 * 的结果凑。
 */
import type { TeamJsonObject } from '@aiao/rx-plugin-team';
import { describe, expect, it } from 'vitest';
import { collaborationEnglish } from '../messages.js';
import { adminResultOf } from './result.js';

/** 平台的回执：自己的字段加上扩展的 `output`。 */
const receipt = (extension?: TeamJsonObject) => ({
  ref: 'tasks/t1',
  head: 'c2',
  ...(extension === undefined ? {} : { extension })
});
const missing = expect.objectContaining({ code: 'internal', message: '回执缺少 Admin 结果' });

describe('adminResultOf', () => {
  it('交回 Admin 的结果，原样', () => {
    const admin = { prId: 'pr-1', revision: 3, reopenedThreads: [] };
    expect(adminResultOf('pr_state', receipt({ admin, fingerprint: 'f' }))).toEqual(admin);
  });

  it('没有扩展的 output、没有 admin 或不是对象：internal「回执缺少 Admin 结果」，写明是哪条命令', () => {
    const broken = [receipt(), receipt({}), receipt({ admin: null }), receipt({ admin: 'x' }), receipt({ admin: [] })];
    for (const value of broken) expect(() => adminResultOf('upload', value)).toThrow(missing);
    expect(() => adminResultOf('upload', receipt())).toThrow(expect.objectContaining({ details: { type: 'upload' } }));
    expect(collaborationEnglish).toHaveProperty(['回执缺少 Admin 结果']);
  });
});

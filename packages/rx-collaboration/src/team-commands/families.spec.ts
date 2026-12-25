/**
 * 命令的两族（ADMIN-US-290 阶段 E2，构建计划 T11、X6、X16、X26）：29 种命令分成走平台的 13 种与留在 Admin 命令入口的 16 种，两族不重
 * 不漏；写审计的动作、回执在哪一边、平台命令与 `meta.admin.type` 的对照都是封闭的表。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { memberActions } from '../model.js';
import { commandTypes, systemAuditActions, unauditedCommands } from '../server/input.js';
import {
  adminCommandTypes,
  auditedActions,
  isTeamCommandType,
  platformMetaTypes,
  receiptHomeOf,
  teamCommandTypes
} from './families.js';

/** 两族合起来的 29 种命令。 */
const allTypes = [...teamCommandTypes, ...adminCommandTypes];

describe('两族命令（T11）', () => {
  it('13 种走平台、16 种留在 Admin 命令入口：后者恰好是命令入口认得的全部，两族不重', () => {
    expect(teamCommandTypes).toEqual([
      'upload',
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
      'policy',
      'schema'
    ]);
    expect(adminCommandTypes).toHaveLength(16);
    expect([...adminCommandTypes].sort()).toEqual([...commandTypes].sort());
    expect(new Set([...teamCommandTypes, ...adminCommandTypes]).size).toBe(29);
    expect(Object.isFrozen(teamCommandTypes)).toBe(true);
    expect(Object.isFrozen(adminCommandTypes)).toBe(true);
  });

  it('按类型认出走平台的命令', () => {
    for (const type of teamCommandTypes) expect(isTeamCommandType(type), type).toBe(true);
    for (const type of adminCommandTypes) expect(isTeamCommandType(type), type).toBe(false);
    expect(isTeamCommandType('toString')).toBe(false);
  });
});

describe('写审计的动作（X26）', () => {
  it('恰好是现行完备性测试的全集：全部命令减去不写审计的两种，加上成员与邀请动作和不经命令产生的动作', () => {
    expect([...auditedActions].sort()).toEqual(
      [...allTypes.filter(type => !unauditedCommands.includes(type)), ...memberActions, ...systemAuditActions].sort()
    );
    expect(new Set(auditedActions).size).toBe(auditedActions.length);
    expect(Object.isFrozen(auditedActions)).toBe(true);
  });
});

describe('回执在哪一边（X16）', () => {
  it('推送读平台的上传回执，十一种读平台的 PR 回执，十四种留在 Admin 的回执表，订阅、标记已读与登记数据模式没有', () => {
    const homes = Object.fromEntries(allTypes.map(type => [type, receiptHomeOf(type)]));
    const typesAt = (home: string | null) => allTypes.filter(type => homes[type] === home).sort();
    expect(typesAt('commits')).toEqual(['upload']);
    expect(typesAt('pulls')).toEqual(teamCommandTypes.filter(type => type !== 'upload' && type !== 'schema').sort());
    expect(typesAt('pulls')).toHaveLength(11);
    expect(typesAt('admin')).toHaveLength(14);
    expect(typesAt(null)).toEqual(['read_notice', 'schema', 'subscribe']);
  });
});

describe('平台命令认的 meta.admin.type（X6）', () => {
  it('每种平台命令各认哪几种；Admin 从不经 HTTP 发的五种与部署登记一种也不认', () => {
    expect(platformMetaTypes).toEqual({
      create: ['pr'],
      submit: ['submit'],
      merge_branch: ['merge_branch'],
      transition: ['submit', 'pr_state'],
      candidate: ['candidate'],
      review: ['review', 'dismiss'],
      merge: ['merge'],
      approve_merge: ['approve_merge'],
      auto_merge: ['auto_merge'],
      policy: ['policy'],
      schema: [],
      edit: [],
      draft: [],
      close: [],
      reopen: [],
      retarget: []
    });
  });

  it('除推送（走 commits）与数据模式（只由部署登记）之外，每种走平台的命令都有平台命令认它', () => {
    const accepted = new Set<string>(Object.values(platformMetaTypes).flat());
    expect(teamCommandTypes.filter(type => !accepted.has(type))).toEqual(['upload', 'schema']);
  });
});

describe('这个目录浏览器也用（X19）', () => {
  it('源码不导入 server/、node: 与平台的 /server 入口', () => {
    const root = fileURLToPath(new URL('.', import.meta.url));
    const files = readdirSync(root).filter(name => name.endsWith('.ts') && !name.endsWith('.spec.ts'));
    expect(files).toContain('families.ts');
    const serverOnly = (specifier: string) =>
      specifier === 'pg' || specifier.includes('server') || specifier.includes('node:');
    const refused = files.flatMap(name =>
      [...readFileSync(`${root}${name}`, 'utf8').matchAll(/from '([^']+)'/g)]
        .map(([, specifier]) => specifier)
        .filter(serverOnly)
        .map(specifier => `${name}: ${specifier}`)
    );
    expect(refused).toEqual([]);
  });
});

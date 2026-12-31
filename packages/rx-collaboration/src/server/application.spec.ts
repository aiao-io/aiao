import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  applicationOverrides,
  applicationReadCheck,
  mergeApplicationBaseline,
  readApplication,
  type ApplicationBaseline
} from './application.js';
import type { InstallBaseline } from './install-check.js';
import { migrationsDirectory, readMigrations } from './migrate.js';
import {
  copySampleApplication,
  sampleApplication,
  sampleEntity,
  sampleMigrations,
  sampleTable
} from './sample-application.testing.js';

/** US-344：应用目录的形状、迁移的写法与两份基线怎么合并，都在动库之前判定。 */
const copies: { remove: () => Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(copies.splice(0).map(copy => copy.remove()));
});
const copy = async () => {
  const application = await copySampleApplication();
  copies.push(application);
  return application;
};
const [buckets, canEdit] = applicationOverrides;
const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

const part = (sections: Partial<ApplicationBaseline> = {}): ApplicationBaseline => ({
  $comment: '',
  functions: {},
  relations: {},
  triggers: {},
  policies: {},
  overrides: {},
  registrations: {},
  ...sections
});
const own: InstallBaseline = {
  $comment: '协作包',
  functions: { 'admin_task_page()': { executableBy: ['authenticated'], securityDefiner: true } },
  relations: { admin_audit: { kind: 'r', rls: true, privileges: {} } },
  triggers: { 'rx_change.keep': { function: 'keep()', type: 7, enabled: true } },
  policies: { 'public.admin_audit:read': { command: 'SELECT', roles: ['authenticated'], using: 'x', check: null } },
  overrides: { 'rx_caller_grants()': 'grants', [buckets]: 'platform buckets', [canEdit]: 'platform can edit' },
  registrations: {},
  roles: { admin_collaboration: { inherit: false, bypassRls: false, superuser: false, memberOf: [] } },
  memberGuards: { guard: { definition: 'd', functionDigest: 'f' } }
};

describe('读应用目录', () => {
  it('示例应用：迁移按文件名的次序，基线声明了表、触发器、登记与换掉的平台函数', async () => {
    const application = await readApplication(sampleApplication);
    expect(application.directory).toBe(sampleApplication);
    expect(application.migrations.map(migration => migration.name)).toEqual(sampleMigrations);
    expect(Object.keys(application.baseline.relations)).toEqual([sampleTable]);
    expect(Object.keys(application.baseline.registrations)).toEqual([`public.${sampleEntity}`]);
    expect(Object.keys(application.baseline.overrides)).toEqual([buckets]);
    expect(application.baseline.triggers['rx_team.records.check_sample_note']).toMatchObject({ enabled: true });
  });

  it('缺目录、缺迁移、缺基线、基线不是 JSON：各自报错并写明是哪个路径', async () => {
    const { directory, write } = await copy();
    await expect(readApplication(path.join(directory, 'none'))).rejects.toThrow(path.join(directory, 'none'));
    await write('install-baseline.json', '{');
    await expect(readApplication(directory)).rejects.toThrow('install-baseline.json');
    await rm(path.join(directory, 'install-baseline.json'));
    await expect(readApplication(directory)).rejects.toThrow('install-baseline.json');
    for (const name of sampleMigrations) await rm(path.join(directory, 'migrations', name));
    await expect(readApplication(directory)).rejects.toThrow('has no .sql file');
  });

  it('基线少一节、多一节都报出；角色与成员守卫归协作包，出现就算冲突，写明是哪一条', async () => {
    const { directory, write } = await copy();
    const committed = JSON.parse(await readFile(path.join(directory, 'install-baseline.json'), 'utf8')) as object;
    const refusal = async (baseline: unknown) => {
      await write('install-baseline.json', JSON.stringify(baseline));
      return readApplication(directory).then(
        () => 'accepted',
        (error: Error) => error.message
      );
    };
    expect(await refusal([])).toContain('must be a JSON object');
    expect(await refusal({ ...committed, triggers: undefined })).toContain('missing section triggers');
    expect(await refusal({ ...committed, extensions: {} })).toContain('unknown section extensions');
    expect(await refusal({ ...committed, roles: { postgres: {} } })).toContain('roles postgres');
    expect(await refusal({ ...committed, memberGuards: { 'admin_private.mask_email(text)': {} } })).toContain(
      'memberGuards admin_private.mask_email(text)'
    );
    expect(await refusal(committed)).toBe('accepted');
  });
});

describe('应用迁移的写法：恰好一个事务，提交之前是读取权限的核对', () => {
  it('这段核对与 202612200290 末尾的那一段相同，只有提示的文字不同', async () => {
    const withoutHint = (sql: string) => collapse(sql).replaceAll(/HINT = '[^']*'/g, 'HINT');
    const all = await readMigrations(await migrationsDirectory());
    const storage = all.find(migration => migration.name === '202612200290_team_storage.sql');
    expect(withoutHint(storage?.sql ?? '')).toContain(withoutHint(applicationReadCheck));
  });

  it('README 里给应用抄的就是这一段', async () => {
    const readme = await readFile(new URL('../../README.md', import.meta.url), 'utf8');
    expect(readme).toContain(`\`\`\`sql\n${applicationReadCheck};\n\`\`\``);
  });

  const body = 'CREATE TABLE public.more (id int);';
  it.each([
    ['没有核对', `BEGIN;\n${body}\nCOMMIT;`, 'does not end with the read check'],
    ['核对之后还有语句', `BEGIN;\n${applicationReadCheck};\n${body}\nCOMMIT;`, 'does not end with the read check'],
    [
      '核对被改过',
      `BEGIN;\n${applicationReadCheck.replace('IS NOT NULL', 'IS NULL')};\nCOMMIT;`,
      'does not end with the read check'
    ],
    ['没有事务', `${body}\n${applicationReadCheck};`, 'does not start with BEGIN; and end with COMMIT;'],
    ['中途提交', `BEGIN;\n${body}\nCOMMIT;\nBEGIN;\n${applicationReadCheck};\nCOMMIT;`, 'line 3: COMMIT'],
    ['引号没有收尾', `BEGIN;\nSELECT 'open;\nCOMMIT;`, 'unterminated string']
  ])('%s：读目录时就拒绝，写明是哪个文件', async (_case, sql, problem) => {
    const { directory, write } = await copy();
    await write('migrations/202701010003_more.sql', sql);
    const refused = await readApplication(directory).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Error);
    expect((refused as Error).message).toContain('202701010003_more.sql');
    expect((refused as Error).message).toContain(problem);
    // 写明要加的那一段
    if (problem.includes('read check')) expect((refused as Error).message).toContain(applicationReadCheck);
  });

  it('核对只比内容，缩进与换行不同也认', async () => {
    const { directory, write } = await copy();
    await write('migrations/202701010003_more.sql', `begin;\n${body}\n${collapse(applicationReadCheck)};\ncommit;\n`);
    expect((await readApplication(directory)).migrations).toHaveLength(3);
  });
});

describe('两份基线合起来', () => {
  it('应用只新增条目；换掉的两个平台函数以应用的摘要为准，其余照协作包的', () => {
    const relation = { kind: 'r', rls: true, privileges: {} };
    const merged = mergeApplicationBaseline(
      own,
      part({ relations: { notes: relation }, overrides: { [buckets]: 'application buckets' } })
    );
    expect(merged).toEqual({
      ...own,
      relations: { ...own.relations, notes: relation },
      overrides: { ...own.overrides, [buckets]: 'application buckets' }
    });
  });

  it('改写协作包的条目、换掉授权函数：报错并逐条列出', () => {
    const clash = part({
      functions: { 'admin_task_page()': { executableBy: ['anon'], securityDefiner: true } },
      relations: { admin_audit: { kind: 'r', rls: false, privileges: {} } },
      triggers: { 'rx_change.keep': { function: 'drop()', type: 7, enabled: true } },
      overrides: { 'rx_caller_grants()': 'mine', 'admin_private.caller_verified()': 'mine' }
    });
    let message = '';
    try {
      mergeApplicationBaseline(own, clash);
    } catch (error) {
      message = (error as Error).message;
    }
    for (const entry of [
      'functions admin_task_page()',
      'relations admin_audit',
      'triggers rx_change.keep',
      'overrides rx_caller_grants()',
      'overrides admin_private.caller_verified()'
    ])
      expect(message).toContain(entry);
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * ADMIN-US-280 AC#7、AC#10 的静态一半：迁移按文件逐个提交、每次发布全量重跑，所以读取判定的加固版本必须是每一处的唯一定义。
 * 逐个迁移文件找定义或改写读取判定的语句（can_read / can_manage、admin_workspaces 视图；审核收件箱 admin_review_inbox() 随
 * ADMIN-US-290 阶段 E2 改读平台命令入口的收件箱删掉，私有频道的 can_read_topic 随阶段 E1 改用平台的团队频道删掉，下面另核对没有文件再建它们），
 * 每一处都要核对邮箱验证；任何一个文件里留着只看成员行的旧写法，全量重跑到它时就会把判定换回宽松的版本。
 * 运行期的同一项核对是迁移 202612130280 的 admin_private.unverified_read_paths()。
 */
const directory = new URL('../../../supabase/migrations/', import.meta.url);
const migrations = readdirSync(directory)
  .filter(name => name.endsWith('.sql'))
  .sort()
  .map(name => ({ name, sql: readFileSync(new URL(name, directory), 'utf8') }));

/** 一条 CREATE 语句从开头到下一个 `$$;` 或 `;`（视图）为止。 */
function statements(sql: string, head: RegExp): string[] {
  const found: string[] = [];
  for (const match of sql.matchAll(head)) {
    const start = match.index ?? 0;
    const body = sql.slice(start);
    const end =
      /\$\$/.test(body.slice(0, 400)) ? body.indexOf('$$;', body.indexOf('$$') + 2) + 3 : body.indexOf(';') + 1;
    found.push(body.slice(0, end));
  }
  return found;
}

const readChecks: readonly [string, RegExp][] = [
  ['can_read()', /CREATE OR REPLACE FUNCTION admin_private\.can_read\(/g],
  ['can_manage()', /CREATE OR REPLACE FUNCTION admin_private\.can_manage\(/g],
  ['admin_workspaces', /CREATE OR REPLACE VIEW public\.admin_workspaces\b/g]
];

describe('读取判定在每个迁移文件里都是加固后的版本（ADMIN-US-280）', () => {
  it('每一处定义都核对邮箱验证，没有只看成员行的旧写法', () => {
    const loose: string[] = [];
    let definitions = 0;
    for (const { name, sql } of migrations)
      for (const [check, head] of readChecks)
        for (const statement of statements(sql, head)) {
          definitions++;
          if (!statement.includes('admin_private.caller_verified()')) loose.push(`${name}：${check}`);
        }
    expect(loose).toEqual([]);
    // can_read、can_manage 各一处；admin_workspaces 自 ADMIN-US-290 阶段 C 起只在 202612200290_team_storage.sql 里定义一处
    expect(definitions).toBe(3);
  });

  it('私有频道 collab:<团队>:<应用> 的判定与策略随阶段 E1 删掉：没有文件再建 can_read_topic() 或读 collab: 频道', () => {
    expect(
      migrations
        .filter(({ sql }) => /CREATE OR REPLACE FUNCTION admin_private\.can_read_topic\(|'collab:'/.test(sql))
        .map(({ name }) => name)
    ).toEqual([]);
  });

  it('审核收件箱 admin_review_inbox() 随阶段 E2 删掉：没有文件再建它', () => {
    expect(
      migrations
        .filter(({ sql }) => /CREATE OR REPLACE FUNCTION public\.admin_review_inbox\(/.test(sql))
        .map(({ name }) => name)
    ).toEqual([]);
  });

  it('邮箱验证的判定定义在首个迁移里、早于第一处引用', () => {
    const first = migrations.findIndex(({ sql }) => sql.includes('admin_private.caller_verified()'));
    expect(migrations[first]?.name).toBe('202611160001_collaboration.sql');
    const sql = migrations[first].sql;
    expect(sql.indexOf('FUNCTION admin_private.caller_verified()')).toBeLessThan(
      sql.indexOf('FUNCTION admin_private.can_read(')
    );
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * ADMIN-US-280 AC#7、AC#10 的静态一半：迁移按文件逐个提交、每次发布全量重跑，所以读取判定的加固版本必须是每一处的唯一定义。
 * 逐个迁移文件找定义或改写读取判定的语句（can_read / can_manage、admin_workspaces 视图、审核收件箱；私有频道的 can_read_topic
 * 随 ADMIN-US-290 阶段 E1 改用平台的团队频道删掉，下面另核对没有文件再建它），
 * 每一处都要核对邮箱验证；任何一个文件里留着只看成员行的旧写法，全量重跑到它时就会把判定换回宽松的版本。
 * 运行期的同一项核对是迁移 202612130280 的 admin_private.unverified_read_paths()。
 */
const directory = new URL('../../../rx-admin-template/supabase/migrations/', import.meta.url);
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
  ['admin_workspaces', /CREATE OR REPLACE VIEW public\.admin_workspaces\b/g],
  ['admin_review_inbox()', /CREATE OR REPLACE FUNCTION public\.admin_review_inbox\(/g]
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
    // can_read、can_manage 各一处；admin_workspaces 与审核收件箱自 ADMIN-US-290 阶段 C 起各只在
    // 202612200290_team_storage.sql 里定义一处（改读 rx_team，每个读 rx_team 的视图与函数只定义一次）
    expect(definitions).toBe(4);
  });

  it('视图与行级策略只用整表写法，每条语句判一次；视图用 AND、策略用 CASE 连接两半：直接写 can_read() / can_manage() 会逐行去问宿主（AC#11、AC#14）', () => {
    const workspace = String.raw`\('team:' \|\| ((?:\w+\.)?)team_id \|\| ':app:' \|\| \1app_id\) = ANY \(\(SELECT admin_private\.caller_can_(?:read|manage)\(\)\)::text\[\]\)`;
    const verified = String.raw`\(SELECT admin_private\.caller_verified\(\)\)`;
    // 视图：核对调用者与行无关，排在执行计划的最前面；策略：条件总在逐行的过滤里，CASE 保证先看这一行的工作台（AC#14）
    const forms = {
      VIEW: new RegExp(`(?<!CASE WHEN )${workspace}\\s+AND ${verified}`),
      POLICY: new RegExp(`CASE WHEN ${workspace}\\s+THEN ${verified} ELSE false END`)
    };
    const perRow: string[] = [];
    const incomplete: string[] = [];
    const once = { VIEW: 0, POLICY: 0 };
    for (const { name, sql } of migrations)
      for (const { 0: head, 1: kind, index } of sql.matchAll(
        /^ *CREATE (?:OR REPLACE )?(VIEW|POLICY)(?: \w+ ON)? (?:public|admin_private)\.\w+/gm
      )) {
        const statement = sql.slice(index, sql.indexOf(';', index));
        if (/admin_private\.can_(?:read|manage)\(/.test(statement)) perRow.push(`${name}：${head.trim()}`);
        if (!statement.includes('admin_private.caller_can_')) continue;
        if (forms[kind as 'VIEW' | 'POLICY'].test(statement)) once[kind as 'VIEW' | 'POLICY']++;
        else incomplete.push(`${name}：${head.trim()}`);
      }
    expect(perRow).toEqual([]);
    expect(incomplete).toEqual([]);
    // 十四个投影，通知的投影在两个文件里各写一处
    expect(once).toEqual({ VIEW: 15, POLICY: 3 });
  });

  it('宿主的准入函数只经 ask_host() 调用，它只由 admitted_by_host() 调用：抛错与答 NULL 在那一处变成不放行（AC#12）', () => {
    const calls = (name: string) =>
      migrations.flatMap(migration =>
        migration.sql
          .split('\n')
          .filter(line => new RegExp(`(?<!FUNCTION )admin_private\\.${name}\\(\\)`).test(line.replace(/--.*$/, '')))
          .filter(line => !line.includes('to_regprocedure('))
          .map(line => `${migration.name}：${line.trim()}`)
      );
    expect(calls('host_admits_caller')).toEqual([
      '202611160001_collaboration.sql：SELECT admin_private.host_admits_caller()'
    ]);
    expect(calls('ask_host')).toEqual(['202611160001_collaboration.sql：v_admitted := admin_private.ask_host();']);
  });

  it('认「绕回来」的那个数，ask_host() 设的与 admitted_by_host() 比的相同', () => {
    const { sql } = migrations.find(({ name }) => name === '202611160001_collaboration.sql')!;
    const marks = [...sql.matchAll(/vacuum_multixact_freeze_table_age(?:'\))? = '?(\d+)/g)].map(([, mark]) => mark);
    expect(marks).toEqual(['280012', '280012']);
  });

  it('caller_verified() 与 rx_caller_grants() 的正文里都写着宿主的准入函数：宿主靠这段文字认出是协作包的版本，认不出就拒绝安装或启动', () => {
    for (const signature of ['admin_private.caller_verified()', 'public.rx_caller_grants()']) {
      const bodies = migrations.flatMap(({ sql }) =>
        sql
          .split(`CREATE OR REPLACE FUNCTION ${signature}`)
          .slice(1)
          .map(rest => rest.split('$$')[1])
      );
      expect(bodies.length, signature).toBeGreaterThan(0);
      for (const body of bodies) expect(body, signature).toContain('admin_private.host_admits_caller()');
    }
  });

  it('私有频道 collab:<团队>:<应用> 的判定与策略随阶段 E1 删掉：没有文件再建 can_read_topic() 或读 collab: 频道', () => {
    expect(
      migrations
        .filter(({ sql }) => /CREATE OR REPLACE FUNCTION admin_private\.can_read_topic\(|'collab:'/.test(sql))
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

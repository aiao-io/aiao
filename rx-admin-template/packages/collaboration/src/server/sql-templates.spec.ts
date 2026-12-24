import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { roleIds, rolePresets } from '../roles.js';
import { teamSqlDirectory } from './install.js';
import { migrationsDirectory, readMigrations } from './migrate.js';
import { generatedMigrations, platformPreviewSql } from './sql-templates.js';

/**
 * US-915 AC#6 的静态一半：授权快照、审计归档、邀请预览与配额四份迁移是 `@aiao/supabase-sql` 模板按 Admin 参数生成的（ADMIN-US-290 阶段 M 另有由角色预设生成的 `role_of()`），
 * 磁盘上的文件与按参数渲染的结果逐字相同（有人手改了生成物、或改了参数没重新生成，这里就不通过）。
 * 语义一半（与原手写迁移装出来的目录逐项相同）见 `scripts/sql-templates-parity.mjs`。
 */
describe('模板生成的迁移（US-915）', () => {
  it('生成的迁移与按 Admin 参数渲染的结果逐字相同', async () => {
    const directory = await migrationsDirectory();
    for (const migration of generatedMigrations)
      expect(await readFile(path.join(directory, migration.file), 'utf8'), migration.file).toBe(migration.render());
  });

  it('生成的迁移都在迁移目录里，Admin 独有的部分拆成紧随其后的手写迁移', async () => {
    const names = (await readMigrations()).map(migration => migration.name);
    const files = generatedMigrations.map(migration => migration.file);
    expect(files.every(file => names.includes(file))).toBe(true);
    expect(names.indexOf('202612020245_notification_kinds.sql')).toBe(
      names.indexOf('202612020245_invitation_preview_decline.sql') + 1
    );
    // ADMIN-US-290 阶段 C：授权快照只由手写的 202611290001_team_grants.sql 定义（团队与团队 × 应用两种作用域键），生成的那一份删掉，
    // 重跑时不再有团队作用域的空窗；配额的存量回填与工作区投影追加的列随之删掉（从空库重建，工作区投影在 202612200290_team_storage.sql）
    expect(names).not.toContain('202611290001_rx_caller_grants.sql');
    expect(names).not.toContain('202612070248_quota_usage_backfill.sql');
    expect(names).toContain('202611290001_team_grants.sql');
  });

  it('生成物里没有残留的占位符，开头写明来源与重新生成的命令', () => {
    for (const migration of generatedMigrations) {
      const sql = migration.render();
      expect(sql, migration.file).not.toContain('{{');
      expect(sql.split('\n')[0], migration.file).toMatch(/^-- Generated (by @aiao\/supabase-sql|from rolePresets)/);
    }
  });
});

/** 一段 SQL 里一个函数的定义，连同它的收权与授权。 */
function functionText(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  const grant = sql.indexOf(`GRANT EXECUTE ON FUNCTION ${name}(`, start);
  if (start < 0 || grant < 0) throw new Error(`${name} is not defined and granted`);
  return sql.slice(start, sql.indexOf(';', grant) + 1);
}

describe('阶段 M 的生成参数（ADMIN-US-290）', () => {
  const sql = (file: string) => {
    const migration = generatedMigrations.find(item => item.file === file);
    if (!migration) throw new Error(`${file} is not generated`);
    return migration.render();
  };

  it('四份生成物（ADMIN-US-290 阶段 C）：审计归档、邀请预览、配额，加上由角色预设生成的 role_of()；授权快照只有手写的一份', () => {
    expect(generatedMigrations.map(migration => migration.file)).toEqual([
      '202611180003_audit_archive.sql',
      '202612020245_invitation_preview_decline.sql',
      '202612070248_quota.sql',
      '202612190290_member_roles.sql'
    ]);
  });

  it('邀请预览改读平台的团队、成员与邀请表，按团队标识、邀请标识与令牌摘要三个参数；不再改邀请表的状态约束（平台 03 建）', () => {
    const preview = sql('202612020245_invitation_preview_decline.sql');
    expect(preview).toContain(
      'public.admin_invitation_preview(\n  p_team_id text, p_invitation_id text, p_token_hash text)'
    );
    expect(preview).toContain('FROM rx_team.invitations i');
    expect(preview).toContain('FROM rx_team.members m');
    expect(preview).toContain('FROM rx_team.teams w');
    expect(preview).not.toContain('admin_private.invitations');
    expect(preview).not.toContain('invitations_state_check');
    expect(preview).toContain(
      'GRANT EXECUTE ON FUNCTION public.admin_invitation_preview(text, text, text) TO authenticated'
    );
  });

  it('两个邀请预览都先问同一个准入函数（ADMIN-US-291），在一个事务里换掉：平台那一个由团队 SQL 03 每次安装先建回默认的版本', () => {
    const file = sql('202612020245_invitation_preview_decline.sql');
    const gate = 'IF auth.uid() IS NULL OR admin_private.invitation_preview_admitted(p_team_id) IS NOT TRUE THEN';
    expect(file.split(gate)).toHaveLength(3);
    for (const name of ['admin_invitation_preview', 'rx_team_invitation_preview'])
      expect(functionText(file, `public.${name}`), name).toContain(gate);
    expect(file.match(/^(?:BEGIN|COMMIT);$/gm)).toEqual(['BEGIN;', 'COMMIT;']);
  });

  it('平台的预览去掉准入之后，与团队 SQL 03 里的那一个逐字相同：平台改了它而这里没跟着改，重装会把旧的换回去', async () => {
    const platform = await readFile(path.join(await teamSqlDirectory(), 'sql/03-invitations.sql'), 'utf8');
    const name = 'public.rx_team_invitation_preview';
    expect(functionText(platformPreviewSql(), name)).toBe(functionText(platform, name));
    // 准入只多出这一处
    const gated = functionText(sql('202612020245_invitation_preview_decline.sql'), name);
    expect(gated.replace(' OR admin_private.invitation_preview_admitted(p_team_id) IS NOT TRUE', '')).toBe(
      functionText(platform, name)
    );
  });

  it('配额的成员份额改在 admin_private.member_usage（成员表变成兼容视图，不能存计数）', () => {
    const quota = sql('202612070248_quota.sql');
    expect(quota).toContain(
      'ALTER TABLE admin_private.member_usage ADD COLUMN IF NOT EXISTS branch_versions bigint NOT NULL DEFAULT 0;'
    );
    expect(quota).toContain(
      'ALTER TABLE admin_private.member_usage ADD COLUMN IF NOT EXISTS branch_bytes bigint NOT NULL DEFAULT 0;'
    );
    expect(quota).not.toContain('admin_private.memberships');
  });

  it('role_of() 按集合相等逐个对照五个角色预设，都不等时是 custom；只给迁移所有者', () => {
    const roles = sql('202612190290_member_roles.sql');
    for (const id of roleIds)
      expect(roles).toContain(
        `WHEN p_permissions @> ARRAY[${rolePresets[id].map(item => `'${item}'`).join(', ')}]::text[] AND p_permissions <@ ARRAY[${rolePresets[id].map(item => `'${item}'`).join(', ')}]::text[] THEN '${id}'`
      );
    expect(roles).toContain("ELSE 'custom'");
    expect(roles).toContain('REVOKE ALL ON FUNCTION admin_private.role_of(text[]) FROM PUBLIC, anon, authenticated;');
  });
});

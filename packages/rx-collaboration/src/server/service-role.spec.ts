import { describe, expect, it } from 'vitest';
import { isServiceRoleUser, servicePasswordStatement } from './service-role.js';

describe('协作专用数据库角色的口令（只以 SCRAM 校验值发给数据库）', () => {
  // SCRAM-SHA-256 校验值本身的用例在 @aiao/supabase-dev（packages/supabase-dev/src/sql.spec.ts）
  it('设置口令的语句只含校验值、带随机盐，明文不出现在 SQL 里；空口令拒绝', async () => {
    const statement = await servicePasswordStatement("p@ss'word; DROP ROLE x");
    expect(statement).toMatch(/^ALTER ROLE "admin_collaboration" WITH LOGIN PASSWORD 'SCRAM-SHA-256\$4096:[^']+'$/);
    expect(statement).not.toContain('p@ss');
    expect(await servicePasswordStatement('same')).not.toBe(await servicePasswordStatement('same'));
    await expect(servicePasswordStatement('')).rejects.toThrow();
  });
  it('直连时用户名就是角色名，经 Supavisor 时为 <角色>.<项目 ref>', () => {
    expect(isServiceRoleUser('admin_collaboration')).toBe(true);
    expect(isServiceRoleUser('admin_collaboration.abcdefghij')).toBe(true);
    for (const user of ['postgres', 'admin_collaboration.', 'admin_collaborationx', 'xadmin_collaboration', ''])
      expect(isServiceRoleUser(user), user).toBe(false);
  });
});

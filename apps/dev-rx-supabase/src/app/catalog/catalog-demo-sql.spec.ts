import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 演示 SQL 的成员表、授权快照与成员命令（US-239）：由 `@aiao/supabase-sql` 的授权快照模板与成员命令模板按 `tenant:` 生成，
 * 写在 `catalog-demo.sql` 的生成区里；手写部分不再另写一份 `rx_caller_grants()` / `rx_caller_scopes()` 与成员表。
 */
const appRoot = path.join(import.meta.dirname, '..', '..', '..');
const demoSql = readFileSync(path.join(appRoot, 'supabase', 'catalog-demo.sql'), 'utf8');
const begin = '-- >>> 生成区开始';
const end = '-- <<< 生成区结束';

/** 生成区与其余（手写）部分 */
function split(sql: string): { generated: string; handWritten: string } {
  const from = sql.indexOf(begin);
  const to = sql.indexOf(end);
  expect(from, '没有生成区').toBeGreaterThanOrEqual(0);
  expect(to, '生成区没有结束标记').toBeGreaterThan(from);
  return { generated: sql.slice(from, to), handWritten: sql.slice(0, from) + sql.slice(to) };
}

describe('catalog-demo.sql 的成员与授权（US-239）', () => {
  it('生成区与按演示参数渲染的结果一致（不手改生成物）', () => {
    expect(() =>
      execFileSync('node', ['scripts/generate-sql.mjs', '--check'], { cwd: appRoot, stdio: 'pipe' })
    ).not.toThrow();
  });

  it('成员表、rx_caller_grants() / rx_caller_scopes() 与成员命令只在生成区里，作用域键是 tenant:<租户>', () => {
    const { generated, handWritten } = split(demoSql);
    expect(generated).toContain('CREATE TABLE IF NOT EXISTS public.demo_tenant_members (');
    expect(generated).toContain("SELECT 'tenant:' || m.tenant_id AS scope, m.permissions");
    expect(generated).toContain('CREATE OR REPLACE FUNCTION public.rx_caller_grants()');
    expect(generated).toContain('CREATE OR REPLACE FUNCTION public.rx_caller_scopes(p_permission text)');
    expect(generated).toContain('CREATE OR REPLACE FUNCTION demo_private.tenant_set_permissions(');
    expect(generated).toContain('PERFORM 1 FROM public.demo_tenants w WHERE w.id = p_tenant_id FOR NO KEY UPDATE;');
    expect(handWritten).not.toMatch(/FUNCTION\s+public\.rx_caller_(grants|scopes)\s*\(/);
    expect(handWritten).not.toMatch(/CREATE TABLE IF NOT EXISTS public\.demo_tenant_members\b/);
    // 演示专用入口是薄包装：改权限与退出交给生成的成员命令，最后一个管理员的规则不在手写部分另写一份
    expect(handWritten).toContain('demo_private.tenant_set_permissions(');
    expect(handWritten).toContain('demo_private.tenant_leave(');
    expect(handWritten).not.toContain('demo_assert_keeps_manager(p_tenant_id');
  });

  it('成员表不授给客户端：自助加入只经 demo_join_tenant', () => {
    const { handWritten } = split(demoSql);
    expect(handWritten).not.toMatch(/GRANT\s+(SELECT|INSERT)[^;]*ON\s+public\.demo_tenant_members/);
    expect(handWritten).toContain('CREATE OR REPLACE FUNCTION public.demo_join_tenant(p_tenant_id varchar)');
    expect(handWritten).toContain('GRANT EXECUTE ON FUNCTION public.demo_join_tenant(varchar) TO authenticated;');
  });
});

/**
 * 生成 `supabase/catalog-demo.sql` 的生成区（US-239）：成员表、授权快照 `rx_caller_grants()` / `rx_caller_scopes()` 与成员命令由
 * `@aiao/supabase-sql` 的授权快照模板与成员命令模板按演示参数渲染，与平台参考实现 `@aiao/rx-plugin-team` 同一份成员表形状与规则，
 * 只是作用域键前缀是 `tenant:`（参考实现是 `team:`）。生成区之外的手写部分（租户、自助加入等演示专用入口）原样保留。
 * Nx 目标 `dev-rx-supabase:generate-sql`；`--check` 只核对、不写，生成区与按参数渲染的结果不同时退出码非 0。
 *
 * 参数：成员表 `public.demo_tenant_members`（按租户分区；放在 public 只为让 service_role 的测试与运维经 REST 直接准备成员，
 * 客户端角色没有任何权限），作用域键 `tenant:<租户>`；授权快照另交出调用者自己的个人分区 `user:<uid>`（read、edit，与平台默认一致），
 * anon 也能执行（得到空结果），不核邮箱（演示的匿名用户也能加入租户）。成员命令放在私有 schema `demo_private`（客户端没有 USAGE，
 * 只经演示入口调用），锁 `public.demo_tenants` 的行（键列是 `id`），改权限同样不核邮箱。
 */
import { callerGrantsSql, membersSql } from '@aiao/supabase-sql';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const file = path.join(import.meta.dirname, '..', 'supabase', 'catalog-demo.sql');
const begin = '-- >>> 生成区开始';
const end = '-- <<< 生成区结束';
const members = { table: 'public.demo_tenant_members', partition: ['tenant_id'] };
const scope = 'tenant:{tenant_id}';

const region = [
  `${begin}：@aiao/supabase-sql 的授权快照模板（caller-grants）与成员命令模板（members）按演示参数生成，不要手改；`,
  '-- 改 apps/dev-rx-supabase/scripts/generate-sql.mjs 后运行 pnpm nx run dev-rx-supabase:generate-sql。',
  callerGrantsSql({
    members,
    scope,
    verifiedEmail: false,
    personalScope: { prefix: 'user:', permissions: ['read', 'edit'] },
    executors: ['anon', 'authenticated'],
    transaction: false
  }),
  membersSql({
    members,
    partitionTable: { table: 'public.demo_tenants', columns: ['id'] },
    scope,
    verifiedEmail: false,
    functions: {
      list: 'demo_private.tenant_member_list',
      setPermissions: 'demo_private.tenant_set_permissions',
      leave: 'demo_private.tenant_leave'
    },
    transaction: false
  }),
  end
].join('\n');

const current = await readFile(file, 'utf8');
const from = current.indexOf(begin);
const endAt = current.indexOf(end, from);
if (from < 0 || endAt < 0) throw new Error(`${file} 里没有成对的生成区标记（${begin} … ${end}）`);
const lineEnd = current.indexOf('\n', endAt);
const next = current.slice(0, from) + region + current.slice(lineEnd < 0 ? current.length : lineEnd);

if (!process.argv.includes('--check')) {
  await writeFile(file, next);
  console.info('generated the members and grants section of supabase/catalog-demo.sql');
} else if (next !== current) {
  console.error('out of date (run pnpm nx run dev-rx-supabase:generate-sql): supabase/catalog-demo.sql');
  process.exitCode = 1;
}

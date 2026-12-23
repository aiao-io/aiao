import { rolePasswordStatement } from '@aiao/supabase-dev/sql';

/**
 * 协作命令入口专用的数据库角色：迁移 `202611180001_service_role.sql` 建出，只授予命令事务用到的表与列的权限、
 * 各表上仅对它生效的行级策略，以及向协作私有频道广播的定义者函数；不是超级用户，不能绕过行级安全，
 * 不能读写 auth 等其他 schema、不能改表结构与行级策略，也读不到初始化密钥。迁移只建 NOLOGIN 的角色，
 * 口令与登录权由部署步骤设置（{@link servicePasswordStatement}），不写进迁移。
 */
export const serviceRole = 'admin_collaboration';

/** 连接串里的用户名是否为专用角色：直连时就是角色名，经 Supavisor 连接时为 `<角色>.<项目 ref>`。 */
export function isServiceRoleUser(user: string): boolean {
  return user === serviceRole || (user.startsWith(`${serviceRole}.`) && user.length > serviceRole.length + 1);
}

/**
 * 部署步骤：允许专用角色登录并设置口令的语句（以迁移所有者，即 Supabase 的 postgres 角色执行）。口令只以 SCRAM 校验值发给数据库
 * （`@aiao/supabase-dev/sql` 的 `rolePasswordStatement`），为空时抛错。
 * 生产在函数环境里另设连接串 `ADMIN_DATABASE_URL`，口令只出现在那里与这一次部署步骤中。
 */
export function servicePasswordStatement(password: string): Promise<string> {
  return rolePasswordStatement(serviceRole, password);
}

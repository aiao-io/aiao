import {
  commentHeader,
  parseScopePattern,
  qualifiedName,
  readTemplate,
  renderTemplate,
  roleName,
  scopeExpression,
  sqlIdentifier,
  sqlLiteral,
  SqlTemplateError,
  textArray
} from './template.js';

/** epic-015 采用的六项权限，按授予顺序排列。 */
export const teamPermissions = Object.freeze(['read', 'edit', 'comment', 'review', 'merge', 'manage'] as const);

/** 六项权限之一。 */
export type TeamPermission = (typeof teamPermissions)[number];

/**
 * 成员表的位置与分区：授权快照、邀请与配额模板共用同一份成员表形状
 * （分区列、`user_id`、`email`、`permissions`、`generation`、`active`、生成列 `can_read`、`seq`）。
 */
export interface MembersTable {
  /** 成员表，带 schema，例如 `admin_private.memberships`。 */
  table: string;
  /** 分区列（文本列），按主键顺序，例如 `['team_id', 'app_id']`。 */
  partition: readonly string[];
}

/** 授权快照模板的各部分。 */
export type CallerGrantsPart = 'members-table' | 'grants' | 'scopes';

/** 授权快照模板的参数。 */
export interface CallerGrantsOptions {
  /** 成员表。 */
  members: MembersTable;
  /** 作用域键模式，花括号里是分区列，例如 `'team:{team_id}:app:{app_id}'`。 */
  scope: string;
  /**
   * 输出哪些部分，按模板里的顺序输出；默认 `['members-table', 'grants', 'scopes']`。
   *
   * 取 `scopes` 不取 `grants` 时（例如 `['members-table', 'scopes']`：授权函数由应用自己定义），作用域函数之前加一句
   * `SET LOCAL check_function_bodies = off`：作用域函数的函数体推迟到第一次调用时解析，授权函数可以晚于这份 SQL 装。
   * `SET LOCAL` 只在事务里生效：`transaction: false` 时由调用方包事务。
   */
  parts?: readonly CallerGrantsPart[];
  /** 授权函数，默认 `public.rx_caller_grants`（Supabase 适配器按这个名字读）。 */
  grantsFunction?: string;
  /** 按权限取作用域的函数，默认 `public.rx_caller_scopes`。 */
  scopesFunction?: string;
  /** 只交出邮箱已验证的账号的作用域，默认 true。 */
  verifiedEmail?: boolean;
  /** 另交出调用者自己的个人分区：作用域键前缀（后接 `auth.uid()`）与权限；默认不交出。 */
  personalScope?: { prefix: string; permissions: readonly string[] };
  /** 能执行授权函数的角色，默认 `['authenticated']`。 */
  executors?: readonly string[];
  /** 成员表的权限词表，默认六项权限。 */
  vocabulary?: readonly string[];
  /** 收回成员表全部权限的客户端角色，默认 `['PUBLIC', 'anon', 'authenticated']`。 */
  clientRoles?: readonly string[];
  /** 包一层 `BEGIN` / `COMMIT`，默认 true。 */
  transaction?: boolean;
  /** 文件开头的注释行。 */
  header?: readonly string[];
}

/**
 * 分区列的建表片段：每列一行 `  <列> text NOT NULL,`。
 *
 * @param columns - 分区列
 * @returns 建表语句里的列定义
 */
export function partitionColumnsDdl(columns: readonly string[]): string {
  return columns.map(column => `  ${column} text NOT NULL,`).join('\n');
}

/**
 * 校验成员表参数。
 *
 * @param members - 成员表
 * @returns 校验后的成员表名与分区列
 * @throws SqlTemplateError 不合规
 */
export function checkMembers(members: MembersTable): { table: ReturnType<typeof qualifiedName>; partition: string[] } {
  if (!members.partition.length) throw new SqlTemplateError('members.partition needs at least one column');
  return {
    table: qualifiedName(members.table, 'members.table'),
    partition: members.partition.map(column => sqlIdentifier(column, 'members.partition'))
  };
}

/** 校验一组角色并拼成逗号分隔的列表；空列表报错。 */
export function roleList(roles: readonly string[], label: string): string {
  if (!roles.length) throw new SqlTemplateError(`${label} needs at least one role`);
  return roles.map(roleName).join(', ');
}

/**
 * 渲染授权快照模板：成员表（可选）、`rx_caller_grants()` 与 `rx_caller_scopes(text)`。
 *
 * 口径：一个作用域一行；成员启用且带 read 才交出；权限原样交出成员行上的权限；`authenticated` 执行；函数是 STABLE 的定义者函数，
 * 成员行一改，下一条语句里就是新结果。
 *
 * @param options - 参数
 * @returns 迁移 SQL
 * @throws SqlTemplateError 参数不合规
 *
 * @example
 * ```ts
 * const sql = callerGrantsSql({
 *   members: { table: 'team_private.members', partition: ['team_id'] },
 *   scope: 'team:{team_id}'
 * });
 * ```
 */
export function callerGrantsSql(options: CallerGrantsOptions): string {
  const { table, partition } = checkMembers(options.members);
  const parts = options.parts ?? ['members-table', 'grants', 'scopes'];
  const scope = parseScopePattern(options.scope, partition, 'scope');
  const vocabulary = options.vocabulary ?? teamPermissions;
  const personal = options.personalScope;
  return renderTemplate(readTemplate('caller-grants'), {
    header: commentHeader(options.header),
    transaction: options.transaction ?? true,
    members_table: parts.includes('members-table'),
    grants: parts.includes('grants'),
    scopes: parts.includes('scopes'),
    scopes_without_grants: parts.includes('scopes') && !parts.includes('grants'),
    members: table.qualified,
    members_name: table.name,
    partition_columns_ddl: partitionColumnsDdl(partition),
    partition_list: partition.join(', '),
    vocabulary: textArray(vocabulary),
    vocabulary_list: vocabulary.join(' / '),
    client_roles: roleList(options.clientRoles ?? ['PUBLIC', 'anon', 'authenticated'], 'clientRoles'),
    grants_function: qualifiedName(options.grantsFunction ?? 'public.rx_caller_grants', 'grantsFunction').qualified,
    scopes_function: qualifiedName(options.scopesFunction ?? 'public.rx_caller_scopes', 'scopesFunction').qualified,
    scope_pattern: options.scope,
    scope_expression: scopeExpression(scope, 'm'),
    verified_email: options.verifiedEmail ?? true,
    personal_scope: personal !== undefined,
    personal_scope_expression: `${sqlLiteral(personal?.prefix ?? '')} || auth.uid()::text`,
    personal_permissions: textArray(personal?.permissions ?? []),
    executors: roleList(options.executors ?? ['authenticated'], 'executors')
  });
}

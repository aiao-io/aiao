import { checkMembers, roleList, teamPermissions, type MembersTable } from './caller-grants.js';
import {
  camelKey,
  commentHeader,
  parseScopePattern,
  qualifiedName,
  readTemplate,
  renderTemplate,
  scopeParamsExpression,
  sqlIdentifier,
  sqlLiteral,
  SqlTemplateError,
  textArray
} from './template.js';

/** 成员命令模板的各部分：列成员、改权限、退出。 */
export type MembersPart = 'list' | 'permissions' | 'leave';

/** 成员命令的函数名（带 schema）。 */
export interface MembersFunctions {
  /** 列分区的有效成员，默认 `public.rx_member_list`。 */
  list: string;
  /** 改一名成员的权限（给空数组即移出），默认 `public.rx_member_set_permissions`。 */
  setPermissions: string;
  /** 调用者自己退出，默认 `public.rx_member_leave`。 */
  leave: string;
}

/** 成员命令模板的参数。 */
export interface MembersOptions {
  /** 成员表（形状见 {@link MembersTable}，由授权快照模板建）。 */
  members: MembersTable;
  /**
   * 分区表（例如团队表）：命令先锁它的行（FOR NO KEY UPDATE），同一分区的成员命令与邀请命令按同一把锁串行；
   * 不挡别的表引用它的外键（外键检查取 KEY SHARE）。
   * `columns` 是它的键列，按成员表分区列的顺序一一对应；默认与分区列同名。
   */
  partitionTable: { table: string; columns?: readonly string[] };
  /**
   * 作用域键模式，与授权快照模板的 `scope` 相同，花括号里是分区列，例如 `'team:{team_id}'`、`'tenant:{tenant_id}'`。
   * 列成员时按它拼出这个分区的作用域键，判调用者的授权快照里有没有它的 read。
   */
  scope: string;
  /** 输出哪些部分，按模板里的顺序输出；默认全部。 */
  parts?: readonly MembersPart[];
  /** 函数名，默认都在 `public`。 */
  functions?: Partial<MembersFunctions>;
  /** 按权限取作用域的函数（授权快照模板的 `scopesFunction`），默认 `public.rx_caller_scopes`。 */
  scopesFunction?: string;
  /** 改权限的调用者要邮箱已验证（读 `auth.users.email_confirmed_at`），默认 true。 */
  verifiedEmail?: boolean;
  /** 成员表的权限词表，默认六项权限；必须含 `read` 与 `manage`（规则按这两项判）。 */
  vocabulary?: readonly string[];
  /** 能执行函数的角色，默认 `['authenticated']`。 */
  executors?: readonly string[];
  /** 包一层 `BEGIN` / `COMMIT`，默认 true。 */
  transaction?: boolean;
  /** 文件开头的注释行。 */
  header?: readonly string[];
}

const verifiedActor =
  '\n    AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = auth.uid() AND u.email_confirmed_at IS NOT NULL)';

/** 分区表的键列：默认与分区列同名，给了就要与分区列一一对应。 */
function partitionKeyColumns(partition: readonly string[], columns: readonly string[] | undefined): string[] {
  if (!columns) return [...partition];
  if (columns.length !== partition.length)
    throw new SqlTemplateError(`partitionTable.columns needs ${partition.length} column(s), one per partition column`);
  return columns.map(column => sqlIdentifier(column, 'partitionTable.columns'));
}

/** 词表必须含规则用到的 read 与 manage。 */
function checkVocabulary(vocabulary: readonly string[]): readonly string[] {
  for (const required of ['read', 'manage'])
    if (!vocabulary.includes(required)) throw new SqlTemplateError(`vocabulary must include ${required}`);
  return vocabulary;
}

/**
 * 渲染成员命令模板：列成员、改权限（含移出）与退出，都是定义者函数。
 *
 * 口径（与 Admin 现行规则一致）：只有有效的 manage 成员能改权限（默认还要邮箱已验证）；授予不能超出授予者自己的权限，也不能调整权限
 * 比自己多的成员；有效成员必须有 read；分区里至少留一名有效的 manage 成员（撤掉最后一名的 manage、移出他、他自己退出都拒绝）；
 * 每次改权限代次加一，带预期的代次、过期即拒。命令先锁分区行再读写。作用域键前缀随 `scope` 参数，平台参考实现用 `team:`，
 * 演示用 `tenant:`。
 *
 * @param options - 参数
 * @returns 迁移 SQL
 * @throws SqlTemplateError 参数不合规
 *
 * @example
 * ```ts
 * const sql = membersSql({
 *   members: { table: 'team_private.members', partition: ['team_id'] },
 *   partitionTable: { table: 'team_private.teams' },
 *   scope: 'team:{team_id}'
 * });
 * ```
 */
export function membersSql(options: MembersOptions): string {
  const { table, partition } = checkMembers(options.members);
  const scope = parseScopePattern(options.scope, partition, 'scope');
  const partitionTable = qualifiedName(options.partitionTable.table, 'partitionTable.table');
  const keys = partitionKeyColumns(partition, options.partitionTable.columns);
  const parts = options.parts ?? ['list', 'permissions', 'leave'];
  const verified = options.verifiedEmail ?? true;
  const fn = (name: keyof MembersFunctions, fallback: string) =>
    qualifiedName(options.functions?.[name] ?? fallback, `functions.${name}`).qualified;
  return renderTemplate(readTemplate('members'), {
    header: commentHeader(options.header),
    transaction: options.transaction ?? true,
    list: parts.includes('list'),
    permissions: parts.includes('permissions'),
    leave: parts.includes('leave'),
    verified_email: verified,
    scope_pattern: options.scope,
    members: table.qualified,
    partition_table: partitionTable.qualified,
    partition_params: partition.map(column => `p_${column} text`).join(', '),
    partition_types: partition.map(() => 'text').join(', '),
    partition_result: partition.map(column => `${sqlLiteral(camelKey(column))}, p_${column}`).join(', '),
    match_m_params: partition.map(column => `m.${column} = p_${column}`).join(' AND '),
    match_w_params: keys.map((key, index) => `w.${key} = p_${partition[index]}`).join(' AND '),
    scope_params_expression: scopeParamsExpression(scope),
    scopes_function: qualifiedName(options.scopesFunction ?? 'public.rx_caller_scopes', 'scopesFunction').qualified,
    vocabulary: textArray(checkVocabulary(options.vocabulary ?? teamPermissions)),
    actor_verified: verified ? verifiedActor : '',
    actor_detail:
      verified ?
        'only a verified member with manage can change permissions'
      : 'only a member with manage can change permissions',
    list_function: fn('list', 'public.rx_member_list'),
    set_permissions_function: fn('setPermissions', 'public.rx_member_set_permissions'),
    leave_function: fn('leave', 'public.rx_member_leave'),
    executors: roleList(options.executors ?? ['authenticated'], 'executors')
  });
}

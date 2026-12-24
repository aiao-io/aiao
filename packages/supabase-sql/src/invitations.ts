import { checkMembers, partitionColumnsDdl, roleList, type MembersTable } from './caller-grants.js';
import {
  camelKey,
  commentHeader,
  qualifiedName,
  readTemplate,
  renderTemplate,
  sqlIdentifier,
  sqlLiteral,
  SqlTemplateError
} from './template.js';

/** 邀请模板的各部分。 */
export type InvitationsPart = 'table' | 'states' | 'preview' | 'commands';

/** 邀请函数的令牌入参：`token`（原始令牌，函数里算摘要）或 `hash`（调用方已算好的 SHA-256 十六进制摘要）。 */
export type InvitationTokenArgument = 'token' | 'hash';

/** 邀请模板的参数。 */
export interface InvitationsOptions {
  /** 成员表（形状见 {@link MembersTable}）：入会写它，邀请人与成员身份按它判定。 */
  members: MembersTable;
  /** 邀请表，带 schema，例如 `team_private.invitations`。 */
  invitationsTable: string;
  /** 分区表（例如团队表，主键是成员表的分区列）：命令按它的行加锁（FOR NO KEY UPDATE），预览取它的名称列。 */
  partitionTable: { table: string; titleColumn: string; titleKey: string };
  /** 输出哪些部分，默认全部。 */
  parts?: readonly InvitationsPart[];
  /** 令牌入参，默认 `token`（表里只存摘要，入参是链接里的原始令牌）。 */
  tokenArgument?: InvitationTokenArgument;
  /** 函数名（带 schema）；默认都在 `public`：`rx_invitation_preview` 等。 */
  functions?: Partial<Record<'preview' | 'invite' | 'revoke' | 'accept' | 'decline', string>>;
  /**
   * 预览的准入函数（带 schema，按顺序收成员表的各个分区列（text）、返回 boolean），例如应用判断账号有没有停用的那一个：答 `true` 才往下，
   * 否则与身份不满足一样返回空。和「已登录」一起先问，每次预览都问一次，问没问到与邀请存不存在无关。默认没有。只管预览，命令的准入由
   * 应用自己加。预览以定义者的权限执行，这个函数不必授给客户端。
   */
  previewGate?: string;
  /** 邀请的最长有效期（毫秒），默认七天。 */
  maxLifetimeMs?: number;
  /** 能执行预览与命令的角色，默认 `['authenticated']`。 */
  executors?: readonly string[];
  /** 包一层 `BEGIN` / `COMMIT`，默认 true。 */
  transaction?: boolean;
  /** 文件开头的注释行。 */
  header?: readonly string[];
}

/** 令牌摘要的 SQL：SHA-256 的十六进制，与 WebCrypto 的 `crypto.subtle.digest('SHA-256', …)` 转十六进制一致。 */
const tokenDigest = (expression: string) => `encode(sha256(convert_to(${expression}, 'UTF8')), 'hex')`;

const matchParams = (columns: readonly string[], alias: string) =>
  columns.map(column => `${alias}.${column} = p_${column}`).join(' AND ');

/**
 * 渲染邀请模板：邀请表、状态约束升级、预览函数与命令函数（创建与重发、撤销、接受、拒绝）。
 *
 * 口径：令牌只存摘要；只有服务端确认的已验证邮箱与邀请邮箱相同、令牌摘要相同的登录用户能预览、接受与拒绝，身份不满足一律同一种
 * 结果且不消耗邀请；接受在一个事务里改邀请与成员行（原子消费），同一人重复接受返回原结果，别人再用一律 voided；重发换令牌、旧链接失效。
 *
 * @param options - 参数
 * @returns 迁移 SQL
 * @throws SqlTemplateError 参数不合规
 */
export function invitationsSql(options: InvitationsOptions): string {
  const { table: members, partition } = checkMembers(options.members);
  const invitations = qualifiedName(options.invitationsTable, 'invitationsTable');
  const partitionTable = qualifiedName(options.partitionTable.table, 'partitionTable.table');
  const titleKey = sqlIdentifier(options.partitionTable.titleKey, 'partitionTable.titleKey');
  const parts = options.parts ?? ['table', 'states', 'preview', 'commands'];
  const tokenArgument = options.tokenArgument ?? 'token';
  const lifetime = options.maxLifetimeMs ?? 7 * 86_400_000;
  if (!Number.isInteger(lifetime) || lifetime < 1)
    throw new SqlTemplateError('maxLifetimeMs must be a positive integer');
  const partitionArgs = partition.map(column => `p_${column}`).join(', ');
  const fn = (name: 'preview' | 'invite' | 'revoke' | 'accept' | 'decline') =>
    qualifiedName(options.functions?.[name] ?? `public.rx_invitation_${name}`, `functions.${name}`).qualified;
  return renderTemplate(readTemplate('invitations'), {
    header: commentHeader(options.header),
    transaction: options.transaction ?? true,
    table: parts.includes('table'),
    states: parts.includes('states'),
    preview: parts.includes('preview'),
    commands: parts.includes('commands'),
    token_note:
      tokenArgument === 'token' ? '函数收原始令牌，摘要在函数里算' : '调用方算好 SHA-256 摘要再传入，函数只比对摘要',
    invitations: invitations.qualified,
    invitations_name: invitations.name,
    members: members.qualified,
    partition_table: partitionTable.qualified,
    partition_columns_ddl: partitionColumnsDdl(partition),
    partition_list: partition.join(', '),
    partition_params: partition.map(column => `p_${column} text`).join(', '),
    partition_types: partition.map(() => 'text').join(', '),
    partition_args: partitionArgs,
    partition_result: partition.map(column => `${sqlLiteral(camelKey(column))}, p_${column}`).join(', '),
    match_i_params: matchParams(partition, 'i'),
    match_m_params: matchParams(partition, 'm'),
    match_w_params: matchParams(partition, 'w'),
    token_param: tokenArgument === 'token' ? 'p_token text' : 'p_token_hash text',
    token_match: tokenArgument === 'token' ? `i.token_hash = ${tokenDigest('p_token')}` : 'i.token_hash = p_token_hash',
    title_column: sqlIdentifier(options.partitionTable.titleColumn, 'partitionTable.titleColumn'),
    title_key: sqlLiteral(titleKey),
    title_variable: `v_${titleKey}`,
    max_lifetime_ms: String(lifetime),
    preview_function: fn('preview'),
    preview_gate:
      options.previewGate === undefined ?
        ''
      : ` OR ${qualifiedName(options.previewGate, 'previewGate').qualified}(${partitionArgs}) IS NOT TRUE`,
    invite_function: fn('invite'),
    revoke_function: fn('revoke'),
    accept_function: fn('accept'),
    decline_function: fn('decline'),
    executors: roleList(options.executors ?? ['authenticated'], 'executors')
  });
}

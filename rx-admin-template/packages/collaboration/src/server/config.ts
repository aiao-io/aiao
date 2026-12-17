import { demand, type QuotaSettings } from '../model.js';
import { base64UrlJson } from './encoding.js';
import { defaultQuota } from './quota.js';
import { isServiceRoleUser } from './service-role.js';

/** 防止部署配置误把服务端凭据暴露到浏览器的公开配置接口。 */
export function assertPublicKey(key: string): void {
  if (key.startsWith('sb_publishable_')) return;
  let role: unknown;
  try {
    role = (base64UrlJson(key.split('.')[1] ?? '') as { role?: unknown } | null)?.role;
  } catch {
    role = undefined;
  }
  demand(role === 'anon', 'configuration', 'SUPABASE_ANON_KEY 必须是公开 anon 或 publishable key');
}

/**
 * 命令入口的数据库连接必须用协作专用角色（迁移 `202611180001_service_role.sql`）：直连时用户名就是角色名，
 * 经 Supavisor 时为 `<角色>.<项目 ref>`。误填 postgres、service_role 或其他角色的连接串时启动即失败，不带着过大的权限运行。
 */
export function assertServiceConnection(connection: string): void {
  // 变量名只放在错误详情里：词条会随三端前端产物下发，不能出现服务端变量名
  demand(
    isServiceRoleUser(connectionUser(connection)),
    'configuration',
    '命令入口的数据库连接必须使用协作专用数据库角色',
    {
      variables: ['ADMIN_DATABASE_URL']
    }
  );
}
/** 配额设置的环境变量（ADMIN-US-248 AC#8）与对应的设置项。 */
const quotaVariables = {
  ADMIN_QUOTA_MAIN_VERSIONS: 'versions',
  ADMIN_QUOTA_STORAGE_BYTES: 'storage',
  ADMIN_QUOTA_MEMBER_SHARE: 'share',
  ADMIN_FIRST_LOAD_HINT_VERSIONS: 'historyHint'
} as const satisfies Record<string, keyof QuotaSettings>;
/**
 * 命令入口启动时读取并校验配额设置（ADMIN-US-248 AC#8）：主干版本数配额 `ADMIN_QUOTA_MAIN_VERSIONS`、存储配额（字节）
 * `ADMIN_QUOTA_STORAGE_BYTES`、每名成员的分支用量份额百分比 `ADMIN_QUOTA_MEMBER_SHARE`（1～100）与首次载入提示阈值
 * `ADMIN_FIRST_LOAD_HINT_VERSIONS`。都是正整数（写成十进制数字）；没有给出（缺省或空串）时取部署手册写明的默认值（`quota.ts` 的
 * `defaultQuota`）。取值不合法时抛出配置错误并在详情里指出变量名，入口不带着错误取值运行。
 *
 * @param env - 环境变量
 * @returns 配额设置
 */
export function quotaSettings(env: Readonly<Record<string, string | undefined>>): QuotaSettings {
  const settings: Record<keyof QuotaSettings, number> = { ...defaultQuota };
  for (const [name, key] of Object.entries(quotaVariables) as [keyof typeof quotaVariables, keyof QuotaSettings][]) {
    const raw = env[name];
    if (raw === undefined || raw === '') continue;
    const value = Number(raw);
    const valid = /^[1-9][0-9]*$/.test(raw) && Number.isSafeInteger(value) && (key !== 'share' || value <= 100);
    // 变量名只放在错误详情里（同 assertServiceConnection）
    demand(valid, 'configuration', '配额设置不合法：必须是正整数，份额在 1～100 之间', { variables: [name] });
    settings[key] = value;
  }
  return settings;
}
/** 连接串里的用户名；连接串格式不合法时为空。 */
function connectionUser(connection: string): string {
  try {
    return decodeURIComponent(new URL(connection).username);
  } catch {
    return '';
  }
}

import { type TeamScope } from '@aiao/rx-collaboration/page';
import type { SupabaseClient } from '@supabase/supabase-js';

/** 完整邮箱按订单查询，限制每批结果以免超过网关分页上限。 */
export async function readOrderEmails(
  client: SupabaseClient,
  scope: TeamScope,
  ids: readonly string[]
): Promise<ReadonlyMap<string, string>> {
  const emails = new Map<string, string>();
  for (let offset = 0; offset < ids.length; offset += 200) {
    const { data, error } = await client.rpc('admin_order_emails', {
      p_team: scope.teamId,
      p_app: scope.appId,
      p_orders: ids.slice(offset, offset + 200)
    });
    if (error) throw error;
    const rows: unknown = data;
    if (!Array.isArray(rows)) throw new Error('订单邮箱响应格式错误');
    for (const row of rows as unknown[]) {
      if (
        !row ||
        typeof row !== 'object' ||
        !('order_id' in row) ||
        typeof row.order_id !== 'string' ||
        !('email' in row) ||
        typeof row.email !== 'string'
      )
        throw new Error('订单邮箱响应格式错误');
      emails.set(row.order_id, row.email);
    }
  }
  return emails;
}

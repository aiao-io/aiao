import { LOCAL_ONLY_REMOTE_ID } from '@aiao/rx';

/**
 * 这次查变更表，问的是不是「本分支最后一次被拒退回远端的那条」。
 *
 * 重做之前要查它。替身不按条件筛，不先认出来，就会把别的变更当成退回的那条交出去。
 *
 * @param query - 交给变更表 `find()` 的参数
 */
export const asksForPutBack = (query: unknown): boolean =>
  (query as { where: { rules: { field?: string; value?: unknown }[] } }).where.rules.some(
    ({ field, value }) => field === 'remoteId' && value === LOCAL_ONLY_REMOTE_ID
  );

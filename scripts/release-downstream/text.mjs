export const shortCommit = commit => commit.slice(0, 8);

/** 用顿号连起来，只列前 `limit` 项，后面写总数。 */
export function listed(items, limit) {
  const shown = items.slice(0, limit).join('、');
  return items.length > limit ? `${shown} 等 ${items.length} 处` : shown;
}

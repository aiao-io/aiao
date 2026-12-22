import type { TeamSquashMerge } from '@aiao/rx-plugin-team';
import type { CommitExchangeRecord } from '@aiao/rx-plugin-working-tree/exchange';
import { recordListSearch } from './record-filter.js';
import { isWorkbenchPath, workbenchPath } from './space-directory.js';

/**
 * 拉取结果摘要（ADMIN-US-230）：数据来自本次导入的交换记录本身。主干版本是第一父链上的版本；记录数按主干版本自身的变更
 * （相对第一父的增量）统计，按「实体 + 记录标识」去重后分新增、修改、删除三类。
 */

/**
 * 一个拉取到的主干版本：都是合并进主干的版本——升级前的双父 `merge` 版本，或压缩合并写下的单父 `normal` 版本（ADMIN-US-275）；
 * 交换记录不带合并预览标识，压缩合并版本的由下载的那一页带上（`candidateId`），界面经 `versionLabel()` 呈现。
 */
export interface PulledVersion {
  readonly id: string;
  /** 第一父 */
  readonly parentId: string | null;
  readonly kind: CommitExchangeRecord['kind'];
  /** 服务端写下的说明，原样（合并版本带服务端固定的英文前缀，界面经 `versionLabel()` 呈现） */
  readonly message: string;
  readonly authorId: string | null;
  readonly createdAt: number;
  /** 依据的合并预览（ADMIN-US-275），下载的页给出时才有：压缩合并版本据它认出，升级前的双父合并版本按种类认、不靠它 */
  readonly candidateId?: string;
}

/** 一次拉取的摘要。 */
export interface PullSummary {
  /** 落地的主干版本，新的在前 */
  readonly versions: readonly PulledVersion[];
  readonly added: number;
  readonly modified: number;
  readonly removed: number;
  /** 本次新增或修改的记录标识，按实体（`命名空间/实体名`）分组，供「查看本次更新」 */
  readonly updated: ReadonlyMap<string, readonly string[]>;
}

/**
 * 从本次导入的交换记录算出摘要：从云端主干头沿第一父链走到拉取前的本机主干头。
 *
 * @param commits - 本次导入的交换记录（本机主干头之后的全部版本；升级前的合并版本会带进被合并的分支版本，压缩合并不带）
 * @param head - 落地后的本机主干头
 * @param before - 拉取前的本机主干头
 * @param squashes - 下载的各页带的压缩合并（主干版本与它的合并预览）
 * @returns 摘要；两个头相同时为空
 */
export function summarizePull(
  commits: readonly CommitExchangeRecord[],
  head: string,
  before: string,
  squashes: readonly TeamSquashMerge[] = []
): PullSummary {
  const byId = new Map(commits.map(commit => [commit.commitId, commit]));
  const chain: CommitExchangeRecord[] = [];
  for (let id: string | undefined = head; id && id !== before; id = byId.get(id)?.parentIds[0]) {
    const commit = byId.get(id);
    if (!commit) break;
    chain.push(commit);
  }
  const records = new Map<string, { entity: string; id: string; first: string; last: string }>();
  for (const commit of [...chain].reverse())
    for (const unit of commit.units) {
      const entity = `${unit.namespace}/${unit.entity}`;
      const key = JSON.stringify([entity, unit.entityId]);
      const seen = records.get(key);
      records.set(key, { entity, id: unit.entityId, first: seen?.first ?? unit.operation, last: unit.operation });
    }
  let added = 0;
  let modified = 0;
  let removed = 0;
  const updated = new Map<string, string[]>();
  for (const record of records.values()) {
    const kind = changeKind(record.first, record.last);
    if (kind === 'added') added++;
    if (kind === 'modified') modified++;
    if (kind === 'removed') removed++;
    if (kind === 'added' || kind === 'modified')
      updated.set(record.entity, [...(updated.get(record.entity) ?? []), record.id]);
  }
  const candidates = new Map(squashes.map(squash => [squash.commitId, squash.candidateId]));
  const versions = chain.map(commit => pulledVersion(commit, candidates.get(commit.commitId)));
  return { versions, added, modified, removed, updated };
}

/**
 * 「查看本次更新」去哪：停在实体页时就是这一页（只看本次新增或修改的这类记录），否则是本次动过的第一个实体。
 *
 * @param pathname - 当前站内地址
 * @param updated - 摘要里按实体分组的记录标识
 * @returns 带记录清单的地址；不在工作台里（本机数据等）、或本次没有新增与修改时为 null
 */
export function updatesPath(pathname: string, updated: ReadonlyMap<string, readonly string[]>): string | null {
  if (!isWorkbenchPath(pathname) || !updated.size) return null;
  const page = /^\/entities\/([^/]+)\/([^/]+)\/?$/.exec(pathname);
  if (page) {
    const ids = updated.get(`${decodeURIComponent(page[1])}/${decodeURIComponent(page[2])}`) ?? [];
    return `${pathname.replace(/\/+$/, '')}${recordListSearch(ids)}`;
  }
  const [entity, ids] = [...updated][0];
  return `${workbenchPath(`entities/${entity}`)}${recordListSearch(ids)}`;
}

/** 一条记录在这段版本里的净变化：先新增后删除的不算。 */
function changeKind(first: string, last: string): 'added' | 'modified' | 'removed' | null {
  if (first === 'insert') return last === 'delete' ? null : 'added';
  return last === 'delete' ? 'removed' : 'modified';
}

const pulledVersion = (commit: CommitExchangeRecord, candidateId: string | undefined): PulledVersion => ({
  id: commit.commitId,
  parentId: commit.parentIds[0] ?? null,
  kind: commit.kind,
  message: commit.message,
  authorId: commit.authorId,
  createdAt: new Date(commit.createdAt).getTime(),
  ...(candidateId !== undefined && { candidateId })
});

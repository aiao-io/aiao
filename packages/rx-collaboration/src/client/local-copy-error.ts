/**
 * 本机副本错误：一处问题的形状与抛出它的写法。归类与修复在 `local-copy-repair.ts`，那里要用界面的显示名；提交的下载（`commit-download.ts`）只抛这个
 * 错误，不带任何界面代码，服务端的集成用例因此在普通 Node 里也载入得了。
 */
import { CollaborationError } from '../model.js';

/** 本机副本需要修复的两种情形：主干镜像上有本机修改（误写），或本机副本与云端对不上（需要重新载入）。 */
export type LocalCopySubkind = 'mirror' | 'reload';

/** 本机副本错误的错误码（{@link localCopyError}）。 */
export const localCopyCode = 'local-copy';

/**
 * 一处本机副本问题：子类、成因码（平台的导入被拒成因、`commit_graph_corrupted`，或本故事的 `mirror-write`、`main-off-chain`），
 * 平台给出的分支与版本标识，以及误写时主干镜像上的条目数。
 */
export interface LocalCopyFault {
  readonly subkind: LocalCopySubkind;
  readonly cause: string;
  /** 平台分支标识（版本图损坏的那条）；没有时为 null */
  readonly branchId: string | null;
  /** 平台给出的版本标识；没有时为 null */
  readonly commitId: string | null;
  /** 误写时主干镜像上的条目数；其余为 null */
  readonly entryCount: number | null;
}

/** 两个子类抛出时的说法（词条原文）。 */
const faultMessages: Readonly<Record<LocalCopySubkind, string>> = {
  mirror: '本机副本需要修复，修改没有丢',
  reload: '本机副本与云端对不上，需要重新载入'
};

/**
 * 本机副本错误：错误码 {@link localCopyCode}，消息是词条原文，`details` 就是这处问题本身（不带平台消息与补丁内容）。
 *
 * @param fault - 这处问题
 * @returns 协作错误
 */
export function localCopyError(fault: LocalCopyFault): CollaborationError {
  return new CollaborationError(localCopyCode, faultMessages[fault.subkind], { ...fault });
}

import {
  watchWorkingTreeStatus,
  type WorkingTreeLiveStatus,
  type WorkingTreeQueryState
} from '@aiao/rx-plugin-working-tree';
import { useAiaoRx } from '@aiao/rx-react';
import { useEffect, useState } from 'react';

const LOADING: WorkingTreeQueryState<WorkingTreeLiveStatus> = Object.freeze({ phase: 'loading' });

/** 一格状态连同它属于的库：换库后旧库迟到的推送凭它识别并丢弃。 */
interface StatusSlot {
  readonly database: ReturnType<typeof useAiaoRx>;
  readonly state: WorkingTreeQueryState<WorkingTreeLiveStatus>;
}

/**
 * 订阅当前分支的工作树状态流（US-330）。
 *
 * @returns 一格查询状态：挂载即 `loading`；之后每次本地写入（含同一个库其他标签页的写入）与命令之后推一份，
 *   干净工作树是 `empty`，有未提交是 `success`；流以错误结束（如未启用提交能力）是 `error`
 * @throws 组件树中没有 Provider、数据库尚未就绪时（与 `useAiaoRx` 同语义）
 *
 * @remarks
 * 挂载时订阅、卸载或换库时退订；换库后回到 `loading`。三端等价实现：Angular `useWorkingTreeStatus()` 返回 `Signal`、
 * Vue `useWorkingTreeStatus()` 返回 `ComputedRef`，相位与取值一致。
 *
 * @example
 * ```tsx
 * const status = useWorkingTreeStatus();
 * return <span>{status.phase === 'success' ? status.value.entryCount : 0} 条未推送</span>;
 * ```
 *
 * @public
 */
export const useWorkingTreeStatus = (): WorkingTreeQueryState<WorkingTreeLiveStatus> => {
  const database = useAiaoRx();
  const [slot, setSlot] = useState<StatusSlot>({ database, state: LOADING });
  if (slot.database !== database) setSlot({ database, state: LOADING });
  useEffect(
    () =>
      watchWorkingTreeStatus(database, state =>
        setSlot(current => (current.database === database ? { database, state } : current))
      ),
    [database]
  );
  return slot.state;
};

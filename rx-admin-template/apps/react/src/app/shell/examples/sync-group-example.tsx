/**
 * 顶栏同步组的 React 替换示例（ADMIN-US-227 AC#6，D-26 改为单按钮）：用 React 原生组件实现与内置同步组同一份 testid 契约。
 *
 * @remarks
 * 状态与命令只经 `useSyncWorkbench()` 取。按钮的动作（先拉取，其次推送，都没有时检查更新）由内核的 `action` 给出，停用原因
 * 按协作包的 `syncActionReason()` 取；外壳判为移动端时按钮只显示图标与徽标，可访问名称带单位读出待推送与待拉取。
 * 文案沿用协作词条（`collaboration.<中文原文>`），经应用的 i18n 运行时翻译。
 * 本文件不被任何路由或根组件引用，因此不进生产包；要替换内置同步组时，把它放进 `AdminLayout` 的 `headerEnd`、排在账号菜单之前。
 */
import { useAdminStore } from '@aiao/rx-admin-react';
import {
  showsSyncRoundResult,
  syncActionReason,
  type SyncAction,
  type SyncDisabledReason
} from '@aiao/rx-collaboration';
import { useI18n } from '@aiao/rx-i18n-react';
import { CloudDownload, CloudUpload, RefreshCw, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useSyncWorkbench } from '../sync-workbench';
import { workbenchShell } from '../workbench-shell';

/** 同步按钮在各动作下的文字与图标。 */
const faces = {
  pull: { text: '拉取', Icon: CloudDownload },
  push: { text: '推送', Icon: CloudUpload },
  check: { text: '检查更新', Icon: RefreshCw }
} as const satisfies Record<SyncAction, unknown>;

/**
 * 顶栏同步组的 React 替换示例：单个同步按钮与操作结果（状态标识在底部状态栏）。
 *
 * @returns 同步组容器与结果提示
 */
export function SyncGroupExample() {
  const sync = useSyncWorkbench();
  const compact = useAdminStore(workbenchShell.isMobile);
  const { t } = useI18n();
  const id = useId();
  const [dismissedRound, setDismissedRound] = useState(0);

  const label = (text: string, values: Record<string, unknown> = {}): string => t(`collaboration.${text}`, values);
  const reasonText = (reason: SyncDisabledReason): string =>
    label('{v0}。{v1}', { v0: reason.reason, v1: reason.next });
  const reason = syncActionReason(sync);
  const face = faces[sync.action];
  /** 带单位的待推送与待拉取：拉取时先写待拉取的数。 */
  const counts = (): string => {
    const { action, pushable, pullable } = sync;
    if (pullable === null) return label('待推送 {v0} 条记录，待拉取尚未检查', { v0: pushable });
    if (action === 'pull') return label('待拉取 {v1} 个版本，待推送 {v0} 条记录', { v0: pushable, v1: pullable });
    return label('待推送 {v0} 条记录，待拉取 {v1} 个版本', { v0: pushable, v1: pullable });
  };
  /** 两个徽标都在时，看得见的「拉取 ↓M ↑N」整段写在名称开头（WCAG 2.5.3 标签在名称里）。 */
  const badges = sync.pullable && sync.pushable ? ` ↓${sync.pullable} ↑${sync.pushable}` : '';
  const name = label('{v0}：{v1}', { v0: `${label(face.text)}${badges}`, v1: counts() });
  /** 点击时再按停用原因判一次：被拦下不调用命令。 */
  const run = (): void => {
    if (!reason) void sync[sync.action]();
  };
  const current = sync.lastResult;
  const result =
    current && !sync.running && current.round > dismissedRound && showsSyncRoundResult(current) ? current : null;
  const reasonId = `${id}-reason`;

  return (
    <>
      <div
        data-testid='workbench-sync-group'
        data-example='sync-group-example'
        role='group'
        aria-label={label('推送与拉取')}
        data-sync-round={sync.round}
        className='relative flex items-center gap-1.5'
      >
        <button
          type='button'
          data-testid='sync-action'
          data-action={sync.action}
          className={`btn btn-sm btn-ghost gap-1.5 text-sm font-medium ${reason ? 'btn-disabled pointer-events-auto' : ''}`}
          aria-label={name}
          aria-disabled={reason ? true : undefined}
          aria-describedby={reason ? reasonId : undefined}
          aria-busy={sync.running ? true : undefined}
          title={reason ? reasonText(reason) : undefined}
          onClick={run}
        >
          <face.Icon className='size-4' aria-hidden='true' />
          {!compact && label(face.text)}
          {sync.running && <span className='loading loading-spinner loading-xs' />}
          {!!sync.pullable && (
            <span className='badge badge-primary badge-sm gap-0.5' aria-hidden='true'>
              ↓<span data-testid='sync-pullable-count'>{sync.pullable}</span>
            </span>
          )}
          {!!sync.pushable && (
            <span className='badge badge-primary badge-sm gap-0.5' aria-hidden='true'>
              ↑<span data-testid='sync-pushable-count'>{sync.pushable}</span>
            </span>
          )}
        </button>
        {reason && (
          <span id={reasonId} className='sr-only'>
            {reasonText(reason)}
          </span>
        )}
      </div>
      {result && (
        <div
          data-testid='sync-result'
          data-source={`sync-round-${result.round}`}
          data-kind={result.kind}
          role={result.kind === 'success' ? 'status' : 'alert'}
          className={`alert alert-soft mt-1 flex items-start gap-2 text-sm ${result.kind === 'success' ? 'alert-success' : 'alert-error'}`}
        >
          <span className='min-w-0 flex-1'>{result.message}</span>
          <button
            type='button'
            className='btn btn-xs btn-ghost btn-square'
            aria-label={label('关闭')}
            title={label('关闭')}
            onClick={() => setDismissedRound(result.round)}
          >
            <X className='size-3.5' aria-hidden='true' />
          </button>
        </div>
      )}
    </>
  );
}

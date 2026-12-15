import { Children, useLayoutEffect, type ReactElement, type ReactNode } from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';

/** 扩展位是否有内容：`null`、`undefined`、布尔值、空字符串与空数组都不算。 */
const hasContent = (slot: ReactNode): boolean => Children.toArray(slot).some(child => child !== '');

/** {@link StatusBar} 的属性。 */
export interface StatusBarProps {
  /** 状态栏左侧的扩展内容，如当前分支、未推送项数。 */
  readonly start?: ReactNode;
  /** 状态栏右侧的扩展内容，如在线状态、上次检查时间；放不下时先于左侧收起。 */
  readonly end?: ReactNode;
}

/**
 * 底部状态栏：位于页脚之下、贴住窗口底边，左右各一个扩展位，装必须常驻可见的位置与状态信息。
 *
 * @remarks
 * 两侧都没有内容时不渲染，不占高度；有内容时在所有布局模式、内容最大化与窄屏下都显示，不随页脚隐藏。
 * 它是带本地化名称的 `region` 地标。窄屏放不下时单行收起：右侧先收缩，不换行、不出现横向滚动条。
 * @param props - 左右扩展位。
 * @returns 状态栏元素；两侧都没有内容时为空。
 */
export function StatusBar({ start, end }: StatusBarProps): ReactElement | null {
  const shell = useAdminShell();
  const t = useAdminText();
  const layout = useAdminStore(shell.layout);
  const present = hasContent(start) || hasContent(end);

  useLayoutEffect(() => {
    shell.ui.setHasStatusBar(present);
    return () => shell.ui.setHasStatusBar(false);
  }, [shell, present]);

  if (!layout.showStatusBar) return null;
  return (
    <section
      role='region'
      className='admin-status-bar'
      aria-label={t('layout.statusBar')}
      data-testid='admin-status-bar'
    >
      <div className='admin-status-bar-start' data-testid='admin-status-bar-start'>
        {start}
      </div>
      <div className='admin-status-bar-end' data-testid='admin-status-bar-end'>
        {end}
      </div>
    </section>
  );
}

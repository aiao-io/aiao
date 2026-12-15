import { Menu, MenuContent, MenuItem } from '@ui-sdk/react/menu';
import { useEffect, type ReactElement } from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { MENU_CONTENT_CLASS, MENU_ITEM_CLASS } from '../menu-styles.js';

/** 右键菜单的锚点：屏幕坐标与目标页签。 */
export interface TabMenuAnchor {
  /** 屏幕 X。 */
  readonly x: number;
  /** 屏幕 Y。 */
  readonly y: number;
  /** 目标页签键。 */
  readonly key: string;
}

interface Item {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly run: () => void;
}

/**
 * 页签右键菜单：关闭 / 刷新 / 固定 / 新窗口 / 关闭一侧 / 关闭其他 / 关闭全部 / 内容最大化。
 * @param props - 锚点与关闭回调。
 * @returns 菜单元素。
 */
export function TabContextMenu({ anchor, onClose }: { anchor: TabMenuAnchor; onClose: () => void }): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const { tabs } = useAdminStore(shell.tabs);
  const ui = useAdminStore(shell.ui);
  const { tabbar } = useAdminStore(shell.preferences);
  const index = tabs.findIndex(tab => tab.key === anchor.key);
  const tab = tabs[index];

  useEffect(() => {
    window.addEventListener('scroll', onClose, true);
    return () => window.removeEventListener('scroll', onClose, true);
  }, [onClose]);

  if (!tab) return <></>;
  const others = tabs.filter(candidate => candidate.key !== anchor.key && !candidate.pinned);
  const items: Item[] = [
    { id: 'close', label: t('tabbar.close'), disabled: tab.pinned, run: () => shell.closeTab(anchor.key) },
    {
      id: 'reload',
      label: t('tabbar.reload'),
      run: () => {
        shell.activateTab(anchor.key);
        shell.ui.refresh();
      }
    },
    { id: 'pin', label: tab.pinned ? t('tabbar.unpin') : t('tabbar.pin'), run: () => shell.tabs.togglePin(anchor.key) },
    { id: 'openNew', label: t('tabbar.openNew'), run: () => shell.openTabInNewWindow(anchor.key) },
    {
      id: 'closeLeft',
      label: t('tabbar.closeLeft'),
      disabled: !tabs.slice(0, index).some(candidate => !candidate.pinned),
      run: () => shell.closeLeftTabs(anchor.key)
    },
    {
      id: 'closeRight',
      label: t('tabbar.closeRight'),
      disabled: !tabs.slice(index + 1).some(candidate => !candidate.pinned),
      run: () => shell.closeRightTabs(anchor.key)
    },
    {
      id: 'closeOthers',
      label: t('tabbar.closeOthers'),
      disabled: others.length === 0,
      run: () => shell.closeOtherTabs(anchor.key)
    },
    {
      id: 'closeAll',
      label: t('tabbar.closeAll'),
      disabled: !tabs.some(candidate => !candidate.pinned),
      run: () => shell.closeAllTabs()
    },
    ...(tabbar.showMaximize ?
      [
        {
          id: 'maximize',
          label: ui.maximized ? t('tabbar.restore') : t('tabbar.maximize'),
          run: () => shell.ui.toggleMaximize()
        }
      ]
    : [])
  ];

  return (
    <Menu open onOpenChange={open => !open && onClose()}>
      <MenuContent
        anchor={{ x: anchor.x, y: anchor.y }}
        side='bottom'
        align='start'
        aria-label={tab.title}
        data-testid='admin-tab-menu'
        className={MENU_CONTENT_CLASS}
      >
        {items.map(item => (
          <MenuItem
            key={item.id}
            value={item.id}
            disabled={item.disabled}
            data-testid={`admin-tab-menu-${item.id}`}
            className={MENU_ITEM_CLASS}
            onSelect={item.run}
          >
            {item.label}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

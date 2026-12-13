import { bindTabbarDrag, bindTabbarOverflow, findMenuPath, type TabItem, type TabbarOverflow } from '@aiao/rxdb-admin';
import { Button } from '@ui-sdk/react/button';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@ui-sdk/react/menu';
import { ChevronDown, Pin, X } from 'lucide-react';
import {
  useCallback,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type WheelEvent
} from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { interceptNavigation } from '../layout/menu-tree.js';
import { MENU_CONTENT_CLASS, MENU_ITEM_CLASS } from '../menu-styles.js';
import { TabContextMenu, type TabMenuAnchor } from './tab-context-menu.js';

interface OverflowMenuProps {
  /** 没有完整显示的页签，按页签顺序；为空时不渲染。 */
  readonly tabs: readonly TabItem[];
  /** 选中一个页签。 */
  readonly onSelect: (key: string) => void;
}

function OverflowMenu({ tabs, onSelect }: OverflowMenuProps): ReactElement | null {
  const t = useAdminText();
  if (tabs.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        className='btn btn-ghost btn-xs btn-square shrink-0'
        aria-label={t('tabbar.overflow')}
        data-testid='admin-tab-overflow'
      >
        <ChevronDown size={14} />
      </MenuTrigger>
      <MenuContent align='end' className={`${MENU_CONTENT_CLASS} max-h-72 w-56 overflow-y-auto`}>
        {tabs.map(tab => (
          <MenuItem
            key={tab.key}
            value={tab.key}
            className={MENU_ITEM_CLASS}
            render={<a href={tab.url} onClick={event => interceptNavigation(event, () => onSelect(tab.key))} />}
          >
            {tab.title}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

/**
 * 页签栏：多页签、固定、拖拽 / 键盘排序、右键菜单、中键关闭、滚轮横向滚动；
 * 切换页面时自动滚到当前页签，放不下的页签收进最后的「更多页签」菜单。
 * @returns 页签栏元素；偏好关闭或还没有页签时为空。
 */
export function Tabbar(): ReactElement | null {
  const shell = useAdminShell();
  const t = useAdminText();
  const layout = useAdminStore(shell.layout);
  const { tabbar } = useAdminStore(shell.preferences);
  const { tabs, activeKey } = useAdminStore(shell.tabs);
  const menu = useAdminStore(shell.menu);
  const [anchor, setAnchor] = useState<TabMenuAnchor | null>(null);
  const [hiddenKeys, setHiddenKeys] = useState<readonly string[]>([]);
  const overflow = useRef<TabbarOverflow | null>(null);
  const bindScroller = useCallback(
    (list: HTMLUListElement | null) => {
      if (!list) return undefined;
      const unbindDrag = bindTabbarDrag(list, shell.tabs, shell.preferences);
      const binding = bindTabbarOverflow(list, shell.tabs, setHiddenKeys);
      overflow.current = binding;
      return () => {
        overflow.current = null;
        binding.dispose();
        unbindDrag();
      };
    },
    [shell]
  );
  const closeMenu = useCallback(() => setAnchor(null), []);

  if (!layout.showTabbar || tabs.length === 0) return null;

  const move = (key: string, toIndex: number): void => shell.tabs.reorder(key, toIndex);
  const openMenu = (key: string, x: number, y: number): void => setAnchor({ key, x, y });
  // 被点的页签可能正是当前页签（被用户滚出了视口），此时切换页面没有任何变化，只能直接把它滚回来
  const selectHidden = (key: string): void => {
    shell.activateTab(key);
    overflow.current?.reveal(key);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLAnchorElement>, key: string, index: number): void => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      openMenu(key, box.left, box.bottom);
    } else if (tabbar.draggable && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      move(key, index + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  };

  const onAuxClick = (event: MouseEvent, key: string, pinned: boolean): void => {
    if (event.button === 1 && tabbar.middleClickToClose && !pinned) {
      event.preventDefault();
      shell.closeTab(key);
    }
  };

  const onWheel = (event: WheelEvent<HTMLUListElement>): void => {
    if (tabbar.wheelable) event.currentTarget.scrollBy?.({ left: event.deltaY });
  };

  return (
    <nav
      className='admin-tabbar'
      data-style={tabbar.styleType}
      aria-label={t('tabbar.label')}
      data-testid='admin-tabbar'
    >
      <ul ref={bindScroller} className='admin-tabbar-scroll' onWheel={onWheel}>
        {tabs.map((tab, index) => {
          const active = tab.key === activeKey;
          const icon = findMenuPath(menu, tab.url).at(-1)?.icon;
          return (
            <li
              key={tab.key}
              className='admin-tab'
              data-active={active}
              data-pinned={tab.pinned}
              data-testid='admin-tab'
              draggable={tabbar.draggable}
              onContextMenu={event => {
                event.preventDefault();
                openMenu(tab.key, event.clientX, event.clientY);
              }}
              onMouseDown={event => event.button === 1 && tabbar.middleClickToClose && event.preventDefault()}
              onAuxClick={event => onAuxClick(event, tab.key, tab.pinned)}
            >
              <a
                className='admin-tab-title'
                href={tab.url}
                aria-current={active ? 'page' : undefined}
                title={tab.title}
                onClick={event => interceptNavigation(event, () => shell.activateTab(tab.key))}
                onKeyDown={event => onKeyDown(event, tab.key, index)}
              >
                {tab.pinned && <Pin size={12} aria-hidden='true' />}
                {tabbar.showIcon && icon}
                <span>{tab.title}</span>
              </a>
              {!tab.pinned && (
                <Button
                  type='button'
                  className='admin-tab-close'
                  aria-label={`${t('tabbar.close')}：${tab.title}`}
                  data-testid='admin-tab-close'
                  onClick={() => shell.closeTab(tab.key)}
                >
                  <X size={12} />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <OverflowMenu tabs={tabs.filter(tab => hiddenKeys.includes(tab.key))} onSelect={selectHidden} />
      {anchor && <TabContextMenu anchor={anchor} onClose={closeMenu} />}
    </nav>
  );
}

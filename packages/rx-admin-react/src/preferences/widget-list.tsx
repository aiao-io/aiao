import {
  bindSortableList,
  moveHiddenWidget,
  moveVisibleWidget,
  moveWidgetToHidden,
  moveWidgetToVisible,
  toggleWidgetHidden,
  visibleWidgets,
  type AdminPreferences,
  type WidgetKey
} from '@aiao/rx-admin';
import { Button } from '@ui-sdk/react/button';
import { Eye, EyeOff, GripVertical } from 'lucide-react';
import { useCallback, useRef, type ReactElement, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';

/**
 * 部件列表接收放下的区域：偏好抽屉的滚动容器 `.admin-drawer-body`。
 * 指针停在抽屉顶边或底边附近时浏览器会自动滚动抽屉，列表连同部件区从静止的指针下移走；
 * 滚动容器自己不随之移动，自动滚动能带到指针下的位置都在它里面，在那里放手照常提交（落点按指针相对列表的位置夹到最前或最后）。
 * @param list - 可见或已隐藏的部件列表。
 * @returns 抽屉的滚动容器。
 * @throws 列表不在 `.admin-drawer-body` 里：部件列表只渲染在偏好抽屉的页签面板里，找不到说明渲染位置错了，不退回更窄的区域。
 */
function drawerBody(list: HTMLElement): HTMLElement {
  const body = list.closest<HTMLElement>('.admin-drawer-body');
  if (body === null) throw new Error('部件列表必须渲染在偏好抽屉的 .admin-drawer-body 里');
  return body;
}

/**
 * 顶栏部件的顺序与显隐：拖动（与页签栏同样的占位与让位动画）或上下方向键调整顺序，眼睛按钮切换显隐；
 * 把一行拖到「已隐藏」列表上放下即隐藏，把隐藏的行拖回可见列表放下即显示（设置入口与登记为不可隐藏的自定义部件不可隐藏）。
 * @returns 列表元素。
 */
export function WidgetList(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const { widget } = useAdminStore(shell.preferences);
  const visible = visibleWidgets(widget);
  const hidden = widget.order.filter(key => widget.hidden.includes(key));
  const { pinned } = shell.widgetCatalog;
  const visibleList = useRef<HTMLUListElement | null>(null);
  const hiddenList = useRef<HTMLUListElement | null>(null);

  const setWidget = useCallback(
    (next: AdminPreferences['widget']): void => shell.preferences.setPath('widget', next),
    [shell]
  );
  const reorderVisible = useCallback(
    (from: number, to: number): void =>
      shell.preferences.setPath('widget.order', moveVisibleWidget(shell.preferences.value.widget, from, to)),
    [shell]
  );
  const reorderHidden = useCallback(
    (from: number, to: number): void =>
      shell.preferences.setPath('widget.order', moveHiddenWidget(shell.preferences.value.widget, from, to)),
    [shell]
  );

  // 可见列表：行内拖动排序，拖到「已隐藏」列表上放下即隐藏（不可隐藏的部件不接收）
  const bindVisible = useCallback(
    (list: HTMLUListElement): (() => void) =>
      bindSortableList(list, {
        itemSelector: '.admin-widget-row',
        axis: 'y',
        zone: drawerBody(list),
        enabled: () => true,
        keys: () => visibleWidgets(shell.preferences.value.widget),
        onReorder: ({ from, to }) => reorderVisible(from, to),
        sink: {
          list: () => hiddenList.current,
          itemSelector: '.admin-widget-row:not(.admin-widget-empty)',
          accept: key => !pinned.includes(key),
          onTransfer: (key, index) => setWidget(moveWidgetToHidden(shell.preferences.value.widget, key, index))
        },
        watch: cancel => shell.preferences.subscribe(() => cancel())
      }),
    [shell, reorderVisible, setWidget, pinned]
  );
  // 已隐藏列表：行内拖动排序，拖回可见列表上放下即显示
  const bindHidden = useCallback(
    (list: HTMLUListElement): (() => void) =>
      bindSortableList(list, {
        itemSelector: '.admin-widget-row',
        axis: 'y',
        zone: drawerBody(list),
        enabled: () => true,
        keys: () =>
          shell.preferences.value.widget.order.filter(key => shell.preferences.value.widget.hidden.includes(key)),
        onReorder: ({ from, to }) => reorderHidden(from, to),
        sink: {
          list: () => visibleList.current,
          onTransfer: (key, index) => setWidget(moveWidgetToVisible(shell.preferences.value.widget, key, index))
        },
        watch: cancel => shell.preferences.subscribe(() => cancel())
      }),
    [shell, reorderHidden, setWidget]
  );
  const bindVisibleList = useCallback(
    (list: HTMLUListElement | null): (() => void) | undefined => {
      visibleList.current = list;
      return list ? bindVisible(list) : undefined;
    },
    [bindVisible]
  );
  const bindHiddenList = useCallback(
    (list: HTMLUListElement | null): (() => void) | undefined => {
      hiddenList.current = list;
      return list ? bindHidden(list) : undefined;
    },
    [bindHidden]
  );

  const toggle = (key: WidgetKey): void =>
    shell.preferences.setPath('widget.hidden', toggleWidgetHidden(widget.hidden, key, pinned));
  const pinnedTitle = (key: WidgetKey): string | undefined =>
    pinned.includes(key) ? t(key === 'preferences' ? 'prefs.widgets.pinned' : 'prefs.widgets.pinnedItem') : undefined;

  const onKeyDown = (event: ReactKeyboardEvent<HTMLLIElement>, key: WidgetKey, inHidden: boolean): void => {
    const delta =
      event.key === 'ArrowUp' ? -1
      : event.key === 'ArrowDown' ? 1
      : 0;
    if (delta === 0 || event.target !== event.currentTarget) return;
    event.preventDefault();
    // 下标按按键那一刻的偏好取，不用渲染时捕获的：连按时上一次重排可能还没渲染完
    const keys =
      inHidden ?
        shell.preferences.value.widget.order.filter(item => shell.preferences.value.widget.hidden.includes(item))
      : visibleWidgets(shell.preferences.value.widget);
    const index = keys.indexOf(key);
    (inHidden ? reorderHidden : reorderVisible)(index, index + delta);
    requestAnimationFrame(() => document.getElementById(`prefs-widget-${key}`)?.focus());
  };

  return (
    <div data-testid='pref-widgets'>
      <ul ref={bindVisibleList} className='admin-widget-list' aria-label={t('prefs.widgets.visible')}>
        {visible.map(key => {
          const { label } = shell.widgetInfo(key);
          return (
            <li
              key={key}
              id={`prefs-widget-${key}`}
              className='admin-widget-row'
              tabIndex={0}
              draggable
              data-testid={`pref-widget-${key}`}
              onKeyDown={event => onKeyDown(event, key, false)}
            >
              <GripVertical size={16} className='admin-widget-handle' aria-hidden='true' />
              <span className='grow'>{label}</span>
              <Button
                type='button'
                className='btn btn-ghost btn-xs btn-square'
                aria-label={`${t('prefs.widgets.hide')}：${label}`}
                disabled={pinned.includes(key)}
                title={pinnedTitle(key)}
                data-testid={`pref-widget-toggle-${key}`}
                onClick={() => toggle(key)}
              >
                <Eye size={14} />
              </Button>
            </li>
          );
        })}
      </ul>
      <p className='admin-row-hint mt-3 mb-1'>{t('prefs.widgets.hidden')}</p>
      <ul ref={bindHiddenList} className='admin-widget-list' aria-label={t('prefs.widgets.hidden')}>
        {hidden.length === 0 ?
          <li className='admin-widget-row admin-widget-empty' aria-hidden='true'>
            {t('prefs.widgets.hiddenEmpty')}
          </li>
        : hidden.map(key => {
            const { label } = shell.widgetInfo(key);
            return (
              <li
                key={key}
                id={`prefs-widget-${key}`}
                className='admin-widget-row'
                tabIndex={0}
                draggable
                data-testid={`pref-widget-${key}`}
                onKeyDown={event => onKeyDown(event, key, true)}
              >
                <GripVertical size={16} className='admin-widget-handle' aria-hidden='true' />
                <span className='grow line-through opacity-60'>{label}</span>
                <Button
                  type='button'
                  className='btn btn-ghost btn-xs btn-square'
                  aria-label={`${t('prefs.widgets.show')}：${label}`}
                  data-testid={`pref-widget-toggle-${key}`}
                  onClick={() => toggle(key)}
                >
                  <EyeOff size={14} />
                </Button>
              </li>
            );
          })
        }
      </ul>
    </div>
  );
}

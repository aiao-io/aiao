import { isBuiltinWidget, type BuiltinWidgetKey, type WidgetKey } from '@aiao/rxdb-admin';
import { Button } from '@ui-sdk/react/button';
import {
  LockKeyhole,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Palette,
  RotateCw,
  Search,
  Settings2,
  Sun
} from 'lucide-react';
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { LanguageWidget, TimezoneWidget } from './menu-widgets.js';

function IconButton({
  label,
  testId,
  pressed,
  expanded,
  disabled,
  onClick,
  children
}: {
  label: string;
  testId: string;
  pressed?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactElement;
}): ReactElement {
  return (
    <Button
      type='button'
      className='btn btn-ghost btn-sm btn-square'
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function SearchWidget(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const shortcut = useAdminStore(shell.shortcuts.list).find(info => info.id === 'palette');
  // 可访问名称必须包含按钮上可见的全部文字（含键帽），否则语音控制用户喊不出按钮名（WCAG 2.5.3）
  const keys = shortcut?.enabled ? shortcut.keys : [];
  return (
    <Button
      type='button'
      className='btn btn-ghost btn-sm admin-search-trigger'
      aria-label={[t('widget.search'), ...keys].join(' ')}
      aria-haspopup='dialog'
      data-testid='admin-widget-search'
      onClick={() => shell.palette.open()}
    >
      <Search size={16} />
      <span className='admin-search-label'>{t('widget.search')}</span>
      {keys.length > 0 && (
        <span className='ms-auto flex gap-0.5'>
          {' '}
          {keys.map((key, index) => (
            <Fragment key={key}>
              {index > 0 ? ' ' : null}
              <kbd className='kbd kbd-sm'>{key}</kbd>
            </Fragment>
          ))}
        </span>
      )}
    </Button>
  );
}

function ThemeWidget(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const { theme } = useAdminStore(shell.preferences);
  const isDark = useAdminStore(shell.theme.isDark);
  const Icon =
    theme.name === 'system' ? Monitor
    : theme.name === 'light' ? Sun
    : theme.name === 'dark' ? Moon
    : isDark ? Moon
    : Palette;
  return (
    <IconButton
      label={`${t('widget.theme')}：${shell.theme.label(theme.name)}`}
      testId='admin-widget-theme'
      onClick={() => shell.theme.cycle()}
    >
      <Icon size={18} />
    </IconButton>
  );
}

function FullscreenWidget(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const fullscreen = useAdminStore(shell.fullscreen.isFullscreen);
  const unsupported = useAdminStore(shell.fullscreen.unsupported);
  return (
    <IconButton
      label={
        unsupported ? t('widget.fullscreenUnsupported')
        : fullscreen ?
          t('widget.exitFullscreen')
        : t('widget.fullscreen')
      }
      testId='admin-widget-fullscreen'
      pressed={fullscreen}
      disabled={unsupported}
      onClick={() => void shell.fullscreen.toggle()}
    >
      {fullscreen ?
        <Minimize2 size={18} />
      : <Maximize2 size={18} />}
    </IconButton>
  );
}

function renderBuiltin(key: BuiltinWidgetKey): ReactElement {
  switch (key) {
    case 'search':
      return <SearchWidget />;
    case 'theme':
      return <ThemeWidget />;
    case 'language':
      return <LanguageWidget />;
    case 'timezone':
      return <TimezoneWidget />;
    case 'fullscreen':
      return <FullscreenWidget />;
    case 'refresh':
      return <RefreshWidget />;
    case 'lock':
      return <LockWidget />;
    case 'preferences':
      return <PreferencesWidget />;
  }
}

function RefreshWidget(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  return (
    <IconButton label={t('widget.refresh')} testId='admin-widget-refresh' onClick={() => shell.ui.refresh()}>
      <RotateCw size={18} />
    </IconButton>
  );
}

function LockWidget(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  return (
    <IconButton label={t('widget.lock')} testId='admin-widget-lock' onClick={() => shell.lock.lock()}>
      <LockKeyhole size={18} />
    </IconButton>
  );
}

function PreferencesWidget(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const { preferencesOpen } = useAdminStore(shell.ui);
  return (
    <IconButton
      label={t('widget.preferences')}
      testId='admin-widget-preferences'
      expanded={preferencesOpen}
      onClick={() => shell.ui.setPreferencesOpen(!preferencesOpen)}
    >
      <Settings2 size={18} />
    </IconButton>
  );
}

/** {@link HeaderWidgets} 的属性。 */
export interface HeaderWidgetsProps {
  /** 已移到其他区域的部件。 */
  readonly hidden?: readonly WidgetKey[];
  /** 渲染应用登记的自定义部件（`AdminShellOptions.widgets`）；没有渲染入口或返回空时该部件不显示内容。 */
  readonly renderWidget?: (key: WidgetKey) => ReactNode;
}

/**
 * 顶栏部件区：按偏好的顺序与显隐渲染内置部件与应用登记的自定义部件。
 * @param props - 已移到其他区域的部件与自定义部件的渲染入口。
 * @returns 部件容器。
 */
export function HeaderWidgets({ hidden, renderWidget }: HeaderWidgetsProps = {}): ReactElement {
  const shell = useAdminShell();
  const keys = useAdminStore(shell.widgets);
  return (
    <div className='admin-widgets' data-testid='admin-widgets'>
      {keys
        .filter(key => !hidden?.includes(key))
        .map(key => (
          <span key={key} className='admin-widget' data-widget={key}>
            {isBuiltinWidget(key) ? renderBuiltin(key) : renderWidget?.(key)}
          </span>
        ))}
    </div>
  );
}

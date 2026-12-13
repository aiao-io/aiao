import { bindDockedPanel, type DrawerRow, type PreferenceTab } from '@aiao/rxdb-admin';
import { Button } from '@ui-sdk/react/button';
import { Drawer, DrawerBackdrop, DrawerContent } from '@ui-sdk/react/drawer';
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/react/tabs';
import { Textarea } from '@ui-sdk/react/textarea';
import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import { RowControl, STACKED_KINDS } from './controls.js';

function Row({ row }: { row: DrawerRow }): ReactElement {
  const stacked = STACKED_KINDS.has(row.control.kind);
  const labelled = row.control.kind !== 'widgets' && row.control.kind !== 'shortcuts';
  return (
    <div className='admin-row' data-disabled={!row.enabled} data-stacked={stacked} data-testid={`pref-row-${row.path}`}>
      <div>
        {labelled && (
          <label className={row.labelHidden ? 'admin-sr-only' : 'admin-row-label'} htmlFor={`prefs-${row.id}`}>
            {row.label}
          </label>
        )}
        {row.hint && <p className='admin-row-hint'>{row.hint}</p>}
      </div>
      <RowControl row={row} />
    </div>
  );
}

function ImportPanel({ onDone }: { onDone: () => void }): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const [text, setText] = useState('');
  const [error, setError] = useState(false);
  return (
    <div className='flex flex-col gap-2' data-testid='pref-import-panel'>
      <Textarea
        className='textarea textarea-sm h-28 w-full font-mono'
        value={text}
        placeholder={t('prefs.import.placeholder')}
        aria-label={t('prefs.import')}
        data-testid='pref-import-text'
        onChange={event => {
          setText(event.target.value);
          setError(false);
        }}
      />
      {error && (
        <p role='alert' className='text-error text-sm'>
          {t('prefs.import.invalid')}
        </p>
      )}
      <div className='flex justify-end gap-2'>
        <Button type='button' className='btn btn-ghost btn-sm' onClick={onDone}>
          {t('prefs.import.cancel')}
        </Button>
        <Button
          type='button'
          className='btn btn-primary btn-sm'
          data-testid='pref-import-apply'
          onClick={() => (shell.preferences.importJson(text).ok ? onDone() : setError(true))}
        >
          {t('prefs.import.apply')}
        </Button>
      </div>
    </div>
  );
}

/**
 * 模态抽屉：移动端宽度下覆盖在页面上，由 ui-sdk 抽屉呈现：页面其余部分惰化、焦点陷在抽屉里，Esc、点击背景与关闭按钮都回写关闭状态。
 * @param props - 打开状态、关闭动作与内容。
 * @returns 抽屉元素；关闭时不渲染内容。
 */
function ModalDrawer({
  open,
  close,
  children
}: {
  open: boolean;
  close: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <Drawer open={open} side='end' onOpenChange={next => !next && close()}>
      <DrawerBackdrop className='admin-overlay-backdrop' />
      <DrawerContent className='admin-drawer' aria-labelledby='admin-prefs-title' data-testid='admin-preferences'>
        {children}
      </DrawerContent>
    </Drawer>
  );
}

/**
 * 停靠面板：桌面端宽度下作为外壳根下的一列占据右侧空间（界面随之变窄），非模态，页面其余部分保持可操作。
 * 浏览器不替非模态面板管理焦点与 Esc：打开时焦点移到标题，关闭后还给打开前聚焦的元素；焦点在面板里（或已丢失）按 Esc 关闭。
 * @param props - 关闭动作（须是稳定引用）、标题元素与内容。
 * @returns 面板元素。
 */
function DockedPanel({
  close,
  title,
  children
}: {
  close: () => void;
  title: RefObject<HTMLElement | null>;
  children: ReactNode;
}): ReactElement {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const panel = ref.current;
    const heading = title.current;
    return panel && heading ? bindDockedPanel(panel, { focusTarget: heading, onEscape: close }) : undefined;
  }, [title, close]);
  return (
    <aside ref={ref} className='admin-prefs-panel' aria-labelledby='admin-prefs-title' data-testid='admin-preferences'>
      <div className='admin-prefs-inner'>{children}</div>
    </aside>
  );
}

/**
 * 偏好面板：由 schema 驱动的五个页签，页脚提供重置 / 复制 / 导入配置。
 *
 * @remarks
 * 桌面端宽度下停靠在右侧，占据一列、界面随之变窄，这样调整顶栏部件等设置时能实时看到页面上的变化；
 * 移动端宽度下仍是覆盖在页面上的原生模态抽屉。所在页签、导入状态在关闭再打开、以及跨过断点切换呈现方式时保留。
 * @returns 面板元素；桌面端关闭时为空。
 */
export function PreferencesDrawer(): ReactElement | null {
  const shell = useAdminShell();
  const t = useAdminText();
  const ui = useAdminStore(shell.ui);
  const mobile = useAdminStore(shell.isMobile);
  const tabs = useAdminStore(shell.drawer);
  const hasDiff = useAdminStore(shell.preferences.hasDiff);
  const [active, setActive] = useState<PreferenceTab>('appearance');
  const [importing, setImporting] = useState(false);
  const [copyState, setCopyState] = useState<'copy' | 'copied' | 'copyFailed'>('copy');
  const title = useRef<HTMLHeadingElement>(null);
  const close = useCallback((): void => shell.ui.setPreferencesOpen(false), [shell]);
  const current = tabs.find(tab => tab.id === active) ?? tabs[0];

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(shell.preferences.exportJson());
      setCopyState('copied');
    } catch {
      setCopyState('copyFailed');
    }
    setTimeout(() => setCopyState('copy'), 1500);
  };

  const panel = (
    <>
      <header className='flex items-center justify-between px-5 pt-4'>
        <h2 ref={title} id='admin-prefs-title' className='text-lg font-semibold' tabIndex={-1}>
          {t('prefs.title')}
        </h2>
        <Button
          type='button'
          className='btn btn-ghost btn-sm btn-square'
          aria-label={t('prefs.close')}
          data-testid='pref-close'
          onClick={close}
        >
          <X size={16} />
        </Button>
      </header>
      <Tabs
        className='contents'
        value={current?.id ?? null}
        onValueChange={value => value !== null && setActive(value as PreferenceTab)}
      >
        <TabsList className='tabs tabs-border admin-drawer-tabs px-5' aria-label={t('prefs.title')}>
          {tabs.map(tab => (
            <TabsTab
              key={tab.id}
              value={tab.id}
              className={state => (state.selected ? 'tab tab-active' : 'tab')}
              data-testid={`pref-tab-${tab.id}`}
            >
              {tab.label}
            </TabsTab>
          ))}
        </TabsList>
        {tabs.map(tab => (
          <TabsPanel key={tab.id} value={tab.id} className='admin-drawer-body'>
            {tab.sections.length === 0 && <p className='text-sm opacity-60'>{t('prefs.empty.extension')}</p>}
            {tab.sections.map(section => (
              <section key={section.id} className='admin-section' aria-labelledby={`prefs-section-${section.id}`}>
                <h3 id={`prefs-section-${section.id}`} className='admin-section-title'>
                  {section.title}
                </h3>
                {section.rows.map(row => (
                  <Row key={row.id} row={row} />
                ))}
              </section>
            ))}
          </TabsPanel>
        ))}
      </Tabs>
      <footer className='admin-drawer-footer'>
        {importing ?
          <ImportPanel onDone={() => setImporting(false)} />
        : <>
            <Button
              type='button'
              className='btn btn-ghost btn-sm'
              data-testid='pref-reset'
              onClick={() => shell.preferences.reset()}
            >
              {t('prefs.reset')}
              {hasDiff && <span className='admin-reset-dot' aria-hidden='true' data-testid='pref-reset-dot' />}
            </Button>
            <span className='flex gap-1'>
              <Button
                type='button'
                className='btn btn-ghost btn-sm'
                data-testid='pref-import'
                onClick={() => setImporting(true)}
              >
                {t('prefs.import')}
              </Button>
              <Button
                type='button'
                className='btn btn-ghost btn-sm'
                data-testid='pref-copy'
                onClick={() => void copy()}
              >
                {t(`prefs.${copyState}`)}
              </Button>
            </span>
          </>
        }
      </footer>
    </>
  );

  if (mobile)
    return (
      <ModalDrawer open={ui.preferencesOpen} close={close}>
        {ui.preferencesOpen && panel}
      </ModalDrawer>
    );
  return ui.preferencesOpen ?
      <DockedPanel close={close} title={title}>
        {panel}
      </DockedPanel>
    : null;
}

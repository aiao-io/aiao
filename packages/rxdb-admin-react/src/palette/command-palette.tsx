import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList
} from '@ui-sdk/react/command';
import { Dialog, DialogBackdrop, DialogContent } from '@ui-sdk/react/dialog';
import { Search } from 'lucide-react';
import { type ReactElement, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';

/** 条目在面板里的取值：分组标识加条目标识，同一条目出现在两个分组时也不重复。 */
const entryValue = (groupId: string, itemId: string): string => `${groupId}:${itemId}`;

/**
 * 命令面板：聚合菜单、命令与应用注册的来源（如全文搜索），键盘上下选择、回车执行。
 *
 * @remarks
 * ui-sdk 模态对话框承载 Command：输入框是 combobox、结果是 listbox，高亮、`aria-activedescendant`、方向键循环与输入法组合保护由
 * Command 负责。查询、过滤、分组、最近使用与异步来源仍由面板模型（`shell.palette`）负责，所以 Command 关闭自己的过滤
 * （`filter={false}`），查询文字经 `query` / `onQueryChange` 与模型同步，执行时按条目取值找回它在模型里的序号。
 * @returns 面板元素；关闭时不渲染内容。
 */
export function CommandPalette(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const state = useAdminStore(shell.palette);
  const close = (): void => shell.palette.close();
  const indexByValue = new Map(
    state.groups.flatMap(group => group.entries.map(entry => [entryValue(group.id, entry.item.id), entry.index]))
  );

  // Command 的 Esc 先清空查询、再返回上一页；面板要的是 Esc 直接关闭
  const onKeyDownCapture = (event: ReactKeyboardEvent): void => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  };

  return (
    <Dialog open={state.open} onOpenChange={open => !open && close()}>
      <DialogBackdrop className='admin-overlay-backdrop' />
      <DialogContent className='admin-palette' aria-label={t('widget.search')} data-testid='admin-palette'>
        <Command
          filter={false}
          loop
          query={state.query}
          onQueryChange={query => shell.palette.setQuery(query)}
          onAction={value => {
            const index = indexByValue.get(value);
            if (index !== undefined) void shell.palette.select(index);
          }}
          onKeyDownCapture={onKeyDownCapture}
        >
          <div className='admin-palette-input'>
            <Search size={18} aria-hidden='true' />
            <CommandInput
              autoComplete='off'
              placeholder={t('palette.placeholder')}
              aria-label={t('palette.placeholder')}
              data-testid='admin-palette-input'
            />
          </div>
          <CommandList className='admin-palette-list' aria-label={t('widget.search')}>
            {state.groups.map(group => (
              <CommandGroup key={group.id} aria-label={group.labelKey ? t(group.labelKey) : group.label}>
                <CommandGroupLabel className='admin-palette-group' aria-hidden='true'>
                  {group.labelKey ? t(group.labelKey) : group.label}
                </CommandGroupLabel>
                {group.entries.map(entry => (
                  <CommandItem
                    key={entryValue(group.id, entry.item.id)}
                    value={entryValue(group.id, entry.item.id)}
                    className='admin-palette-item'
                    data-testid='admin-palette-option'
                  >
                    {entry.item.icon as ReactElement}
                    <span>
                      {entry.segments.map((segment, index) =>
                        segment.match ?
                          <mark key={index}>{segment.text}</mark>
                        : <span key={index}>{segment.text}</span>
                      )}
                    </span>
                    {entry.item.sublabel && <span className='admin-palette-sub'>{entry.item.sublabel}</span>}
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
          {state.total === 0 && !state.loading && state.mode === 'results' && (
            <p className='admin-palette-empty' role='status'>
              {t('palette.empty')}
            </p>
          )}
          {state.loading && (
            <p className='admin-palette-empty' role='status'>
              {t('palette.loading')}
            </p>
          )}
          {state.failed.length > 0 && (
            <p className='admin-palette-empty text-warning' role='status'>
              {t('palette.failed')}
            </p>
          )}
          <div className='admin-palette-footer' aria-hidden='true'>
            <span>
              <kbd className='kbd kbd-xs'>↑</kbd> <kbd className='kbd kbd-xs'>↓</kbd> {t('palette.hint.navigate')}
            </span>
            <span>
              <kbd className='kbd kbd-xs'>↵</kbd> {t('palette.hint.open')}
            </span>
            <span>
              <kbd className='kbd kbd-xs'>Esc</kbd> {t('palette.hint.close')}
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}

import type { PaletteEntry, PaletteGroup } from '@aiao/rxdb-admin';
import { DOCUMENT } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, inject } from '@angular/core';
import { LucideDynamicIcon, LucideSearch } from '@lucide/angular';
import {
  Command,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList
} from '@ui-sdk/angular/command';
import { Dialog, DialogBackdrop, DialogContent } from '@ui-sdk/angular/dialog';
import { injectAdminShell, injectAdminStore, injectAdminText, type AdminIcon } from '../context';

/**
 * 命令面板：聚合菜单、命令与应用注册的来源（如全文搜索），键盘上下选择、回车执行。
 *
 * ui-sdk 模态对话框承载 Command：输入框是 combobox、结果是 listbox，高亮、`aria-activedescendant`、方向键循环与输入法组合保护由
 * Command 负责。查询、过滤、分组、最近使用与异步来源仍由面板模型（`shell.palette`）负责，所以 Command 关闭自己的过滤
 * （`[filter]="false"`），查询文字经 `[query]` / `(queryChange)` 与模型同步，执行时按条目取值找回它在模型里的序号。
 */
@Component({
  selector: 'rxdb-admin-command-palette',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Command,
    CommandGroup,
    CommandGroupLabel,
    CommandInput,
    CommandItem,
    CommandList,
    Dialog,
    DialogBackdrop,
    DialogContent,
    LucideDynamicIcon
  ],
  host: { style: 'display: contents' },
  templateUrl: './command-palette.component.html'
})
export class AdminCommandPaletteComponent {
  readonly #indexByValue = computed(
    () =>
      new Map(
        this.state().groups.flatMap(group =>
          group.entries.map(entry => [this.entryValue(group.id, entry.item.id), entry.index] as const)
        )
      )
  );

  protected readonly shell = injectAdminShell();
  protected readonly t = injectAdminText();
  protected readonly state = injectAdminStore(this.shell.palette);
  protected readonly Search = LucideSearch;

  constructor() {
    // Command 的 Esc 先清空查询、再返回上一页；面板要的是 Esc 直接关闭：在文档的捕获阶段先于 Command 处理
    // （ui-sdk 对话框把内容放到顶层，不在本组件宿主之内，所以按事件目标是否落在面板里判断）
    const document = inject(DOCUMENT);
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (!(event.target instanceof Element) || !event.target.closest('[data-testid="admin-palette"]')) return;
      event.preventDefault();
      event.stopPropagation();
      this.shell.palette.close();
    };
    afterNextRender(() => document.addEventListener('keydown', onKeyDown, true));
    inject(DestroyRef).onDestroy(() => document.removeEventListener('keydown', onKeyDown, true));
  }

  /** 条目在面板里的取值：分组标识加条目标识，同一条目出现在两个分组时也不重复。 */
  protected entryValue(groupId: string, itemId: string): string {
    return `${groupId}:${itemId}`;
  }

  protected onOpenChange(event: { value: boolean }): void {
    if (!event.value) this.shell.palette.close();
  }

  protected onQuery(query: string): void {
    this.shell.palette.setQuery(query);
  }

  protected onAction(value: string): void {
    const index = this.#indexByValue().get(value);
    if (index !== undefined) void this.shell.palette.select(index);
  }

  protected groupLabel(group: PaletteGroup): string | undefined {
    return group.labelKey ? this.t(group.labelKey) : group.label;
  }

  protected iconOf(entry: PaletteEntry): AdminIcon | undefined {
    return entry.item.icon as AdminIcon | undefined;
  }
}

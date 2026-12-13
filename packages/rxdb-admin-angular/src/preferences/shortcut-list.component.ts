import { ChangeDetectionStrategy, Component } from '@angular/core';
import { Switch, SwitchThumb } from '@ui-sdk/angular/switch';
import { injectAdminShell, injectAdminStore, injectAdminText } from '../context';
import { SWITCH_CLASS, SWITCH_THUMB_CLASS } from '../menu-styles';

/**
 * 已注册快捷键列表：键帽 + 单独启停（总开关关闭时整体禁用）。
 */
@Component({
  selector: 'rxdb-admin-shortcut-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Switch, SwitchThumb],
  host: { style: 'display: contents' },
  templateUrl: './shortcut-list.component.html'
})
export class AdminShortcutListComponent {
  protected readonly shell = injectAdminShell();
  protected readonly t = injectAdminText();
  protected readonly infos = injectAdminStore(this.shell.shortcuts.list);
  protected readonly prefs = injectAdminStore(this.shell.preferences);
  protected readonly switchClass = SWITCH_CLASS;
  protected readonly switchThumbClass = SWITCH_THUMB_CLASS;

  protected onToggle(checked: boolean, id: string): void {
    this.shell.shortcuts.setEnabled(id, checked);
  }
}

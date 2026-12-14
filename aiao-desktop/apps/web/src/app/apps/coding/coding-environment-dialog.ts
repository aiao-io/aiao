import { afterNextRender, Component, ElementRef, inject, Injector, output, signal, viewChild } from '@angular/core';

import { useCodingI18n } from '../../i18n/coding-catalog';
import { useTargetCatalog } from '../../i18n/targets-catalog';
import { RemoteTargets, TARGET_CAPABILITIES } from '../../services/remote-targets';
import { FocusTrap } from '../../shared/focus-trap';
import { Icon } from '../../shared/icon';
import { registrationErrorKey, registrationFromForm } from './coding-environment-registration';

/**
 * 「新建环境」对话框（对齐真实 Claude 桌面端）：先选运行位置——使用这台电脑（本机网关）
 * 或登记远程机器（名称 / 系统 / 网关地址），登记成功后新目标立刻出现在环境列表里。
 * 打开时焦点落在「使用这台电脑」，Tab 只在对话框里循环；Escape 在登记表单里退回选择，在选择里关闭对话框。
 */
@Component({
  selector: 'app-coding-environment-dialog',
  imports: [FocusTrap, Icon],
  providers: [RemoteTargets],
  templateUrl: './coding-environment-dialog.html',
  styleUrl: './coding-environment-dialog.scss'
})
export class CodingEnvironmentDialog {
  private readonly injector = inject(Injector);
  private readonly registry = inject(RemoteTargets);
  private readonly targetName = viewChild<ElementRef<HTMLInputElement>>('targetName');
  private readonly localOption = viewChild<ElementRef<HTMLButtonElement>>('localOption');

  protected readonly coding = useCodingI18n();
  protected readonly i18n = useTargetCatalog();
  protected readonly capKeys = {
    coding: 'targets.coding',
    terminal: 'targets.terminal',
    overlay: 'targets.overlay',
    files: 'targets.files'
  } satisfies Record<(typeof TARGET_CAPABILITIES)[number], string>;
  protected readonly capabilities = TARGET_CAPABILITIES;
  protected readonly adding = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');

  /** 用户关闭对话框（关闭按钮、取消、登记成功后）。 */
  readonly back = output<void>();
  /** 用户选择「使用这台电脑」。 */
  readonly localChosen = output<void>();

  protected chooseLocal(): void {
    this.localChosen.emit();
  }

  protected startRegistration(): void {
    this.error.set('');
    this.adding.set(true);
    afterNextRender(() => this.targetName()?.nativeElement.focus(), { injector: this.injector });
  }

  protected cancelRegistration(): void {
    if (this.saving()) return;
    this.error.set('');
    this.adding.set(false);
    afterNextRender(() => this.localOption()?.nativeElement.focus(), { injector: this.injector });
  }

  protected escape(event: Event): void {
    if (event instanceof KeyboardEvent && event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (this.adding()) this.cancelRegistration();
    else this.back.emit();
  }

  protected async register(form: HTMLFormElement): Promise<void> {
    if (this.saving()) return;
    this.saving.set(true);
    this.error.set('');
    try {
      await this.registry.register(registrationFromForm(new FormData(form)));
      this.back.emit();
    } catch (error) {
      this.error.set(registrationErrorKey(error));
    } finally {
      this.saving.set(false);
    }
  }
}

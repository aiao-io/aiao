import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal
} from '@angular/core';
import { LucideDynamicIcon, LucideEye, LucideEyeOff } from '@lucide/angular';
import { Button } from '@ui-sdk/angular/button';
import { Dialog, DialogContent } from '@ui-sdk/angular/dialog';
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/angular/password-input';
import { injectAdminShell, injectAdminStore, injectAdminText } from '../context';

/**
 * 锁屏的时钟：按所选时区与语言格式化，每秒刷新。
 */
@Component({
  selector: 'rxdb-admin-lock-clock',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  template: `<p class="admin-lock-clock" [textContent]="text()"></p>`
})
export class AdminLockClockComponent {
  readonly #shell = injectAdminShell();
  readonly #now = signal(new Date());

  protected readonly text = computed(() => this.#shell.formatDate(this.#now(), { timeStyle: 'medium' }));

  constructor() {
    const destroyRef = inject(DestroyRef);
    // 与 React 的 useEffect 一致：首次渲染之后才启动计时器（服务端渲染不会留下计时器）
    afterNextRender(() => {
      const timer = setInterval(() => this.#now.set(new Date()), 1000);
      destroyRef.onDestroy(() => clearInterval(timer));
    });
  }
}

/**
 * 锁屏表单：未设置密码时先要求设置，已设置则输入密码解锁；忘记密码可二次确认后重置（数据不受影响）。
 */
@Component({
  selector: 'rxdb-admin-lock-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AdminLockClockComponent,
    Button,
    LucideDynamicIcon,
    PasswordInput,
    PasswordInputControl,
    PasswordInputToggle
  ],
  host: { style: 'display: contents' },
  templateUrl: './lock-form.component.html'
})
export class AdminLockFormComponent {
  readonly #shell = injectAdminShell();

  protected readonly Eye = LucideEye;
  protected readonly EyeOff = LucideEyeOff;
  protected readonly t = injectAdminText();
  protected readonly password = signal('');
  protected readonly error = signal<'wrong' | 'unavailable' | null>(null);
  protected readonly confirmingReset = signal(false);

  /** 是否已设置锁屏密码；每次渲染读取，设置 / 重置密码后下一次渲染随之更新。 */
  protected hasPassword(): boolean {
    return this.#shell.lock.hasPassword();
  }

  protected onValue(value: string): void {
    this.password.set(value);
    this.error.set(null);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    void this.#submit();
  }

  protected reset(): void {
    this.#shell.lock.resetPassword();
  }

  async #submit(): Promise<void> {
    const lock = this.#shell.lock;
    const password = this.password();
    try {
      if (lock.hasPassword()) {
        if (!(await lock.unlockWith(password))) this.error.set('wrong');
      } else if (password !== '') {
        await lock.setPassword(password);
      }
    } catch {
      this.error.set('unavailable');
    }
  }
}

/**
 * 锁屏：ui-sdk 模态对话框遮住界面（页面其余部分惰化、焦点陷在对话框里），不可关闭：Esc 与点击背景都无效，只有解锁才收起；
 * 未设置密码时先要求设置，忘记密码可重置（数据不受影响）。未锁定时不渲染内容。
 */
@Component({
  selector: 'rxdb-admin-lock-screen',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminLockFormComponent, Dialog, DialogContent],
  host: { style: 'display: contents' },
  template: `
    <ng-container [dismissible]="false" [open]="locked()" uiDialog>
      <div class="admin-lock" *uiDialogContent [attr.aria-label]="t('lock.title')" data-testid="admin-lock">
        <rxdb-admin-lock-form />
      </div>
    </ng-container>
  `
})
export class AdminLockScreenComponent {
  protected readonly t = injectAdminText();
  protected readonly locked = injectAdminStore(injectAdminShell().lock.locked);
}

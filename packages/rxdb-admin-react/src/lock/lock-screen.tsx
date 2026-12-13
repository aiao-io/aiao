import { Button } from '@ui-sdk/react/button';
import { Dialog, DialogContent } from '@ui-sdk/react/dialog';
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/react/password-input';
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactElement } from 'react';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';

function Clock(): ReactElement {
  const shell = useAdminShell();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <p className='admin-lock-clock'>{shell.formatDate(now, { timeStyle: 'medium' })}</p>;
}

function LockForm(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<'wrong' | 'unavailable' | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const hasPassword = shell.lock.hasPassword();

  const submit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    try {
      if (hasPassword) {
        if (!(await shell.lock.unlockWith(password))) setError('wrong');
      } else if (password !== '') {
        await shell.lock.setPassword(password);
      }
    } catch {
      setError('unavailable');
    }
  };

  return (
    <form className='admin-lock-card' onSubmit={event => void submit(event)}>
      <Clock />
      <p className='text-sm opacity-70'>{hasPassword ? t('lock.enterPassword') : t('lock.setPassword')}</p>
      <PasswordInput
        className='admin-lock-password'
        autoComplete={hasPassword ? 'current-password' : 'new-password'}
        value={password}
        onValueChange={next => {
          setPassword(next);
          setError(null);
        }}
      >
        <PasswordInputControl
          className='input w-full'
          autoFocus
          placeholder={t('lock.placeholder')}
          aria-label={t('lock.placeholder')}
          data-testid='admin-lock-input'
        />
        <PasswordInputToggle
          className='btn btn-ghost btn-xs btn-square'
          aria-label={t('lock.show')}
          render={(props, state) => (
            <button {...props}>
              {state.visible ?
                <EyeOff size={14} aria-hidden='true' />
              : <Eye size={14} aria-hidden='true' />}
            </button>
          )}
        />
      </PasswordInput>
      {error && (
        <p role='alert' className='text-error text-sm' data-testid='admin-lock-error'>
          {error === 'wrong' ? t('lock.wrong') : t('lock.unavailable')}
        </p>
      )}
      <Button type='submit' className='btn btn-primary w-full' data-testid='admin-lock-submit'>
        {hasPassword ? t('lock.unlock') : t('lock.set')}
      </Button>
      {hasPassword &&
        (confirmingReset ?
          <div className='flex flex-col gap-2'>
            <p className='text-xs opacity-70'>{t('lock.forgotConfirm')}</p>
            <Button
              type='button'
              className='btn btn-error btn-sm'
              data-testid='admin-lock-reset-apply'
              onClick={() => shell.lock.resetPassword()}
            >
              {t('lock.forgotApply')}
            </Button>
          </div>
        : <Button
            type='button'
            className='btn btn-ghost btn-sm'
            data-testid='admin-lock-forgot'
            onClick={() => setConfirmingReset(true)}
          >
            {t('lock.forgot')}
          </Button>)}
    </form>
  );
}

/**
 * 锁屏：ui-sdk 模态对话框遮住界面（页面其余部分惰化、焦点陷在对话框里），不可关闭：Esc 与点击背景都无效，只有解锁才收起；
 * 未设置密码时先要求设置，忘记密码可重置（数据不受影响）。
 * @returns 锁屏元素；未锁定时不渲染内容。
 */
export function LockScreen(): ReactElement {
  const shell = useAdminShell();
  const t = useAdminText();
  const locked = useAdminStore(shell.lock.locked);
  return (
    <Dialog open={locked} dismissible={false}>
      <DialogContent className='admin-lock' aria-label={t('lock.title')} data-testid='admin-lock'>
        <LockForm />
      </DialogContent>
    </Dialog>
  );
}

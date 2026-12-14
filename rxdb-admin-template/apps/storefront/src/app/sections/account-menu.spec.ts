import { provideI18n } from '@aiao/rxdb-i18n-angular';
import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { LoginFailure } from '../data/session';
import { createStorefrontI18n } from '../i18n/storefront-i18n';
import type { LogoutLoss } from '../model/logout-guard';
import { Storefront, type StorefrontPhase } from '../storefront';
import { AccountMenu } from './account-menu';

/** 只留账号菜单用到的成员。 */
function fakeStore(loss: LogoutLoss | null) {
  return {
    phase: signal<StorefrontPhase>('ready'),
    account: signal<{ id: string; email: string } | null>({ id: 'u', email: 'shopper@example.test' }),
    loginPrompt: signal<'closed' | 'open' | 'add-to-cart'>('closed'),
    logoutCheck: vi.fn(async () => loss),
    logout: vi.fn(async () => true),
    sendCode: vi.fn(async () => null),
    verify: vi.fn(async (): Promise<LoginFailure | null> => null)
  };
}

async function render(store: ReturnType<typeof fakeStore>, locale = 'zh-CN') {
  TestBed.configureTestingModule({
    providers: [
      provideZonelessChangeDetection(),
      provideI18n(createStorefrontI18n(undefined, locale)),
      { provide: Storefront, useValue: store }
    ]
  });
  const fixture = TestBed.createComponent(AccountMenu);
  await fixture.whenStable();
  return { fixture, element: fixture.nativeElement as HTMLElement };
}

const byTestId = (element: HTMLElement, id: string) => element.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (element: Element | null) => element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
/**
 * 有文字、却用语气色写的元素：浅色主题里语气色在白底上的对比度低于 4.5:1（警示色 1.76:1）。语气只体现在边框、底色与图标上，
 * 装饰图标（`aria-hidden="true"`）不算。
 */
const toneColoredText = (root: Element | null) =>
  [...(root?.querySelectorAll('*') ?? [])]
    .filter(node => [...node.classList].some(name => /^text-(warning|info|success|error)(\/\d+)?$/.test(name)))
    .filter(node => node.getAttribute('aria-hidden') !== 'true' && text(node) !== '')
    .map(node => node.outerHTML);

describe('退出账号（ADMIN-US-285 AC#9、ADMIN-US-286 AC#23）', () => {
  it('没有会丢失的东西：直接退出，不弹确认框', async () => {
    const store = fakeStore(null);
    const { fixture, element } = await render(store);
    byTestId(element, 'sign-out')?.click();
    await vi.waitFor(() => expect(store.logout).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    expect(byTestId(element, 'logout-dialog')).toBeNull();
  });

  it('有同步不上去的修改与待提交的订单：确认框写明各有几项、退出将丢失；取消则留在页面，确认之后才退出', async () => {
    const store = fakeStore({ cartChanges: 2, checkouts: 1, cancels: 0 });
    const { fixture, element } = await render(store);
    byTestId(element, 'sign-out')?.click();
    await vi.waitFor(() => expect(store.logoutCheck).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    const dialog = byTestId(element, 'logout-dialog');
    expect(dialog?.getAttribute('role')).toBe('alertdialog');
    expect(text(byTestId(element, 'logout-cart'))).toBe('2 项购物车修改未同步');
    expect(text(byTestId(element, 'logout-checkouts'))).toBe('1 张待提交的订单');
    expect(byTestId(element, 'logout-cancels')).toBeNull();
    expect(store.logout).not.toHaveBeenCalled();

    byTestId(element, 'logout-cancel')?.click();
    await fixture.whenStable();
    expect(byTestId(element, 'logout-dialog')).toBeNull();
    expect(store.logout).not.toHaveBeenCalled();

    byTestId(element, 'sign-out')?.click();
    await vi.waitFor(() => expect(store.logoutCheck).toHaveBeenCalledTimes(2));
    await fixture.whenStable();
    byTestId(element, 'logout-confirm')?.click();
    await vi.waitFor(() => expect(store.logout).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    expect(byTestId(element, 'logout-dialog')).toBeNull();
  });

  it('没能确认购物车的修改是否都已同步（本机的待推清单读不出来）：照样要确认，写明这一点而不是写 0 项', async () => {
    const store = fakeStore({ cartChanges: null, checkouts: 1, cancels: 0 });
    const { fixture, element } = await render(store);
    byTestId(element, 'sign-out')?.click();
    await vi.waitFor(() => expect(store.logoutCheck).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    expect(byTestId(element, 'logout-dialog')).not.toBeNull();
    expect(text(byTestId(element, 'logout-cart-unknown'))).toBe('没能确认购物车的修改是否都已同步');
    expect(byTestId(element, 'logout-cart')).toBeNull();
    expect(text(byTestId(element, 'logout-checkouts'))).toBe('1 张待提交的订单');
    expect(store.logout).not.toHaveBeenCalled();
  });

  it('英文界面：确认框里的数量按单复数写', async () => {
    const store = fakeStore({ cartChanges: 1, checkouts: 0, cancels: 2 });
    const { fixture, element } = await render(store, 'en-US');
    byTestId(element, 'sign-out')?.click();
    await vi.waitFor(() => expect(store.logoutCheck).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    expect(text(byTestId(element, 'logout-cart'))).toBe('1 cart change is not saved yet');
    expect(text(byTestId(element, 'logout-cancels'))).toBe('2 cancellations are waiting to be sent');
  });

  it('确认框的文字保持正文颜色：「退出将丢失」的警示只体现在边框、底色与图标上，不用对比度不够的警示色写字（AC#9、AC#16）', async () => {
    const store = fakeStore({ cartChanges: 1, checkouts: 0, cancels: 0 });
    const { fixture, element } = await render(store);
    byTestId(element, 'sign-out')?.click();
    await vi.waitFor(() => expect(store.logoutCheck).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    const dialog = byTestId(element, 'logout-dialog');
    expect(toneColoredText(dialog)).toEqual([]);
    expect(text(byTestId(element, 'logout-lost'))).toBe(
      '退出之后这些内容将丢失，此设备上这个账号的购物车与订单也会被删除。'
    );
  });

  it('英文界面：没能确认购物车的修改是否都已同步', async () => {
    const store = fakeStore({ cartChanges: null, checkouts: 0, cancels: 0 });
    const { fixture, element } = await render(store, 'en-US');
    byTestId(element, 'sign-out')?.click();
    await vi.waitFor(() => expect(store.logoutCheck).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    expect(text(byTestId(element, 'logout-cart-unknown'))).toBe('Couldn’t confirm that all cart changes are saved');
    expect(store.logout).not.toHaveBeenCalled();
  });
});

describe('登录框（ADMIN-US-285 AC#16）', () => {
  it('「验证码已发送」与登录失败的原因保持正文颜色：语气只体现在边框、底色与图标上', async () => {
    const store = fakeStore(null);
    store.account.set(null);
    store.loginPrompt.set('open');
    store.verify.mockResolvedValueOnce('invalid');
    const { fixture, element } = await render(store);
    const dialog = byTestId(element, 'login-dialog');
    const email = byTestId(element, 'login-email') as HTMLInputElement;
    email.value = 'shopper@example.test';
    email.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    byTestId(element, 'login-send')?.click();
    await vi.waitFor(() => expect(store.sendCode).toHaveBeenCalledWith('shopper@example.test'));
    await fixture.whenStable();
    expect(toneColoredText(dialog)).toEqual([]);
    expect(text(byTestId(element, 'login-code-sent'))).toBe('验证码已发送，请检查邮箱');

    // 提交登录（测试环境里点提交按钮不会提交表单），服务端答验证码无效
    dialog?.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => expect(store.verify).toHaveBeenCalledTimes(1));
    await fixture.whenStable();
    expect(toneColoredText(dialog)).toEqual([]);
    expect(text(byTestId(element, 'login-error'))).toBe('验证码已过期或无效，请重新获取');
  });
});

import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { mountLogin, redirectTarget } from '@rxdb-admin-template/collaboration/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import LoginPage from './login-page';

vi.mock('../shell/workbench-shell', () => ({
  workbenchShell: {
    i18n: { t: (key: string) => key, changes$: { subscribe: () => () => undefined } }
  }
}));

vi.mock('@rxdb-admin-template/collaboration/auth', () => ({
  mountLogin: vi.fn(() => () => undefined),
  redirectTarget: vi.fn((raw: string | null) => raw ?? '/'),
  carriesInvitation: vi.fn(() => false),
  loginUrl: (target: string) => `/login?redirect=${encodeURIComponent(target)}`
}));

const mockedMountLogin = vi.mocked(mountLogin);
const mockedRedirectTarget = vi.mocked(redirectTarget);

describe('登录页（ADMIN-US-222；外壳之外单独渲染）', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([{ path: 'login', component: LoginPage }])]
    });
  });

  afterEach(() => {
    mockedMountLogin.mockClear();
    mockedRedirectTarget.mockClear();
    TestBed.resetTestingModule();
  });

  it('redirect 参数变化时释放旧挂载、按新目标重建（照 React 的 useEffect [target]）', async () => {
    const harness = await RouterTestingHarness.create('/login?redirect=%2Fa');
    await harness.fixture.whenStable();
    expect(mockedMountLogin).toHaveBeenCalledTimes(1);

    await harness.navigateByUrl('/login?redirect=%2Fb');
    await harness.fixture.whenStable();
    expect(mockedMountLogin).toHaveBeenCalledTimes(2);
    expect(mockedRedirectTarget).toHaveBeenLastCalledWith('/b');
  });

  it('销毁时不抛错：退订按闭包传给 DestroyRef，不裸传订阅的 unsubscribe 方法引用', async () => {
    const harness = await RouterTestingHarness.create('/login?redirect=%2F');
    await harness.fixture.whenStable();
    expect(mockedMountLogin).toHaveBeenCalledTimes(1);
    // 旧实现把 `Subscriber.unsubscribe` 的方法引用直接交给 DestroyRef，销毁时以 `this === undefined` 裸调用，
    // 抛 `Cannot read properties of undefined (reading 'closed')`，整棵视图的销毁因此中断（e2e 里登录表单不再出现）
    expect(() => harness.fixture.destroy()).not.toThrow();
  });
});

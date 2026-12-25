import { describe, expect, it, vi } from 'vitest';
import { followSessionAccount } from './account-follow.js';

class FakeSession extends EventTarget {
  user: { id: string } | null = null;
  become(id: string | null): void {
    this.user = id ? { id } : null;
    this.dispatchEvent(new Event('identity'));
  }
}

function follow(session: FakeSession) {
  const handlers = { signedOut: vi.fn(), switched: vi.fn(), closeTabs: vi.fn() };
  const stop = followSessionAccount(session, handlers);
  return { ...handlers, stop };
}

describe('根组件的换号跟随（ADMIN-US-222 AC#4，ADMIN-US-267：与本页持有的账号比对，不读本机库）', () => {
  it('首屏还没确认身份：确认出账号不算换号，不重新载入、不关页签', () => {
    const session = new FakeSession();
    const handlers = follow(session);
    session.become('alice');
    session.become('alice');
    expect(handlers.switched).not.toHaveBeenCalled();
    expect(handlers.closeTabs).not.toHaveBeenCalled();
    expect(handlers.signedOut).not.toHaveBeenCalled();
  });

  it('别的页面登录了另一个账号：关掉工作台页签并整页重新载入', () => {
    const session = new FakeSession();
    session.user = { id: 'alice' };
    const handlers = follow(session);
    session.become('bob');
    expect(handlers.closeTabs).toHaveBeenCalledOnce();
    expect(handlers.switched).toHaveBeenCalledOnce();
    expect(handlers.signedOut).not.toHaveBeenCalled();
  });

  it('退出账号或会话失效：关掉工作台页签并回到登录页；之后登录另一个账号仍按换号重新载入', () => {
    const session = new FakeSession();
    session.user = { id: 'alice' };
    const handlers = follow(session);
    session.become(null);
    expect(handlers.closeTabs).toHaveBeenCalledOnce();
    expect(handlers.signedOut).toHaveBeenCalledOnce();
    expect(handlers.switched).not.toHaveBeenCalled();
    session.become('bob');
    expect(handlers.switched).toHaveBeenCalledOnce();
  });

  it('停止跟随之后不再响应', () => {
    const session = new FakeSession();
    session.user = { id: 'alice' };
    const handlers = follow(session);
    handlers.stop();
    session.become('bob');
    expect(handlers.switched).not.toHaveBeenCalled();
  });
});

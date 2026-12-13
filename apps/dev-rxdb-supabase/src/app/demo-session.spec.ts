import { RxDB, RXDB_ANONYMOUS_SUBJECT } from '@aiao/rxdb';
import type { SupabaseSessionSnapshot } from '@aiao/rxdb-adapter-supabase/session';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DemoSession } from './demo-session';
import { Toasts } from './toasts';

const mocks = vi.hoisted(() => ({ getPreparedSession: vi.fn(), switchIdentity: vi.fn() }));

vi.mock('./setup_rxdb_wa-sqlite', () => ({ getPreparedSession: mocks.getPreparedSession }));
vi.mock('./identity-switch', () => ({ switchIdentity: mocks.switchIdentity }));

const SCOPE = 'http://localhost:55000';

function setup() {
  const identityChange$ = new Subject<SupabaseSessionSnapshot>();
  mocks.getPreparedSession.mockReturnValue({
    session: { kind: 'visitor', subject: RXDB_ANONYMOUS_SUBJECT, email: null },
    identity: { scope: SCOPE, subject: RXDB_ANONYMOUS_SUBJECT },
    supabase: { identityChange$ },
    databaseName: 'dev-rxdb-supabase-visitor'
  });
  TestBed.configureTestingModule({ providers: [{ provide: RxDB, useValue: {} }] });
  /** 会话层确认出浏览器里的会话换成了另一个身份（本标签页或别的标签页登录、退出） */
  const identityBecomes = (subject: string) =>
    identityChange$.next({
      status: 'signed-in',
      identity: { scope: SCOPE, subject },
      user: { id: subject, email: null, anonymous: false },
      online: true,
      expiresAt: Date.now() + 3_600_000,
      generation: 1
    });
  return { session: TestBed.inject(DemoSession), toasts: TestBed.inject(Toasts), identityBecomes };
}

describe('DemoSession', () => {
  it('切换身份失败：弹一条错误消息，可以再试', async () => {
    mocks.switchIdentity.mockRejectedValue(new Error('邮箱或口令不对'));
    const { session, toasts } = setup();

    await session.switchTo('alice');

    expect(toasts.list()).toEqual([
      expect.objectContaining({ kind: 'error', message: '切换身份失败：邮箱或口令不对' })
    ]);
    expect(session.$switching()).toBe(false);
    // 没登录上：会话还是原来的身份，不提示重新加载
    expect(session.$sessionMoved()).toBe(false);
  });

  it('登录成功、加入租户失败：会话已经换了，切换失败之后照样提示重新加载', async () => {
    const { session, toasts, identityBecomes } = setup();
    mocks.switchIdentity.mockImplementation(async () => {
      // 注册并登录成功（会话换成 alice），随后加入租户失败
      identityBecomes('alice-id');
      throw new Error('加入租户失败');
    });

    await session.switchTo('alice');

    expect(toasts.list()).toEqual([expect.objectContaining({ kind: 'error', message: '切换身份失败：加入租户失败' })]);
    expect(session.$switching()).toBe(false);
    expect(session.$sessionMoved()).toBe(true);
  });

  it('别的标签页换了身份：会话层发来身份变化，本页还开着原来那个身份的库，提示重新加载（US-237 AC#6）', () => {
    const { session, identityBecomes } = setup();
    expect(session.$sessionMoved()).toBe(false);

    identityBecomes('bob-id');

    expect(session.$sessionMoved()).toBe(true);
  });
});

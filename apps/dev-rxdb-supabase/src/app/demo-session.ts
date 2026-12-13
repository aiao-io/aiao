import { RxDB } from '@aiao/rxdb';
import { DestroyRef, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { joinTenant } from './catalog/catalog-remote';
import { currentIdentityChoice, describeIdentity } from './demo-identity';
import { getErrorMessage } from './error-message';
import { switchIdentity } from './identity-switch';
import { getPreparedSession, type PreparedSession } from './setup_rxdb_wa-sqlite';
import { DEMO_ACCOUNTS, signInAnonymousUser, signInDemoAccount, signOutToVisitor } from './supabase-session';
import { Toasts } from './toasts';

/**
 * 本页面打开的是哪个身份的库，以及切换身份。
 *
 * @remarks
 * 本地库在创建 RxDB 时按会话身份定下来（US-035），所以切换身份 = 登录或退出之后重新加载页面，
 * 由启动流程按新的会话打开那个身份自己的库。登录、退出与身份变化都经会话层（US-237），所有标签页共用浏览器里的会话：
 * 别的标签页换了身份，会话层在本页发出同一个身份变化；本页还开着上一个身份的库，同步会被身份守卫拦下（报身份不匹配），这里提示重新加载。
 */
@Injectable({ providedIn: 'root' })
export class DemoSession {
  readonly #document = inject(DOCUMENT);
  readonly #rxdb = inject(RxDB);
  readonly #toasts = inject(Toasts);
  readonly #switching = signal(false);
  readonly #sessionMoved = signal(false);
  /** 会话层最近一次确认的身份；还没有身份变化时就是本页打开的身份 */
  #sessionSubject: string | undefined;

  /** 远端模式的会话；本地模式（没有 Supabase 配置）为 `undefined` */
  readonly prepared: PreparedSession | undefined = getPreparedSession();
  /** 当前身份的名字与说明；本地模式为 `undefined` */
  readonly description = this.prepared && describeIdentity(this.prepared.session);
  /** 当前身份对应切换菜单里的哪一项 */
  readonly currentChoice = this.prepared ? currentIdentityChoice(this.prepared.session) : null;
  /** 匿名用户或账号：数据库角色 authenticated；访客没有会话 */
  readonly signedIn = this.prepared !== undefined && this.prepared.session.kind !== 'visitor';
  /** Todo 走未分区的日志同步，只对登录身份开放（US-225）；访客的 Todo 只存本地 */
  readonly canSyncTodo = this.signedIn;

  /** 正在登录或退出 */
  readonly $switching = this.#switching.asReadonly();
  /** 浏览器里的会话已经换成另一个身份，本页还开着上一个身份的库 */
  readonly $sessionMoved = this.#sessionMoved.asReadonly();

  constructor() {
    const prepared = this.prepared;
    if (!prepared) return;
    this.#sessionSubject = prepared.identity.subject;
    const subscription = prepared.supabase.identityChange$.subscribe(snapshot => {
      this.#sessionSubject = snapshot.identity?.subject;
      // 切换途中的变化由切换自己收尾：成功就重新加载，失败见 switchTo 的 catch
      if (this.#sessionSubject !== prepared.identity.subject && !this.#switching()) this.#sessionMoved.set(true);
    });
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
  }

  /**
   * 切换到菜单里的一个身份：登录或退出，然后重新加载，打开那个身份自己的本地库。
   *
   * @param choice - {@link IDENTITY_CHOICES} 里的 `key`
   */
  async switchTo(choice: string): Promise<void> {
    const prepared = this.prepared;
    if (!prepared || choice === this.currentChoice || this.#switching()) return;
    this.#switching.set(true);
    try {
      await switchIdentity({
        remoteConnected: () => firstValueFrom(this.#rxdb.adapterConnected$('supabase')),
        disconnectRemote: () => this.#rxdb.disconnect('supabase'),
        connectRemote: () => this.#rxdb.connect('supabase'),
        signIn: () => signInAs(prepared, choice),
        reload: () => this.reload()
      });
    } catch (error) {
      // 失败时页面不重新加载：弹一条错误消息，留在原来的身份，可以再试
      this.#toasts.show({ kind: 'error', message: `切换身份失败：${getErrorMessage(error, '未知错误')}` });
      this.#switching.set(false);
      // 登录成功、后一步才失败（注册之后加入租户失败）：会话已经换了，本页还开着原来那个身份的库。
      // 切换途中的会话事件不报「会话已换」，这里补上，页面才会给出重新加载的提示条
      if (this.#sessionSubject !== prepared.identity.subject) this.#sessionMoved.set(true);
    }
  }

  /** 重新加载页面，按浏览器里当前的会话打开对应身份的库 */
  reload(): void {
    this.#document.defaultView?.location.reload();
  }
}

function signInAs(prepared: PreparedSession, choice: string): Promise<void> {
  const session = prepared.supabase;
  if (choice === 'visitor') return signOutToVisitor(session);
  if (choice === 'anonymous') return signInAnonymousUser(session);
  const account = DEMO_ACCOUNTS.find(item => item.id === choice);
  if (!account) return Promise.reject(new Error(`未知的身份：${choice}`));
  return signInDemoAccount(session, account, () => joinTenant(prepared.client, account.tenantId));
}

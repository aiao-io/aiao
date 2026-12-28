/**
 * 不带框架的协作测试页：证明 `@aiao/rx-collaboration` 单独就能用——登录、工作台、分支、推送、审核与离线，都不需要
 * React、Angular、Vue，也不需要管理端外壳。只给本项目的用例用，不发布。
 */
import {
  authSession,
  carriesInvitation,
  followSessionAccount,
  loginUrl,
  mountLogin,
  redirectTarget
} from '@aiao/rx-collaboration/auth';
import { currentAddress } from './router.js';

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Missing #app');
const session = authSession();

if (window.location.pathname === '/login') {
  const target = redirectTarget(new URLSearchParams(window.location.search).get('redirect'));
  mountLogin(app, {
    signedIn: () => window.location.replace(`${window.location.origin}${target}${window.location.hash}`),
    invited: carriesInvitation(window.location.href),
    brand: () => '协作测试页'
  });
} else {
  // 全站登录之后才能用：会话建不起来也按未登录处理，登录页会重试并写明原因
  await session.initialize().catch(() => undefined);
  if (!session.user) window.location.replace(loginUrl(currentAddress()));
  else {
    followSessionAccount(session, {
      signedOut: () => window.location.replace(loginUrl(currentAddress())),
      switched: () => window.location.reload(),
      closeTabs: () => undefined
    });
    const { mountWorkbench } = await import('./workbench.js');
    mountWorkbench(app);
  }
}

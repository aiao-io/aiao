import type { AiaoRx } from '@aiao/rx';
import { defaultSyncWorkbench, mountCollaboration, offlineShellFor, SpaceRouteBridge } from '@aiao/rx-collaboration';
import {
  authSession,
  loginUrl,
  mountAccount,
  mountBranchSlot,
  mountNotificationsSlot,
  mountPresenceSlot,
  mountStatusSlot,
  mountSyncSlot,
  spaceRouteOf
} from '@aiao/rx-collaboration/auth';
import schema from '../../../packages/rx-collaboration/tests/fixtures/collaboration-schema.json' with { type: 'json' };
import { mountCategories } from './categories.js';
import { createTeamDatabase } from './database.js';
import { currentAddress, go, onAddress } from './router.js';

const links = [
  ['/entities/assets/AssetCategory', '资产分类'],
  ['/my-changes', '我的修改'],
  ['/pulls', '变更请求'],
  ['/audit', '审计'],
  ['/members', '成员与权限']
] as const;

const box = (tag: string, className: string) => {
  const element = document.createElement(tag);
  element.className = className;
  return element;
};

/** 侧栏：几个协作页面与一个实体页的入口。 */
function navigation(): HTMLElement {
  const nav = box('nav', 'flex w-44 flex-col gap-1 p-2');
  for (const [path, text] of links) {
    const link = document.createElement('a');
    link.href = path;
    link.textContent = text;
    link.addEventListener('click', event => {
      event.preventDefault();
      go(path);
    });
    nav.append(link);
  }
  return nav;
}

/**
 * 工作台：外壳的几个扩展位、协作界面，以及读写工作台副本的实体页，都只用协作包的公开入口挂上，没有框架，也没有管理端外壳。
 *
 * @param app - 页面的根元素
 */
export function mountWorkbench(app: HTMLElement): void {
  const header = box('header', 'flex items-center justify-end gap-2 border-b p-2');
  const [sync, presence, bell, account] = Array.from({ length: 4 }, () => box('span', ''));
  header.append(sync!, presence!, bell!, account!);
  const main = box('main', 'flex min-w-0 flex-1 flex-col overflow-auto');
  const collaboration = box('div', '');
  const entities = box('section', '');
  entities.dataset['testid'] = 'space-entities';
  main.append(collaboration, entities);
  const body = box('div', 'flex min-h-0 flex-1');
  body.append(navigation(), main);
  const footer = box('footer', 'flex justify-between border-t p-1');
  const [branch, status] = Array.from({ length: 2 }, () => box('span', ''));
  footer.append(branch!, status!);
  const root = box('div', 'flex h-full flex-col');
  root.append(header, body, footer);
  app.replaceChildren(root);

  const slot = { navigate: go };
  mountSyncSlot(sync!, slot);
  mountPresenceSlot(presence!, slot);
  mountNotificationsSlot(bell!, slot);
  mountBranchSlot(branch!, slot);
  mountStatusSlot(status!, slot);
  mountAccount(account!, {
    navigate: go,
    currentUrl: currentAddress,
    deviceData: { teamDatabase: async () => createTeamDatabase }
  });

  const bridge = new SpaceRouteBridge(currentAddress(), go);
  const workbench = defaultSyncWorkbench();
  let shown: AiaoRx | undefined;
  let unmount: (() => void) | undefined;
  /** 实体页跟着地址与工作台副本走：不在实体页的地址上、副本没打开时不挂；副本换成新的实例就重挂。没打开分支时停用。 */
  const follow = () => {
    const visible = spaceRouteOf(window.location.pathname).location.section === 'entities';
    const database = visible ? workbench.spaceDatabase : undefined;
    entities.inert = workbench.access.feature('write').state !== 'available' || !workbench.branchOpen;
    if (database === shown) return;
    unmount?.();
    shown = database;
    unmount = database && mountCategories(entities, database);
  };
  workbench.subscribe(follow);
  onAddress(() => {
    bridge.follow(currentAddress());
    follow();
  });
  mountCollaboration(collaboration, {
    session: authSession(),
    signIn: () => go(loginUrl(currentAddress())),
    createTeamDatabase,
    schemaVersion: schema.schemaVersion,
    route: bridge,
    offlineShell: offlineShellFor([])
  });
  follow();
}

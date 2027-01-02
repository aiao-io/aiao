/**
 * 文档改成新仓库的说法（拆分计划 T33）：README 与 AGENTS 换成事先写好的成品，现在还照着做的几份去掉产品目录名。在 `detach.mjs` 之后做，
 * 里面的链接再由 `links.mjs` 固定。
 *
 * `requirements/` 里的历史记录写的是当时的路径，不改。
 */
import { createHash } from 'node:crypto';
import { addedText, product, stripPrefix } from './hoist.mjs';
import { applyRules, replaceEach } from './rules.mjs';

/** @typedef {Map<string, { text: string, sha256: string }>} Finished 文件 → 成品，与它照着写的那一份的 sha256 */

/** 源文件变了，先把改动写进 `added/` 里的成品，再更新这里。 */
const writtenFrom = {
  'README.md': 'c8fc16ae87e01995010bfa7e0d4ca120d8b217b78f0b0cbb45890abd7ec2daa8',
  'AGENTS.md': 'c5a14913673fb85c428dbd2e722326032c6a23aa4f12bfb34174145619e31993'
};

/** @type {Finished} */
export const finishedDocuments = new Map(
  Object.entries(writtenFrom).map(([file, sha256]) => [file, { text: addedText(file), sha256 }])
);

const handbook = 'deploy/README.md';
const guides = [
  handbook,
  'apps/storefront/README.md',
  'requirements/CONVENTIONS.md',
  'requirements/plans/custom-pages-navigation.md'
];

/** 读者照着做的文档，里面不能再有产品目录名。 */
export const currentDocuments = [...finishedDocuments.keys(), ...guides];

const finishedRule = ([file, { text, sha256 }]) => ({
  reason: '换成写给新仓库读者的成品',
  files: [file],
  edit: source => {
    const found = createHash('sha256').update(source).digest('hex');
    if (found === sha256) return text;
    throw new Error(`${file} 改过了：先改 added/${file}.txt 里的成品，再把 documents.mjs 登记的 sha256 换成 ${found}`);
  }
});

/** 协作包在新仓库里是装好的包：它的 SQL、命令与函数随包带来，它自己的安装基线在 aiao 仓库里重新生成。 */
const installedCollaboration = replaceEach([
  ['（仓库根 `docker/sql` 的', '（协作包自带的 `docker/sql` 的'],
  ['`packages/rx-collaboration/supabase/migrations/`', '`node_modules/@aiao/rx-collaboration/supabase/migrations/`'],
  ['平台 SQL 直接读仓库根 `docker/sql` 里的同一份文件，不复制', '平台 SQL 用协作包自带的 `docker/sql`'],
  ['`docker/sql/', '`node_modules/@aiao/rx-collaboration/docker/sql/'],
  [
    /^协作包现在还和模板在同一个仓库里.*$/m,
    '协作包的命令与函数随包带来，装好就有。商城服务（`packages/shop-server/`，ADMIN-US-293）要先构建才有函数：模板的 Nx 目标会先做；手工执行或接进生产流水线时，自己先跑 `pnpm nx run rx-admin-template-shop-server:build`，改了它的源码要重跑。'
  ],
  [/^# 在仓库根。两条都先建平台包.*\n\(cd packages\/rx-collaboration .*\n/m, '# 在仓库根，要 Docker\n'],
  [
    '第一条重写协作包自己的那一份，第二条重写商城的。只改了商城的迁移时跑第二条就行。',
    '这里重写商城的那一份；协作包自己的在 aiao 仓库里重新生成，随它的新版本带来。'
  ]
]);

/** @param {Finished} finished */
const rulesFor = finished => [
  ...[...finished].map(finishedRule),
  {
    reason: '产品根就是仓库根，路径与命令都不再带产品目录',
    files: guides,
    edit: text => stripPrefix(text.replaceAll(`pnpm -C ${product} `, 'pnpm '))
  },
  { reason: '协作包是装好的包', files: [handbook], edit: installedCollaboration }
];

/**
 * @param {import('./rules.mjs').Files} files `detach()` 的结果
 * @param {Finished} [finished]
 * @returns {import('./rules.mjs').Files}
 * @throws 源文件变了而成品没有跟着更新
 */
export const rewriteDocuments = (files, finished = finishedDocuments) => applyRules(files, rulesFor(finished));

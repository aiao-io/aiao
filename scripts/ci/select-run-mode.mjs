import { execFileSync, spawnSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const isCommit = value => /^[a-f0-9]{40}$/.test(value);
const full = { mode: 'run-many', admin: 'all' };

/** main 只对项目图内的变更和文档做增量。工作区工具链、CI、Docker 和未知路径保留整仓门禁。 */
const incrementalPath = file =>
  /^(apps|packages|modules|benchmarks|rx-admin-template|website)\//.test(file) ||
  /^(?:(?:requirements|docs)\/.*|[^/]+)\.md$/.test(file);

/** 管理端订单用例也引用 storefront/support.ts。只有用户端源码与独立用例可以跳过管理端中英文组。 */
const storefrontOnly = file =>
  file.startsWith('rx-admin-template/apps/storefront/src/') ||
  /^rx-admin-template\/packages\/collaboration\/e2e\/(storefront|fullflow)\/.+\.spec\.ts$/.test(file);

/**
 * 英文一组（`-en`，`@bilingual` 用例）只多验界面文案与英文无障碍。只有改了管理端产品源码（文档除外）、翻译资源或带界面文案的公共 UI 包，
 * 才需要再跑一遍英文；内核、适配器、插件等改动由中文一组的同一批功能用例验证，英文组不增加信息。
 */
const englishRelevant = file =>
  (file.startsWith('rx-admin-template/') && !file.endsWith('.md')) ||
  /(^|\/)(i18n|locales?|translations?)(\/|\.)/i.test(file) ||
  /^packages\/(rx-model|rx-i18n)/.test(file);

/** nx-set-shas 找不到成功记录时给出的 HEAD~1 不能证明更早的提交通过了测试。 */
function selectRunMode({ REQUESTED_MODE, IS_PR, NO_PREVIOUS_BUILD, NX_BASE: base, NX_HEAD: head }) {
  if (REQUESTED_MODE !== 'affected' || NO_PREVIOUS_BUILD === 'true') return full;
  if (!isCommit(base) || !isCommit(head) || base === head || git('rev-parse', 'HEAD').trim() !== head) return full;
  if (spawnSync('git', ['merge-base', '--is-ancestor', base, head]).status !== 0) return full;

  const changed = git('diff', '--no-renames', '--name-only', '-z', base, head, '--').split('\0').filter(Boolean);
  if (IS_PR !== 'true' && !changed.every(incrementalPath)) return full;
  let admin = 'all';
  if (changed.length && changed.every(storefrontOnly)) admin = 'storefront';
  else if (changed.length && !changed.some(englishRelevant)) admin = 'no-en';
  return { mode: 'affected', admin };
}

process.stdout.write(`${JSON.stringify(selectRunMode(process.env))}\n`);

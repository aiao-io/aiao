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
  /^rx-admin-template\/apps\/fullstack-e2e\/e2e\/(storefront|fullflow)\/.+\.spec\.ts$/.test(file);

/** 从当前比较仓库读取一个版本中的文件，新增或删除文件时返回空内容。 */
const revisionFile = (revision, file) => {
  try {
    return execFileSync('git', ['show', `${revision}:${file}`], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore']
    });
  } catch {
    return '';
  }
};

/** 双语 E2E 只有使用 bilingual 标签的 spec 才需要进入英文项目。 */
const bilingualE2eSpec = (file, base, head) => {
  if (!/^rx-admin-template\/apps\/fullstack-e2e\/e2e\/.*\.spec\.ts$/.test(file)) return false;
  return [revisionFile(base, file), revisionFile(head, file)].some(content => /\bbilingual\b|@bilingual/.test(content));
};

/**
 * 英文一组只多验界面文案与英文无障碍。UI、翻译资源、公共 UI 包、双语 E2E 或双语辅助变动时才运行。
 * 服务端、数据层和普通非双语 E2E 由中文用例验证。
 * 官网译文（website/i18n）除外：它不是管理端文案，Admin 的全栈用例也不依赖 website。
 */
const englishRelevant = (file, base, head) =>
  /^rx-admin-template\/apps\/(react|angular|vue|storefront)\/(?:src\/|app\.config\.json$|index\.html$)/.test(file) ||
  /^rx-admin-template\/packages\/orders\/src\//.test(file) ||
  /^packages\/rx-collaboration\/src\/(?:client\/|e2e\/|messages\.ts$)/.test(file) ||
  /^rx-admin-template\/apps\/fullstack-e2e\/e2e\/(?:support|storefront)\//.test(file) ||
  bilingualE2eSpec(file, base, head) ||
  (!file.startsWith('website/') && /(^|\/)(i18n|locales?|translations?)(\/|\.)/i.test(file)) ||
  /^packages\/(?:rx-admin(?:-(?:angular|react|vue))?|rx-model(?:-(?:angular|react|vue))?|rx-i18n)(\/|$)/.test(file);

/** nx-set-shas 找不到成功记录时给出的 HEAD~1 不能证明更早的提交通过了测试。 */
function selectRunMode({ REQUESTED_MODE, IS_PR, NO_PREVIOUS_BUILD, NX_BASE: base, NX_HEAD: head }) {
  if (REQUESTED_MODE !== 'affected' || NO_PREVIOUS_BUILD === 'true') return full;
  if (!isCommit(base) || !isCommit(head) || base === head || git('rev-parse', 'HEAD').trim() !== head) return full;
  if (spawnSync('git', ['merge-base', '--is-ancestor', base, head]).status !== 0) return full;

  const changed = git('diff', '--no-renames', '--name-only', '-z', base, head, '--').split('\0').filter(Boolean);
  if (IS_PR !== 'true' && !changed.every(incrementalPath)) return full;
  let admin = 'all';
  if (changed.length && changed.every(storefrontOnly)) admin = 'storefront';
  else if (changed.length && !changed.some(file => englishRelevant(file, base, head))) admin = 'no-en';
  return { mode: 'affected', admin };
}

process.stdout.write(`${JSON.stringify(selectRunMode(process.env))}\n`);

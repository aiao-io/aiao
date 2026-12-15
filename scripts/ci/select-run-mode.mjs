import { execFileSync, spawnSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
const isCommit = value => /^[a-f0-9]{40}$/.test(value);
const full = { mode: 'run-many', admin: 'all' };

/** main 只对项目图内的变更和文档做增量。工作区工具链、CI、Docker 和未知路径保留整仓门禁。 */
const incrementalPath = file =>
  /^(apps|packages|modules|benchmarks|rxdb-admin-template|website)\//.test(file) ||
  /^(?:(?:requirements|docs)\/.*|[^/]+)\.md$/.test(file);

/** 管理端订单用例也引用 storefront/support.ts。只有用户端源码与独立用例可以跳过管理端中英文组。 */
const storefrontOnly = file =>
  file.startsWith('rxdb-admin-template/apps/storefront/src/') ||
  /^rxdb-admin-template\/packages\/collaboration\/e2e\/(storefront|fullflow)\/.+\.spec\.ts$/.test(file);

/** nx-set-shas 找不到成功记录时给出的 HEAD~1 不能证明更早的提交通过了测试。 */
function selectRunMode({ REQUESTED_MODE, IS_PR, NO_PREVIOUS_BUILD, NX_BASE: base, NX_HEAD: head }) {
  if (REQUESTED_MODE !== 'affected' || NO_PREVIOUS_BUILD === 'true') return full;
  if (!isCommit(base) || !isCommit(head) || base === head || git('rev-parse', 'HEAD').trim() !== head) return full;
  if (spawnSync('git', ['merge-base', '--is-ancestor', base, head]).status !== 0) return full;

  const changed = git('diff', '--no-renames', '--name-only', '-z', base, head, '--').split('\0').filter(Boolean);
  if (IS_PR !== 'true' && !changed.every(incrementalPath)) return full;
  const admin = changed.length && changed.every(storefrontOnly) ? 'storefront' : 'all';
  return { mode: 'affected', admin };
}

process.stdout.write(`${JSON.stringify(selectRunMode(process.env))}\n`);

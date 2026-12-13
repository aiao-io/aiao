import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';

const entries = [
  'rxdb/setup_rxdb.ts',
  'pages/dashboard-activity-source.ts',
  'pages/dashboard-model.ts',
  'backup/backup-ops.ts'
];

async function validateAppRoot(root, layout, framework) {
  for (const entry of entries) {
    const path = resolve(root, entry);
    const file = await stat(path).catch(cause => {
      throw new Error(`PROFILE_LAYOUT=${layout}，${framework} 入口不可读：${path}`, { cause });
    });
    assert(file.isFile(), `PROFILE_LAYOUT=${layout}，${framework} 入口不是文件：${path}`);
  }
}

/**
 * 旧基线检出（`apps/rxdb-admin-template-{framework}/`）里的应用根。当前产品布局的概览与备份入口模块已随改版删除，本脚本只剩
 * 旧基线复测一条通道（见 `dashboard-performance-verification.md` 的「旧基线布局」节）。
 */
export async function resolveProfileAppRoots({ workspace, layout = 'legacy', frameworks }) {
  assert(layout === 'legacy', 'PROFILE_LAYOUT 只接受 legacy：当前产品布局的入口已随概览与备份改版删除');
  assert(
    frameworks.every(framework => ['react', 'angular', 'vue'].includes(framework)),
    'PROFILE_FRAMEWORK 必须是 react、angular 或 vue'
  );
  const roots = {};
  for (const framework of frameworks) {
    const root = resolve(workspace, `apps/rxdb-admin-template-${framework}`, 'src/app');
    await validateAppRoot(root, layout, framework);
    roots[framework] = root;
  }
  return roots;
}

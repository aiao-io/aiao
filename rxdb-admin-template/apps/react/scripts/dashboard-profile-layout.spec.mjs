import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { resolveProfileAppRoots } from './dashboard-profile-layout.mjs';

async function createWorkspace(t, paths) {
  const workspace = await mkdtemp(join(tmpdir(), 'dashboard profile-'));
  t.after(() => rm(workspace, { recursive: true, force: true }));
  for (const path of paths) {
    const file = join(workspace, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'export {};\n');
  }
  return workspace;
}

const entries = [
  'rxdb/setup_rxdb.ts',
  'pages/dashboard-activity-source.ts',
  'pages/dashboard-model.ts',
  'backup/backup-ops.ts'
];

for (const framework of ['react', 'angular', 'vue']) {
  test(`${framework}：旧基线布局定位实际数据库与活动入口`, async t => {
    const root = `apps/rxdb-admin-template-${framework}/src/app`;
    const workspace = await createWorkspace(
      t,
      entries.map(entry => `${root}/${entry}`)
    );
    const roots = await resolveProfileAppRoots({ workspace, frameworks: [framework] });
    assert.deepEqual(roots, { [framework]: join(workspace, root) });
  });
}

test('未知布局在启动浏览器前报错', async t => {
  const workspace = await createWorkspace(t, []);
  await assert.rejects(resolveProfileAppRoots({ workspace, layout: 'guess', frameworks: ['react'] }), /PROFILE_LAYOUT/);
});

test('已移除的当前产品布局不再接受，避免测错版本', async t => {
  const workspace = await createWorkspace(t, []);
  await assert.rejects(
    resolveProfileAppRoots({ workspace, layout: 'product', frameworks: ['react'] }),
    /PROFILE_LAYOUT/
  );
});

test('未知框架在启动浏览器前报错', async t => {
  const workspace = await createWorkspace(t, []);
  await assert.rejects(resolveProfileAppRoots({ workspace, frameworks: ['svelte'] }), /PROFILE_FRAMEWORK/);
});

test('缺少活动源时报告具体文件，不能产出不完整测量', async t => {
  const workspace = await createWorkspace(t, ['apps/rxdb-admin-template-react/src/app/rxdb/setup_rxdb.ts']);
  await assert.rejects(resolveProfileAppRoots({ workspace, frameworks: ['react'] }), /dashboard-activity-source\.ts/);
});

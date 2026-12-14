import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, link, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { chromium, expect } from 'playwright/test';
import { startDesktopServer } from '../../apps/e2e/src/desktop-server.mjs';
import { createHelpers } from '../../apps/e2e/src/harness/helpers.mjs';
import { filesIndex, filesRoots } from '../files-index.mjs';
import { startLoopback } from '../loopback.mjs';

const REPORT = 'remote report\n';
const exists = path =>
  stat(path).then(
    () => true,
    () => false
  );

/** 两种系统语言下登记目标与打开应用要点的文案（与桌面目录一致）。 */
const LABELS = {
  'en-US': {
    settings: 'Settings',
    region: 'Remote targets',
    add: 'Add target',
    name: 'Target name',
    system: 'Operating system',
    address: 'Gateway address',
    files: 'Files',
    consent: 'I authorize this target and the selected capabilities',
    register: 'Register target',
    app: 'Remote Files',
    target: 'Target',
    code: 'Pairing code',
    connect: 'Connect',
    tree: 'Remote files',
    terminal: 'Terminal'
  },
  'zh-CN': {
    settings: '系统设置',
    region: '远程目标',
    add: '添加目标',
    name: '目标名称',
    system: '操作系统',
    address: '网关地址',
    files: '文件管理',
    consent: '我授权此目标和所选能力',
    register: '登记目标',
    app: '远程文件',
    target: '目标',
    code: '配对码',
    connect: '连接',
    tree: '远程文件',
    terminal: '终端'
  }
};

/** 授权目录：普通文件、子目录、二进制与超限文件，外加网关必须藏起或标为不可操作的条目。 */
async function authorizedFolder(t) {
  const root = await mkdtemp(join(tmpdir(), 'aiao-remote-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'docs'));
  await mkdir(join(root, '.ssh'));
  await writeFile(join(root, 'report.txt'), REPORT);
  await writeFile(join(root, 'docs', 'guide.md'), '# Guide\n');
  await writeFile(join(root, 'image.bin'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1]));
  await writeFile(join(root, 'big.log'), 'log line\n'.repeat(70_000));
  await writeFile(join(root, 'plain.txt'), 'plain\n');
  await writeFile(join(root, '.ssh', 'id_ed25519'), 'private');
  await writeFile(join(root, '.env'), 'TOKEN=1');
  await writeFile(join(root, 'api-token.txt'), 'token');
  await writeFile(join(root, 'twin1.txt'), 'twin');
  await link(join(root, 'twin1.txt'), join(root, 'twin2.txt'));
  await symlink('report.txt', join(root, 'link.txt'));
  await promisify(execFile)('mkfifo', [join(root, 'pipe')]);
  return root;
}

/**
 * 正式桌面构建 + 回环网关：在「设置」里登记目标（默认只授 Files），再打开「远程文件」。
 * `gateways` 的每一项是一个独立网关：`files` 为授权目录的索引，没有则网关不开 files 能力；
 * `others` 只登记不起网关（`capability` 是登记时勾选的能力）。`routeSockets` 时网关的 WebSocket 经 Playwright 转发，
 * 测试可以随时掐断（`drop`）来模拟断线。
 */
async function desktopFixture(t, { locale = 'en-US', gateways, others = [], routeSockets = false }) {
  const text = LABELS[locale];
  const desktop = await startDesktopServer();
  t.after(() => desktop.close());
  const started = new Map();
  for (const { name, files } of gateways) {
    const gateway = await startLoopback(desktop.origin, { cwd: '.', env: {}, ...(files && { files }) });
    t.after(() => gateway.close());
    started.set(name, gateway);
  }
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  t.after(() => browser.close());
  /* axe 的整页分析要在独立的浏览器上下文里开辅助页，所以不用 browser.newPage()。 */
  const context = await browser.newContext({ locale, serviceWorkers: 'block', viewport: { width: 1320, height: 900 } });
  const page = await context.newPage();
  /* 未捕获的异常与 Angular 错误处理器打出的 ERROR 都算失败；外链被拦下产生的加载失败不算。 */
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && message.text().startsWith('ERROR')) errors.push(message.text());
  });
  const routed = [];
  if (routeSockets)
    for (const gateway of started.values())
      await page.routeWebSocket(`${gateway.url.replace(/^http/u, 'ws')}/chat`, socket => {
        routed.push({ socket, server: socket.connectToServer() });
      });
  const origins = [desktop.origin, ...[...started.values()].map(gateway => gateway.url)];
  await page.route('**/*', route =>
    origins.includes(new URL(route.request().url()).origin) ? route.continue() : route.abort()
  );
  const helpers = createHelpers(page);
  await page.goto(`${desktop.origin}/?boot=0`);
  await helpers.win('finder').waitFor({ timeout: 30_000 });
  await helpers.launch(text.settings);
  const settings = helpers.win('settings');
  await settings.locator('[data-sec="remote-targets"]').click();
  const pane = settings.getByRole('region', { name: text.region });
  const targets = [
    ...[...started].map(([name, gateway]) => ({ name, address: gateway.url, capability: text.files })),
    ...others.map(other => ({ capability: text.terminal, ...other }))
  ];
  for (const { name, address, capability } of targets) {
    await pane.getByRole('button', { name: text.add, exact: true }).click();
    await pane.getByLabel(text.name).fill(name);
    await pane.getByLabel(text.system).fill('Linux');
    await pane.getByLabel(text.address).fill(address);
    await pane.getByRole('checkbox', { name: capability, exact: true }).check();
    await pane.getByLabel(text.consent).check();
    await pane.getByRole('button', { name: text.register }).click();
    await expect(pane.locator('[data-target-id]').filter({ hasText: name })).toBeVisible();
  }
  await settings.locator('.tl .c').click();
  await helpers.launch(text.app);
  const window = helpers.win('remote-files');
  await window.waitFor();
  const tree = window.getByRole('tree', { name: text.tree });
  return {
    page,
    helpers,
    window,
    tree,
    errors,
    gateway: name => started.get(name),
    /** 掐断所有经 Playwright 转发的网关连接（两端都关），桌面看到的是普通断线。 */
    drop() {
      for (const { socket, server } of routed.splice(0)) {
        server.close();
        socket.close({ code: 1001, reason: 'dropped by test' });
      }
    },
    status: window.locator('[data-remote-files-status]'),
    detail: window.locator('[data-remote-files-detail]'),
    card: window.locator('[data-remote-files-confirm]'),
    latest: window.locator('[data-remote-transfer]').first(),
    row: name => tree.getByRole('treeitem', { name, exact: true }),
    rowAt: path => tree.locator(`[data-remote-files-row=${JSON.stringify(`r0/${path}`)}]`),
    labels: () =>
      tree
        .getByRole('treeitem')
        .evaluateAll(nodes =>
          nodes.map(node =>
            [node.querySelector('.rf-name')?.textContent, node.querySelector('.rf-badge')?.textContent]
              .filter(Boolean)
              .join(' | ')
          )
        ),
    async connect(name) {
      const gateway = started.get(name);
      await window
        .getByRole('combobox', { name: text.target, exact: true })
        .selectOption({ label: `${name} · ${gateway.url}` });
      await window.getByLabel(text.code).fill(gateway.issue());
      await window.getByRole('button', { name: text.connect, exact: true }).click();
    }
  };
}

test('浏览授权目录、预览、复制到本机与去重、远程复制经确认卡，刷新后索引与任务仍在', async t => {
  const root = await authorizedFolder(t);
  const files = await filesIndex(await filesRoots([root]), { debounceMs: 100, pollMs: 1_000 });
  t.after(() => files.close());
  const fixture = await desktopFixture(t, { gateways: [{ name: 'Files box', files }] });
  const { page, helpers, window, tree, status, detail, card, latest, row, rowAt, labels } = fixture;
  const rootName = basename(root);
  const text = window.locator('[data-remote-files-text]');

  await fixture.connect('Files box');
  await expect(status).toHaveText('Connected. Showing the authorized folders.');
  await expect(window.locator('[data-remote-files-target]')).toHaveText(
    `Files box · Linux · ${fixture.gateway('Files box').url}`
  );

  /* AC#1 + AC#9：只用键盘进入目录树；敏感名不出现，链接、特殊文件与硬链接标为不可操作。 */
  await window.getByRole('searchbox', { name: 'Filter by name' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(row(rootName)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(row(rootName)).toHaveAttribute('aria-expanded', 'true');
  await expect
    .poll(labels)
    .toEqual([
      rootName,
      'docs',
      'big.log',
      'image.bin',
      'link.txt | Symbolic link',
      'pipe | Special file',
      'plain.txt',
      'report.txt',
      'twin1.txt | File with multiple hard links',
      'twin2.txt | File with multiple hard links'
    ]);
  await page.keyboard.press('ArrowDown');
  await expect(row('docs')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(row('docs')).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(row('guide.md')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row('guide.md')).toHaveAttribute('aria-selected', 'true');
  await expect(text).toHaveText('# Guide');
  await page.keyboard.press('ArrowLeft');
  await expect(row('docs')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(row('docs')).toHaveAttribute('aria-expanded', 'false');

  /* AC#3：文本原文；二进制与超限只给占位与元信息；不可操作的条目没有复制入口。 */
  await row('image.bin').click();
  await expect(window.locator('[data-remote-files-placeholder="binary"]')).toBeVisible();
  await expect(detail.locator('dd').first()).toHaveText('8 bytes');
  await row('big.log').click();
  await expect(window.locator('[data-remote-files-placeholder="tooLarge"]')).toBeVisible();
  await expect(detail.locator('dd').first()).toHaveText('630 KB');
  await expect(row('link.txt')).toHaveAccessibleDescription('Symbolic link');
  await expect(row('twin1.txt')).toHaveAccessibleDescription('File with multiple hard links');
  await row('link.txt').click();
  await expect(window.locator('[data-remote-files-inert]')).toHaveText(
    'Not available for file operations · Symbolic link'
  );
  await expect(detail.getByRole('button', { name: 'Copy to Downloads' })).toHaveCount(0);
  await row('report.txt').click();
  await expect(text).toHaveText('remote report');

  /* AC#4：落进 Downloads，字节与远程一致（经 Finder 的「下载文件」取回本地副本核对）。 */
  await detail.getByRole('button', { name: 'Copy to Downloads' }).click();
  await expect(latest).toContainText('Users/stevejobs/Downloads/report.txt');
  await expect(latest).toHaveAttribute('data-status', 'done');
  await expect(latest.locator('[data-remote-files-zero-transfer]')).toHaveCount(0);
  const finder = page.locator('.win.front[data-app="finder"]:not(.closing)');
  const finderItem = name => finder.locator(`[role="option"][data-name=${JSON.stringify(name)}]`);
  const settledFinder = () => expect(page.locator('.win[data-app="finder"]:not(.closing).opening')).toHaveCount(0);
  /* 看完 Finder 就关掉它，再把「远程文件」置前（窗口框架在捕获阶段监听 pointerdown 置前，直接派发，不经命中测试）。 */
  const backToRemoteFiles = async () => {
    await finder.locator('.tl .c').dispatchEvent('click');
    await window.dispatchEvent('pointerdown', { button: 0, pointerId: 1, isPrimary: true });
  };
  await latest.getByRole('button', { name: 'Show in Finder' }).click();
  await settledFinder();
  await expect(finderItem('report.txt')).toBeVisible();
  const download = page.waitForEvent('download');
  await finderItem('report.txt').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Download File', exact: true }).click();
  assert.equal(await readFile(await (await download).path(), 'utf8'), REPORT);

  /* AC#5：同一内容再复制不经网关传字节（复用时会对本地文件重算 SHA-256），重名按 Finder 规则改名；本地副本删掉后重新拉取。 */
  await backToRemoteFiles();
  await detail.getByRole('button', { name: 'Copy to Downloads' }).click();
  await expect(latest).toContainText('Users/stevejobs/Downloads/report 2.txt');
  await expect(latest).toHaveAttribute('data-status', 'done');
  await expect(latest.locator('[data-remote-files-zero-transfer]')).toBeVisible();
  await latest.getByRole('button', { name: 'Show in Finder' }).click();
  await settledFinder();
  await expect(finderItem('report 2.txt')).toBeVisible();
  await finderItem('report 2.txt').focus();
  await page.keyboard.press('Meta+Backspace');
  await expect(finderItem('report 2.txt')).toHaveCount(0);
  await backToRemoteFiles();
  await detail.getByRole('button', { name: 'Copy to Downloads' }).click();
  await expect(window.locator('[data-remote-transfer]')).toHaveCount(3);
  await expect(latest).toHaveAttribute('data-status', 'done');
  await expect(latest.locator('[data-remote-files-zero-transfer]')).toHaveCount(0);

  /* AC#6 + AC#9：远程复制先弹确认卡（焦点移到卡上）；Esc 拒绝不改动远程，允许后生成副本，同目录按规则改名。 */
  const destination = detail.getByRole('combobox', { name: 'Destination folder' });
  await expect(destination).toHaveValue('');
  await destination.selectOption('docs');
  await detail.getByRole('button', { name: 'Duplicate' }).click();
  await expect(card).toBeFocused();
  await expect(card).toContainText('Copy “report.txt” (14 bytes) to “docs”?');
  /* 目录树、详情、传输列表与确认卡同时在屏：读屏名称、角色与焦点属性一次扫完。 */
  const { violations } = await new AxeBuilder({ page }).include('app-remote-files').analyze();
  assert.deepEqual(
    violations.flatMap(violation => violation.nodes.map(node => [violation.id, node.target.join(' ')])),
    []
  );
  await page.keyboard.press('Escape');
  await expect(card).toHaveCount(0);
  await expect(latest).toHaveAttribute('data-status', 'failed');
  await expect(latest).toContainText('Failed: declined on the confirmation card');
  assert.equal(await exists(join(root, 'docs', 'report.txt')), false);
  await detail.getByRole('button', { name: 'Duplicate' }).click();
  await expect(card).toBeFocused();
  await card.getByRole('button', { name: 'Allow' }).click();
  await expect(latest).toContainText('docs/report.txt');
  await expect(latest).toHaveAttribute('data-status', 'done');
  assert.equal(await readFile(join(root, 'docs', 'report.txt'), 'utf8'), REPORT);
  await destination.selectOption('');
  await detail.getByRole('button', { name: 'Duplicate' }).click();
  await card.getByRole('button', { name: 'Allow' }).click();
  await expect(latest).toContainText('report 2.txt');
  await expect(latest).toHaveAttribute('data-status', 'done');
  assert.equal(await readFile(join(root, 'report 2.txt'), 'utf8'), REPORT);

  /* AC#2：远程新增、修改、删除后按游标增量更新，不重复堆积；选中的文件按新版本重新预览。 */
  await mkdir(join(root, 'notes'));
  await writeFile(join(root, 'notes', 'todo.txt'), 'todo\n');
  await appendFile(join(root, 'report.txt'), 'second line\n');
  await rm(join(root, 'docs', 'guide.md'));
  await expect(text).toHaveText('remote report second line');
  await expect(rowAt('notes')).toBeVisible();
  await rowAt('notes').click();
  await rowAt('docs').click();
  await expect(rowAt('notes/todo.txt')).toBeVisible();
  await expect(rowAt('docs/report.txt')).toBeVisible();
  await expect(rowAt('docs/guide.md')).toHaveCount(0);
  await expect(rowAt('report.txt')).toHaveCount(1);
  await expect(rowAt('report 2.txt')).toHaveCount(1);

  /* AC#8：确认卡等待中的任务在刷新后标为中断、可重试；目录树与失败原因从本地库恢复，不连网关也能浏览。 */
  await rowAt('notes/todo.txt').click();
  await destination.selectOption('');
  await detail.getByRole('button', { name: 'Duplicate' }).click();
  await expect(card).toBeFocused();
  await expect(latest).toHaveAttribute('data-status', 'running');
  await page.reload();
  await helpers.win('finder').waitFor({ timeout: 30_000 });
  await helpers.restored();
  if (!(await window.count())) await helpers.launch('Remote Files');
  await expect(status).toHaveText('Showing the index saved on this Mac. Connect to update it.');
  await row(rootName).click();
  await expect(rowAt('notes')).toBeVisible();
  await expect(rowAt('docs/guide.md')).toHaveCount(0);
  await expect(latest).toHaveAttribute('data-status', 'interrupted');
  await expect(latest).toContainText('Interrupted. Retry to start it again.');
  await expect(window.locator('[data-remote-transfer][data-status="failed"]')).toContainText(
    'Failed: declined on the confirmation card'
  );
  await fixture.connect('Files box');
  await expect(status).toHaveText('Connected. Showing the authorized folders.');
  await latest.getByRole('button', { name: 'Retry' }).click();
  await card.getByRole('button', { name: 'Allow' }).click();
  await expect(latest).toContainText('todo.txt');
  await expect(latest).toHaveAttribute('data-status', 'done');
  assert.equal(await readFile(join(root, 'todo.txt'), 'utf8'), 'todo\n');
  await expect(tree).toBeVisible();
  assert.deepEqual(fixture.errors, []);
});

test('网关按版本、链接与缺失拒绝时界面给出原因；没有授权目录时显示能力不可用；文案随系统语言', async t => {
  const root = await authorizedFolder(t);
  /* 去抖与兜底轮询都设得很长：桌面拿到索引后网关不再推送变化，用来制造「界面以为还是旧版本」的请求。 */
  const files = await filesIndex(await filesRoots([root]), { debounceMs: 600_000, pollMs: 600_000 });
  t.after(() => files.close());
  const fixture = await desktopFixture(t, {
    locale: 'zh-CN',
    gateways: [{ name: '文件机', files }, { name: '空网关' }]
  });
  const { window, status, detail, latest, row, rowAt } = fixture;
  const alert = window.locator('[data-remote-files-preview] [role="alert"]');

  await fixture.connect('文件机');
  await expect(status).toHaveText('已连接，显示授权目录。');
  await row(basename(root)).click();
  await expect(rowAt('plain.txt')).toBeVisible();

  await appendFile(join(root, 'docs', 'guide.md'), 'changed\n');
  await rm(join(root, 'image.bin'));
  await rm(join(root, 'plain.txt'));
  await symlink('/etc/hosts', join(root, 'plain.txt'));

  await rowAt('docs').click();
  await rowAt('docs/guide.md').click();
  await expect(alert).toHaveAttribute('data-error', 'conflict');
  await expect(alert).toHaveText('无法预览：文件已变化，等索引更新后重试');
  /* AC#13：带着旧版本改名，网关在发确认卡之前就回 conflict，界面提示等索引更新。 */
  const organize = window.locator('[data-remote-files-organize]');
  await organize.getByLabel('新名称').fill('guide-2.md');
  await organize.getByRole('button', { name: '重命名', exact: true }).click();
  await expect(window.locator('[data-remote-files-op]')).toHaveText('操作失败：文件已变化，等索引更新后重试');
  await expect(window.locator('[data-remote-files-confirm]')).toHaveCount(0);
  assert.equal(await exists(join(root, 'docs', 'guide-2.md')), false);
  await rowAt('plain.txt').click();
  await expect(alert).toHaveAttribute('data-error', 'refused');
  await expect(alert).toHaveText('无法预览：网关拒绝了这个路径');
  await rowAt('image.bin').click();
  await expect(alert).toHaveAttribute('data-error', 'missing');
  await detail.getByRole('button', { name: '复制到「下载」' }).click();
  await expect(latest).toHaveAttribute('data-status', 'failed');
  await expect(latest).toContainText('失败：文件已不存在');

  await window.getByRole('button', { name: '断开连接', exact: true }).click();
  await window
    .getByRole('combobox', { name: '目标', exact: true })
    .selectOption({ label: `空网关 · ${fixture.gateway('空网关').url}` });
  await fixture.connect('空网关');
  await expect(status).toHaveText('这个网关没有开放授权目录，文件管理不可用。');
  await expect(window.locator('[data-remote-files-tree]')).toHaveCount(0);
  assert.deepEqual(fixture.errors, []);
});

test('整理与上传都经确认卡：新建、改名、移动、上传与同内容免传、覆盖、删除；断线期间的变化重连后按游标补齐', async t => {
  const root = await authorizedFolder(t);
  const files = await filesIndex(await filesRoots([root]), { debounceMs: 100, pollMs: 1_000 });
  t.after(() => files.close());
  const fixture = await desktopFixture(t, {
    gateways: [{ name: 'Files box', files }],
    others: [{ name: 'Shell only', address: 'https://shell.example.invalid' }],
    routeSockets: true
  });
  const { page, helpers, window, status, detail, card, latest, row, rowAt } = fixture;
  const rootName = basename(root);
  const organize = window.locator('[data-remote-files-organize]');
  const operation = window.locator('[data-remote-files-op]');
  const panel = page.locator('[data-file-panel]');
  const pickFromPanel = async name => {
    await expect(panel).toBeVisible();
    await panel.locator(`[data-fp-entry][data-name=${JSON.stringify(name)}]`).click();
    await panel.locator('[data-fp-confirm]').click();
    await expect(panel).toHaveCount(0);
  };
  /** 点文件夹行会切换展开；只在收起时点开。 */
  const expand = async path => {
    if ((await rowAt(path).getAttribute('aria-expanded')) === 'false') await rowAt(path).click();
    await expect(rowAt(path)).toHaveAttribute('aria-expanded', 'true');
  };
  const allow = async text => {
    await expect(card).toBeFocused();
    await expect(card).toContainText(text);
    await card.getByRole('button', { name: 'Allow' }).click();
    await expect(card).toHaveCount(0);
  };

  /* AC#10：没授权 Files 的目标列出但不可选，并给出去登记的入口。 */
  const targets = window.getByRole('combobox', { name: 'Target', exact: true });
  await expect(targets.locator('option[disabled]')).toHaveText(
    'Shell only · https://shell.example.invalid (no Files access)'
  );
  await window.getByRole('button', { name: 'Open Network Settings…' }).click();
  await expect(helpers.win('settings').getByRole('region', { name: 'Remote targets' })).toBeVisible();
  await helpers.win('settings').locator('.tl .c').click();
  await window.dispatchEvent('pointerdown', { button: 0, pointerId: 1, isPrimary: true });
  await fixture.connect('Files box');
  await expect(status).toHaveText('Connected. Showing the authorized folders.');

  /* AC#13：新建文件夹、改名、移动，每一步先弹确认卡，完成后选中跟到新位置。 */
  await row(rootName).click();
  await organize.getByLabel('New folder name').fill('archive');
  await organize.getByRole('button', { name: 'New Folder' }).click();
  await allow(`Create the folder “archive” in “${rootName} (top level)”?`);
  await expect(operation).toHaveText('Created “archive”.');
  await expect(rowAt('archive')).toBeVisible();
  assert.ok((await stat(join(root, 'archive'))).isDirectory());

  await rowAt('report.txt').click();
  await organize.getByLabel('New name').fill('renamed.txt');
  await organize.getByRole('button', { name: 'Rename', exact: true }).click();
  await allow('Rename “report.txt” to “renamed.txt”?');
  await expect(operation).toHaveText('Renamed to “renamed.txt”.');
  await expect(detail.locator('h2')).toHaveText('renamed.txt');
  assert.equal(await readFile(join(root, 'renamed.txt'), 'utf8'), REPORT);
  await expect(rowAt('renamed.txt')).toBeVisible();
  await organize.getByLabel('Move to').selectOption('archive');
  await organize.getByRole('button', { name: 'Move', exact: true }).click();
  await allow('Move “renamed.txt” to “archive”?');
  await expect(operation).toHaveText('Moved to “archive/renamed.txt”.');
  assert.equal(await readFile(join(root, 'archive', 'renamed.txt'), 'utf8'), REPORT);

  /* AC#12：上传本机文件；同内容再上传由网关在授权目录里找到、不传字节；覆盖要带版本并强调不可撤销。 */
  await rowAt('archive').click();
  await organize.getByRole('button', { name: 'Upload a File from This Mac…' }).click();
  await pickFromPanel('prasenx.txt');
  await allow('Upload “prasenx.txt”');
  await expect(latest).toContainText('archive/prasenx.txt');
  await expect(latest).toHaveAttribute('data-status', 'done');
  await expect(latest.locator('[data-remote-files-zero-transfer]')).toHaveCount(0);
  const uploaded = await readFile(join(root, 'archive', 'prasenx.txt'));
  assert.ok(uploaded.length > 0);
  await rowAt('docs').click();
  await organize.getByRole('button', { name: 'Upload a File from This Mac…' }).click();
  await pickFromPanel('prasenx.txt');
  await allow('Upload “prasenx.txt”');
  await expect(latest).toContainText('docs/prasenx.txt');
  await expect(latest.locator('[data-remote-files-zero-transfer]')).toHaveText(
    'The gateway found the same content in the authorized folders; no bytes were sent.'
  );
  assert.deepEqual(await readFile(join(root, 'docs', 'prasenx.txt')), uploaded);
  await expand('archive');
  await rowAt('archive/renamed.txt').click();
  await organize.getByRole('button', { name: 'Replace with a File from This Mac…' }).click();
  await pickFromPanel('prasenx.txt');
  await expect(card).toContainText('This can’t be undone.');
  await allow('Replace “archive/renamed.txt” with the file from this Mac');
  await expect(latest).toHaveAttribute('data-status', 'done');
  assert.deepEqual(await readFile(join(root, 'archive', 'renamed.txt')), uploaded);

  /* AC#13：删除文件夹先报条目数与不可撤销，Esc 拒绝不动远程；藏着受保护内容的文件夹在确认前就被网关拒绝。 */
  await rowAt('archive').click();
  await organize.getByRole('button', { name: 'Delete…' }).click();
  await expect(card).toBeFocused();
  await expect(card).toContainText('Delete the folder “archive” and the 2 items in it?');
  await expect(card).toContainText('This can’t be undone. The gateway keeps no Trash.');
  /* 整理面板、删除确认卡与传输列表同屏时扫一次读屏名称与角色。 */
  const { violations } = await new AxeBuilder({ page }).include('app-remote-files').analyze();
  assert.deepEqual(
    violations.flatMap(violation => violation.nodes.map(node => [violation.id, node.target.join(' ')])),
    []
  );
  await page.keyboard.press('Escape');
  await expect(operation).toHaveText('The operation failed: declined on the confirmation card');
  assert.ok(await exists(join(root, 'archive', 'prasenx.txt')));
  await organize.getByRole('button', { name: 'Delete…' }).click();
  await allow('Delete the folder “archive”');
  await expect(operation).toHaveText('Deleted “archive”.');
  assert.equal(await exists(join(root, 'archive')), false);
  await expect(rowAt('archive')).toHaveCount(0);
  await mkdir(join(root, 'project', '.git'), { recursive: true });
  await writeFile(join(root, 'project', 'main.js'), 'code');
  await expect(rowAt('project')).toBeVisible();
  await rowAt('project').click();
  await organize.getByRole('button', { name: 'Delete…' }).click();
  await expect(operation).toHaveText('The operation failed: the gateway refused this path');
  await expect(card).toHaveCount(0);
  assert.ok(await exists(join(root, 'project', '.git')));

  /* AC#11：断线时进行中的请求失败、不重放；断线期间的远程变化在重连后按游标补齐。 */
  await rowAt('plain.txt').click();
  await detail.getByRole('button', { name: 'Duplicate' }).click();
  await expect(card).toBeFocused();
  fixture.drop();
  await expect(status).toHaveText('Connection lost. Reconnect to catch up on the changes.');
  await expect(card).toHaveCount(0);
  await expect(latest).toHaveAttribute('data-status', 'failed');
  await expect(latest).toContainText('Failed: the connection was lost');
  await writeFile(join(root, 'offline.txt'), 'written while disconnected');
  await rm(join(root, 'plain.txt'));
  await window.getByRole('button', { name: 'Reconnect', exact: true }).click();
  await expect(status).toHaveText('Connected. Showing the authorized folders.');
  await expect(rowAt('offline.txt')).toBeVisible();
  await expect(rowAt('plain.txt')).toHaveCount(0);
  assert.equal(await exists(join(root, 'plain 2.txt')), false, 'the dropped copy was not replayed');
  assert.deepEqual(fixture.errors, []);
});

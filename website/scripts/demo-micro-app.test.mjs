import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const DEMOS = ['angular', 'react', 'vue'];

test('demo and benchmark pages embed sub-apps through orbit, not a raw iframe', () => {
  // demo 页组件不在 src/pages 下：pages 插件只生成 exact 路由，匹配不到 /demos/vue/todo
  const files = [...DEMOS.map(demo => `src/demos/${demo}.tsx`), 'src/pages/benchmarks.tsx'];

  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    assert.match(source, /DemoMicroApp/, `${file} should render DemoMicroApp`);
    assert.doesNotMatch(source, /<iframe[\s>]/, `${file} should not use a raw iframe`);
  }
});

test('demo pages hand the host their own path prefix so routes can be synced', () => {
  for (const demo of DEMOS) {
    const source = readFileSync(join(root, `src/demos/${demo}.tsx`), 'utf8');
    assert.match(source, new RegExp(`basePath='/demos/${demo}'`), `src/demos/${demo}.tsx should pass basePath`);
  }
});

test('demo routes are registered as non-exact so sub-app paths land on the same page', () => {
  const source = readFileSync(join(root, 'src/plugins/demo-routes.js'), 'utf8');
  assert.match(source, /exact:\s*false/, 'demo routes must not be exact');
  assert.match(source, /@site\/src\/demos\//, 'the plugin should own the components moved out of src/pages');

  const config = readFileSync(join(root, 'docusaurus.config.ts'), 'utf8');
  assert.match(config, /demo-routes\.js/, 'docusaurus.config.ts should register the demo routes plugin');
});

test('static hosting falls back to the demo host page for deep links', () => {
  const source = readFileSync(join(root, 'public/_redirects'), 'utf8');
  for (const demo of DEMOS) {
    assert.match(source, new RegExp(`/en/demos/${demo}/\\*\\s+/en/demos/${demo}\\s+200`));
    // Pages 的 rewrite 使用无扩展名目标，避免 HTML 规范化丢失深链。
    assert.match(
      source,
      new RegExp(`/demos/${demo}/\\*\\s+/demos/${demo}\\s+200`),
      `_redirects should rewrite /demos/${demo}/* to the built page`
    );
  }
});

test('orbit host syncs routes in both directions behind the shared protocol', () => {
  const source = readFileSync(join(root, 'src/components/DemoMicroAppClient.tsx'), 'utf8');
  // 协议本身（归一化、name 过滤、TTL 闸门）由 modules/orbit 的 host-route.spec.ts 覆盖，这里只锁接线
  assert.match(source, /useLocation/, 'host should read its own pathname from the Docusaurus router');
  assert.match(source, /emitHostRoute\(bus, name/, 'host should push its path down to the sub-app');
  assert.match(source, /subscribeSubRoute/, 'host should subscribe to the sub-app route reports');
  assert.match(source, /HostRouteSync/, 'host should gate reports through the TTL sync lock');
  // 裸 replaceState 不更新 react-router 的内部 location，useLocation() 会停在旧路径
  assert.match(source, /useHistory/, 'host should write back through the Docusaurus history');
  // 子应用的返回栈由原生 iframe history 维护，宿主再 push 会双份
  assert.match(source, /history\.replace\(next\)/, 'host should replace rather than push its URL');
  assert.doesNotMatch(source, /history\.replaceState/, 'host must not bypass react-router with raw replaceState');
  // 子应用起来之前 bus 上没有订阅者，初始路径必须搭 props 进去
  assert.match(source, /props:\s*current\.current/, 'initial route should ride on props');
});

test('sub-apps bind the orbit route adapter at bootstrap', () => {
  const files = [
    '../apps/dev-rx-angular/src/bootstrap.ts',
    '../apps/dev-rx-react/src/bootstrap.tsx',
    '../apps/dev-rx-vue/src/bootstrap.ts'
  ];

  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    assert.match(source, /bindOrbitRoute/, `${file} should bind the shared route adapter`);
  }
});

test('demo host consumes the in-repository runtime and explicit theme protocol', () => {
  const source = readFileSync(join(root, 'src/components/DemoMicroAppClient.tsx'), 'utf8');
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.match(source, /@aiao\/orbit/);
  assert.equal(manifest.dependencies['@aiao/orbit'], 'workspace:*');
  assert.equal(manifest.dependencies['wujie-react'], undefined);
  assert.doesNotMatch(source, /rewriteShadowCss|cssLoader|WujieReact/);

  assert.match(source, /runtime\.bus/);
  assert.match(source, /emitHostTheme/);
});

test('orbit host broadcasts theme changes only, initial theme rides on props', () => {
  const source = readFileSync(join(root, 'src/components/DemoMicroAppClient.tsx'), 'utf8');
  // 初始主题通过 props 传入，后续变更才通过 bus 下发。
  assert.match(
    source,
    /if\s*\(emittedTheme\.current !== next\)\s*\{[^}]*emitHostTheme\(bus, next\);/s,
    'emitHostTheme should be guarded by a change check'
  );
});

test('all embedded applications handshake before loading their framework bootstrap', () => {
  const files = [
    '../apps/dev-rx-angular/src/main.ts',
    '../apps/dev-rx-react/src/main.tsx',
    '../apps/dev-rx-vue/src/main.ts',
    '../benchmarks/src/main.tsx'
  ];
  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    assert.match(source, /connectOrbitClient\(\)\s*\.then/);
    assert.match(source, /await import\('\.\/bootstrap'\)/);
  }
});

test('orbit host applies theme change requests coming back from the sub-app', () => {
  const source = readFileSync(join(root, 'src/components/DemoMicroAppClient.tsx'), 'utf8');
  // 子应用里切主题要能带动整个文档站，回推走独立的 request 事件，不与下发通道共用
  assert.match(source, /subscribeThemeRequest/, 'host should subscribe to sub-app theme requests');
  // 直接 setAttribute 会被 Docusaurus 的 colorMode 状态覆盖，也不会持久化
  assert.match(source, /useColorMode/, 'host should write back through the Docusaurus colorMode API');
  assert.match(source, /setColorMode/, 'host should apply the requested theme via setColorMode');
});

test('sub-apps push theme changes back to the host on user-driven switches only', () => {
  const files = [
    '../modules/angular/src/services/theme.service.ts',
    '../apps/dev-rx-react/src/app/hooks/useTheme.ts',
    '../apps/dev-rx-vue/src/app/composables/useTheme.ts',
    '../benchmarks/src/hooks/useTheme.ts'
  ];

  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    assert.match(source, /requestHostTheme/, `${file} should push user-driven theme changes to the host`);
    // 回推必须留在用户动作路径上；写进 subscribeHostTheme 的回调就成环了
    assert.doesNotMatch(
      source,
      /subscribeHostTheme\([^)]*requestHostTheme/s,
      `${file} must not echo the host theme back to the host`
    );
  }
});

test('demo host auto-recreates the instance on sub-app reload or missed handshake', () => {
  const source = readFileSync(join(root, 'src/components/DemoMicroAppClient.tsx'), 'utf8');
  assert.match(source, /OrbitError/, 'host should recognise typed orbit errors');
  assert.match(source, /failure instanceof OrbitError/, 'host should only special-case orbit failures');
  assert.match(source, /failure\.code === 'NAVIGATION'/, 'host should auto-recover on navigation failures');
  assert.match(source, /failure\.code === 'LOAD_ERROR'/, 'host should auto-recover on missed handshakes');
  assert.match(
    source,
    /setAttempt\(value => value \+ 1\)/,
    'auto-recovery should rebuild through the same attempt channel as the manual reload button'
  );
  assert.match(source, /MAX_AUTO_RETRIES/, 'auto-recovery needs a consecutive-retry cap');
  assert.match(source, /RETRY_RESET_DELAY_MS/, 'the retry budget should reset after the instance runs steadily');
  assert.match(
    source,
    /autoRetries\.current = 0/,
    'a steady instance or a manual reload should reset the retry counter'
  );
  assert.match(
    source,
    /clearTimeout\(retryResetTimer\.current\)/,
    'a new failure should cancel the pending budget reset'
  );
  assert.match(
    source,
    /setError\(failure instanceof Error \? failure\.message : copy\('演示运行失败'\)\)/,
    'other failures should still reach the error overlay'
  );
});

test('sub-apps declare daisyUI root as :is(:host, :root) so standalone and Shadow DOM both get tokens', () => {
  const files = [
    '../apps/dev-rx-angular/src/styles.scss',
    '../apps/dev-rx-react/src/styles.css',
    '../apps/dev-rx-vue/src/styles.css',
    '../benchmarks/src/styles.css'
  ];

  for (const file of files) {
    const source = readFileSync(join(root, file), 'utf8');
    assert.match(source, /root:\s*':is\(:host, :root\)'/, `${file} should scope daisyUI to :is(:host, :root)`);
  }
});

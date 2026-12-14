import { existsSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, expect } from 'playwright/test';
import { contentTypes, outputRoot } from '../../apps/e2e/src/desktop-server.mjs';
import { desktopHeaders } from '../../apps/e2e/src/fixtures/artifact-server.mjs';
import { createHelpers } from '../../apps/e2e/src/harness/helpers.mjs';
import { clockOffsetBounds, sampleGatewayClock } from '../test-support/clock-calibration.mjs';
import { lanModelServer, latencySamples, overBudget, p95, pinHash, subscribeEvents } from './lan-support.mjs';

/**
 * A 机局域网验收采样（US-213 AC#14/16、US-215 AC#7、US-214 AC#12、US-219 AC#14）。
 * 环境变量：
 *   LAN_GATEWAY_URL  B 机网关 https 地址（必填）
 *   LAN_TS_URL       B 机时间戳端点（必填，lan-instrument.mjs 的 /events）
 *   LAN_PAIR_CODE    B 机配对码（Nx 运行必填；直接交互运行可从 stdin 输入）
 *   LAN_CERT         B 机证书路径（必填，按 SPKI 钉扎，不做全局信任）
 *   LAN_MODEL_PORT   A 机模型替身端口（默认 4599；B 机以 ANTHROPIC_BASE_URL 指向它）
 *   LAN_MODEL_BIND   A 机模型替身监听接口（默认 127.0.0.1，跨机填 A 机私网 IP）
 * 桌面在本机以生产来源 https://desktop.aiao.io 顶替（路由拦截 + 生产响应头）：
 * 工作台握手只信任该来源的宿主，且 TLS 网关要求 https 桌面来源。
 * 用法：
 *   LAN_GATEWAY_URL=... LAN_TS_URL=... LAN_CERT=... node gateway/browser/lan-latency.mjs [--skip text,permission,terminal,overlay,files]
 */

const env = name => {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
};

const DESKTOP = 'https://desktop.aiao.io';
const modelPort = Number(process.env.LAN_MODEL_PORT ?? 4599);
const skipArg = process.argv.findIndex(arg => arg.startsWith('--skip'));
const skip = new Set(
  (skipArg < 0 ? '' : (process.argv[skipArg].split('=')[1] ?? process.argv[skipArg + 1] ?? ''))
    .split(',')
    .filter(Boolean)
);
const alphabet = 'abcdefghijklmnopqrstuvwxyz0123';

/** 桌面正式构建顶替 desktop.aiao.io；响应头与 artifact server / 生产 _headers 一致。 */
function serveDesktopDist(route) {
  const request = route.request();
  const pathname = decodeURIComponent(new URL(request.url()).pathname);
  const candidate = normalize(join(outputRoot, pathname.endsWith('/') ? `${pathname}index.html` : pathname));
  const found = candidate.startsWith(`${outputRoot}/`) && existsSync(candidate) && statSync(candidate).isFile();
  if (!found && request.resourceType() !== 'document') return route.fulfill({ status: 404 });
  const file = found ? candidate : join(outputRoot, 'index.html');
  return route.fulfill({
    path: file,
    headers: {
      'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      ...desktopHeaders
    }
  });
}

function main() {
  let browser;
  let terminal;
  let events;
  let model;
  const netFails = [];
  const consoleErrors = [];
  return Promise.resolve()
    .then(async () => {
      const gatewayUrl = env('LAN_GATEWAY_URL');
      const tsUrl = env('LAN_TS_URL');
      const certPath = env('LAN_CERT');
      let codes = process.env.LAN_PAIR_CODE?.trim() ?? '';
      if (!codes && !process.stdin.isTTY) throw new Error('Set LAN_PAIR_CODE when running non-interactively');
      const segments = ['text', 'permission', 'terminal', 'overlay', 'files'];
      if ([...skip].some(segment => !segments.includes(segment)) || segments.every(segment => skip.has(segment)))
        throw new Error('Select at least one of text, permission, terminal, overlay, files');
      const codingEnabled = ['text', 'permission', 'overlay'].some(segment => !skip.has(segment));
      const kinds = ['text-delta', 'file-permission', 'pty-input', 'pty-output', 'overlay-captured', 'files-confirm'];
      events = subscribeEvents(tsUrl, kinds);
      await events.ready;
      if (!skip.has('text') || !skip.has('permission'))
        model = await lanModelServer(modelPort, process.env.LAN_MODEL_BIND ?? '127.0.0.1');
      /* 桌面以生产来源顶替（见文件头注释）。 */
      const gatewayHash = pinHash(certPath);
      browser = await chromium.launch({
        args: [
          '--disable-gpu',
          `--ignore-certificate-errors-spki-list=${gatewayHash}`,
          /* 公共 https 桌面页访问局域网/回环网关受本地网络访问（LNA）检查约束：真实用户会看到一次性授权提示，
             无头环境没有提示，等价地用特性开关放行（授权行为已在 LAN 验收套件文档记录）。 */
          '--disable-features=LocalNetworkAccessChecks'
        ]
      });
      const page = await browser.newPage({
        locale: 'en-US',
        serviceWorkers: 'block',
        viewport: { width: 1440, height: 900 }
      });
      page.on('requestfailed', request => {
        if (netFails.length < 50) netFails.push(`${request.url()} :: ${request.failure()?.errorText ?? 'unknown'}`);
      });
      page.on('console', message => {
        if (message.type() === 'error' && consoleErrors.length < 50) consoleErrors.push(message.text());
      });
      /* Playwright 路由按注册逆序匹配：过滤器先注册，desktop 的顶替路由后注册才能拿到请求。 */
      await page.route('**/*', route =>
        [DESKTOP, gatewayUrl].includes(new URL(route.request().url()).origin) ? route.continue() : route.abort()
      );
      await page.route(`${DESKTOP}/**`, serveDesktopDist);
      const { win, launch } = createHelpers(page);
      await page.goto(`${DESKTOP}/?boot=0`);
      await win('finder').waitFor();

      /* 配对码只在 B 机终端显示：默认逐次从 stdin 索取，也可一次给全 LAN_PAIR_CODE。 */
      const nextCode = async purpose => {
        const match = /\S+/u.exec(codes);
        if (match) {
          codes = codes.slice(match.index + match[0].length);
          return match[0];
        }
        terminal ??= createInterface({ input: process.stdin, output: process.stdout, terminal: false });
        process.stdout.write(`B 机回车生成配对码并粘贴（${purpose}）: `);
        for await (const line of terminal) {
          const code = line.trim();
          if (code) return code;
        }
        throw new Error('No pairing code provided');
      };

      await launch('Settings');
      const settings = win('settings');
      /* 现行设置面板：远程目标单独成节，先点「Add target」展开登记表单。 */
      await settings.locator('[data-sec="remote-targets"]').click();
      const pane = settings.getByRole('region', { name: 'Remote targets' });
      await pane.getByRole('button', { name: 'Add target', exact: true }).click();
      await pane.getByLabel('Target name').fill('LAN node');
      await pane.getByLabel('Operating system').fill('Linux');
      await pane.getByLabel('Gateway address').fill(gatewayUrl);
      if (codingEnabled) await pane.getByRole('checkbox', { name: 'Coding', exact: true }).check();
      if (!skip.has('overlay')) await pane.locator('input[value="overlay"]').check();
      if (!skip.has('terminal')) await pane.getByRole('checkbox', { name: 'Terminal', exact: true }).check();
      if (!skip.has('files')) await pane.getByRole('checkbox', { name: 'Files', exact: true }).check();
      await pane.getByLabel('I authorize this target and the selected capabilities').check();
      await pane.getByRole('button', { name: 'Register target' }).click();
      const row = pane.locator('[data-target-id]');
      await expect(row).toContainText('Disconnected');
      const connect = async (scope, purpose) => {
        /* 设置里的目标行先点「Pair…」才出现配对码输入框；应用窗口里直接就有。 */
        const pair = scope.getByRole('button', { name: 'Pair…', exact: true });
        if (await pair.count()) await pair.click();
        await scope.getByLabel('Pairing code').fill(await nextCode(purpose));
        const exchange = page.waitForResponse(
          response => response.url() === `${gatewayUrl}/pair` && response.request().method() === 'POST'
        );
        await scope.getByRole('button', { name: 'Connect', exact: true }).click();
        const paired = await exchange;
        if (!paired.ok()) throw new Error(`Pairing failed: ${paired.status()}`);
        return (await paired.json()).token;
      };
      let token;
      if (codingEnabled) {
        token = await connect(row, '目标登记配对');
        await expect(row).toContainText('Connected');
      }
      await settings.locator('.tl .c').click();
      let beforeClock = token && (await sampleGatewayClock(page, gatewayUrl, token));
      if (!skip.has('text') || !skip.has('permission')) await launch('cladue');

      const samples = {};
      const log = (measurement, result) => console.log(JSON.stringify({ measurement, ...result }));

      if (!skip.has('text')) {
        const app = win('coding');
        await expect(app.locator('[data-connected-target]')).toContainText(gatewayUrl);
        await expect(app.getByRole('status')).toHaveText('Connected');
        await app.evaluate(element => {
          window.__lanDeltas = [];
          const observer = new MutationObserver(() => {
            const text = element.querySelector('[data-reply]')?.textContent ?? '';
            const now = performance.timeOrigin + performance.now();
            while (window.__lanDeltas.length < text.length) window.__lanDeltas.push(now);
          });
          observer.observe(element, { subtree: true, childList: true, characterData: true });
        });
        await app.getByLabel('Message').fill('Stream the sample.');
        await app.getByRole('button', { name: 'Send', exact: true }).click();
        await expect(app.locator('[data-reply]')).toHaveText(alphabet, { timeout: 60_000 });
        await expect.poll(() => events['text-delta'].length, { timeout: 60_000 }).toBe(30);
        await expect(app.getByRole('status')).toHaveText('Connected');
        const rendered = await page.evaluate(() => window.__lanDeltas);
        const started = [...events['text-delta']];
        samples.text = {
          started: () => started,
          rendered,
          measurement: 'lan-sdk-text-to-dom',
          thresholdMs: 300
        };
      }

      if (!skip.has('permission')) {
        const app = win('coding');
        await expect(app.getByRole('status')).toHaveText('Connected');
        await app.evaluate(element => {
          window.__lanCards = [];
          const seen = new WeakSet();
          const visible = new IntersectionObserver(
            entries => {
              for (const entry of entries) {
                if (entry.intersectionRatio < 1) continue;
                window.__lanCards.push(performance.timeOrigin + entry.time);
                visible.unobserve(entry.target);
              }
            },
            { threshold: 1 }
          );
          new MutationObserver(() => {
            const option = element.querySelector('fieldset input');
            if (!option || seen.has(option)) return;
            seen.add(option);
            visible.observe(option);
          }).observe(element, { subtree: true, childList: true });
        });
        for (let index = 0; index < 30; index++) {
          const name = `sample-${index}.txt`;
          await app.getByLabel('Message').fill(`Create ${name}`);
          await app.getByRole('button', { name: 'Send', exact: true }).click();
          await expect.poll(() => page.evaluate(() => window.__lanCards.length), { timeout: 60_000 }).toBe(index + 1);
          await app.getByLabel('File name', { exact: true }).fill(name);
          await app.getByRole('button', { name: 'Allow creation', exact: true }).click();
          await expect(app.locator('article').last()).toContainText(`Created workspace/${name}`, { timeout: 60_000 });
          await expect(app.getByRole('status')).toHaveText('Connected');
        }
        const rendered = await page.evaluate(() => window.__lanCards);
        await expect.poll(() => events['file-permission'].length, { timeout: 60_000 }).toBe(30);
        samples.permission = {
          started: () => events['file-permission'],
          rendered,
          measurement: 'lan-sdk-file-permission-to-visible-control',
          thresholdMs: 300
        };
      }

      if (!skip.has('terminal')) {
        await launch('Terminal');
        const window = win('terminal');
        await window.getByRole('button', { name: 'Remote Shell…', exact: true }).click();
        const panel = window.locator('.terminal-remote-panel');
        const remote = panel.getByRole('combobox', { name: 'Target', exact: true });
        await remote.selectOption({ label: `LAN node · ${gatewayUrl}` });
        if (token) await panel.getByRole('button', { name: 'Connect', exact: true }).click();
        else token = await connect(panel, '终端配对');
        await expect(panel.getByRole('status')).toHaveText('Isolated remote shell connected.');
        beforeClock ??= await sampleGatewayClock(page, gatewayUrl, token);
        const input = panel.locator('.xterm-helper-textarea');
        const rows = panel.locator('.xterm-rows');
        const run = async command => {
          await input.focus();
          await page.keyboard.insertText(command);
          await page.keyboard.press('Enter');
        };
        await expect(rows).toContainText(/\$\s*$/u);
        const screen = panel.locator('.terminal-remote-screen');
        await screen.evaluate((element, letters) => {
          const keys = new Map();
          const output = new Map();
          element.addEventListener('aiao-terminal-rendered', () => {
            const at = performance.timeOrigin + performance.now();
            const text = element.querySelector('.xterm-rows')?.textContent ?? '';
            const matched = /LATENCY-KEY:([\da-z]*)/u.exec(text)?.[1] ?? '';
            if (letters.startsWith(matched)) for (const key of matched) if (!keys.has(key)) keys.set(key, at);
            for (const [, id] of text.matchAll(/LATENCY-OUT-(\d{2})/gu)) if (!output.has(id)) output.set(id, at);
          });
          window.lanShell = () => ({ keys: [...keys], output: [...output] });
        }, alphabet);
        await run(
          'stty -icanon echo; printf "\\nLATENCY-%s:" KEY; dd bs=1 count=30 of=/dev/null 2>/dev/null; stty icanon -echo; printf "\\nLATENCY-%s\\n" READY'
        );
        await expect(rows).toContainText('LATENCY-KEY:');
        for (let index = 0; index < 30; index++) {
          await page.keyboard.press(alphabet[index]);
          await expect(rows).toContainText(`LATENCY-KEY:${alphabet.slice(0, index + 1)}`);
          await expect.poll(() => page.evaluate(() => window.lanShell().keys.length)).toBe(index + 1);
        }
        await expect(rows).toContainText('LATENCY-READY');
        await run('i=0; while [ "$i" -lt 30 ]; do printf "LATENCY-OUT-%02d\\n" "$i"; i=$((i+1)); sleep 0.04; done');
        await expect(rows).toContainText('LATENCY-OUT-29', { timeout: 30_000 });
        await expect
          .poll(async () => {
            const rendered = await page.evaluate(() => window.lanShell());
            return [rendered.keys.length, rendered.output.length];
          })
          .toEqual([30, 30]);
        const rendered = await page.evaluate(() => window.lanShell());
        await expect.poll(() => events['pty-input'].length, { timeout: 30_000 }).toBe(30);
        await expect.poll(() => events['pty-output'].length, { timeout: 30_000 }).toBe(30);
        samples.terminal = rendered;
      }

      if (!skip.has('overlay')) {
        /* Live updates 需要已登记的本地配对仓库：补建与远程同一 origin 的仓库，再把
           编码窗口带到前面（check 有命中测试，被别的窗口遮住会超时）。 */
        await launch('GitHub Desktop');
        const app = win('github');
        await app.locator('[data-github-repository-menu]').click();
        const menu = app.locator('[data-github-repository-menu-popup]');
        await menu.getByRole('button', { name: 'Add', exact: true }).click();
        await menu.getByRole('menuitem', { name: 'Create New Repository…' }).click();
        await app.locator('[data-github-new-repository]').fill('Overlay LAN');
        await app.locator('[data-github-create]').click();
        await expect(app.locator('[data-github-repository-name]')).toHaveText('Overlay LAN');
        await expect(app.locator('[data-github-sync-action]')).toBeEnabled();
        await page.getByRole('menuitem', { name: 'Repository', exact: true }).click();
        await page.getByRole('menuitem', { name: 'Repository Settings…', exact: true }).click();
        const origin = app.getByRole('textbox', { name: 'Primary Remote Repository (origin) URL' });
        await origin.fill('https://github.com/example/notebook.git');
        await origin.press('Enter');
        await expect(origin).toHaveCount(0);
        const edit = async text => {
          const response = await fetch(new URL('/edit', tsUrl), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text }),
            signal: AbortSignal.timeout(10_000)
          });
          if (!response.ok) throw new Error(`Overlay fixture edit failed: ${response.status}`);
        };
        await edit('lan prime');
        await launch('cladue');
        const coding = win('coding');
        await coding.getByRole('button', { name: 'Workspace', exact: true }).click();
        /* 先让会话加载远程仓库身份，本地配对仓库匹配上后 Live updates 复选框才渲染。 */
        await coding.getByRole('button', { name: 'Check repository pairing' }).click();
        await expect(
          coding.getByRole('dialog', { name: 'Workspace', exact: true }).getByRole('listitem')
        ).toContainText('Overlay LAN');
        await coding.getByRole('checkbox', { name: 'Live updates' }).check();
        const row = coding.locator('[data-overlay-path="edit.txt"]');
        await expect(row).toContainText('Modified', { timeout: 60_000 });
        await row.evaluate(element => {
          window.__lanRows = [];
          new MutationObserver(() => {
            window.__lanRows.push([
              Number(element.dataset.overlayCaptured),
              performance.timeOrigin + performance.now()
            ]);
          }).observe(element, { attributes: true, attributeFilter: ['data-overlay-captured'] });
        });
        const captured = () => events['overlay-captured'].filter(event => event.path === 'edit.txt');
        await expect.poll(() => captured().length, { timeout: 60_000 }).toBe(1);
        for (let index = 0; index < 30; index++) {
          await edit(`lan sample ${index}`);
          await expect.poll(() => captured().length, { timeout: 60_000 }).toBe(index + 2);
          await expect.poll(() => page.evaluate(() => window.__lanRows.length), { timeout: 60_000 }).toBe(index + 1);
        }
        const rendered = await page.evaluate(() => window.__lanRows);
        samples.overlay = {
          started: () => captured().slice(1),
          rendered,
          identify: event => event.capturedAt,
          measurement: 'lan-overlay-capture-to-row',
          thresholdMs: 1000
        };
      }

      if (!skip.has('files')) {
        /* US-219 AC#14：网关发出确认卡（B 机时间戳）到卡上的「允许」按钮整个可见（A 机）。
           操作选远程内复制并一律拒绝，不在 B 机留下副本；卡按出现顺序与起算点一一对应。 */
        await launch('Remote Files');
        const app = win('remote-files');
        await app
          .getByRole('combobox', { name: 'Target', exact: true })
          .selectOption({ label: `LAN node · ${gatewayUrl}` });
        if (token) await app.getByRole('button', { name: 'Connect', exact: true }).click();
        else token = await connect(app, '远程文件配对');
        await expect(app.locator('[data-remote-files-status]')).toHaveText(
          'Connected. Showing the authorized folders.'
        );
        beforeClock ??= await sampleGatewayClock(page, gatewayUrl, token);
        const editFile = process.env.LAN_EDIT_FILE ?? 'edit.txt';
        await app.getByRole('searchbox', { name: 'Filter by name' }).fill(editFile);
        await app.getByRole('treeitem', { name: editFile, exact: true }).click();
        await app.evaluate(element => {
          window.__lanFileCards = [];
          const seen = new WeakSet();
          const visible = new IntersectionObserver(
            entries => {
              for (const entry of entries) {
                if (entry.intersectionRatio < 1) continue;
                window.__lanFileCards.push(performance.timeOrigin + entry.time);
                visible.unobserve(entry.target);
              }
            },
            { threshold: 1 }
          );
          new MutationObserver(() => {
            for (const allow of element.querySelectorAll('[data-remote-files-confirm] button[type="submit"]')) {
              if (seen.has(allow)) continue;
              seen.add(allow);
              visible.observe(allow);
            }
          }).observe(element, { subtree: true, childList: true });
        });
        const card = app.locator('[data-remote-files-confirm]');
        for (let index = 0; index < 30; index++) {
          await app.getByRole('button', { name: 'Duplicate', exact: true }).click();
          await expect
            .poll(() => page.evaluate(() => window.__lanFileCards.length), { timeout: 60_000 })
            .toBe(index + 1);
          await card.getByRole('button', { name: 'Deny', exact: true }).click();
          await expect(card).toHaveCount(0);
          await expect(app.locator('[data-remote-transfer]').first()).toHaveAttribute('data-status', 'failed');
        }
        const rendered = await page.evaluate(() => window.__lanFileCards);
        await expect.poll(() => events['files-confirm'].length, { timeout: 60_000 }).toBe(30);
        samples.files = {
          started: () => events['files-confirm'],
          rendered,
          measurement: 'lan-files-confirm-to-visible-card',
          thresholdMs: 300
        };
      }

      const afterClock = await sampleGatewayClock(page, gatewayUrl, token);
      const beforeBounds = clockOffsetBounds(beforeClock);
      const afterBounds = clockOffsetBounds(afterClock);
      clockOffsetBounds([...beforeClock, ...afterClock]);
      const bounds = { upperMs: Math.max(beforeBounds.upperMs, afterBounds.upperMs) };
      log('lan-clock-calibration', { beforeClock, afterClock, beforeBounds, afterBounds, ...bounds });
      if (events.invalid || events.disconnected) throw new Error('Timestamp stream interrupted or invalid');
      const results = {};
      for (const [segment, sample] of Object.entries(samples)) {
        if (segment === 'terminal') continue;
        const { started, rendered, identify, thresholdMs, measurement } = sample;
        const samplesMs = latencySamples(started(), rendered, bounds, identify);
        results[segment] = { samplesMs, p95Ms: p95(samplesMs), thresholdMs };
        log(measurement, results[segment]);
      }
      if (samples.terminal) {
        const keyMs = latencySamples(events['pty-input'], samples.terminal.keys, bounds, event => event.key);
        const outputMs = latencySamples(events['pty-output'], samples.terminal.output, bounds, event => event.id);
        results.terminal = { keyMs, outputMs, p95Ms: { key: p95(keyMs), output: p95(outputMs) }, thresholdMs: 300 };
        log('lan-terminal-echo', results.terminal);
      }
      const summary = Object.fromEntries(Object.entries(results).map(([segment, result]) => [segment, result.p95Ms]));
      log('lan-acceptance-summary', { browser: browser.version(), segments: summary, skipped: [...skip], ...bounds });
      const failures = Object.entries(results).filter(([, result]) => overBudget(result.p95Ms, result.thresholdMs));
      if (failures.length) {
        console.error('超过阈值的段: ' + failures.map(([segment]) => segment).join(', '));
        process.exitCode = 1;
      }
    })
    .catch(error => {
      console.error(error instanceof Error ? error.message : error);
      if (events)
        console.error(
          '时间戳计数:',
          JSON.stringify(
            Object.fromEntries(
              Object.entries(events)
                .filter(([, entries]) => Array.isArray(entries))
                .map(([kind, entries]) => [kind, entries.length])
            )
          )
        );
      if (netFails.length) console.error('网络失败:\n' + netFails.join('\n'));
      if (consoleErrors.length) console.error('页面错误:\n' + consoleErrors.join('\n'));
      process.exitCode = 1;
    })
    .finally(async () => {
      await browser?.close().catch(() => undefined);
      terminal?.close();
      events?.close();
      if (model) {
        model.closeAllConnections();
        await model[Symbol.asyncDispose]();
      }
    });
}

main();

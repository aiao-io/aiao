import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer, type ViteDevServer } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { rxClientGeneratorVitePlugin } from '../../plugins/vite.js';

const rxEntry = fileURLToPath(new URL('../../../../rx/src/index.ts', import.meta.url));

const pathExists = async (filePath: string): Promise<boolean> => {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
};

/** 负载下（发布前置的全量并行）一次重新生成就要十几秒：CI 放宽等待，本机照旧 */
const SETTLE_MS = process.env['CI'] ? 50_000 : 30_000;

const waitFor = async (assertion: () => Promise<void>, timeout = SETTLE_MS): Promise<void> => {
  const deadline = Date.now() + timeout;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      await assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  throw lastError;
};

const entitySource = (propertyName?: string): string => `
  import { Entity, PropertyType } from '@aiao/rx';

  @Entity({
    name: 'Widget',
    properties: [
      ${propertyName ? `{ name: '${propertyName}', type: PropertyType.string }` : ''}
    ]
  })
  export class Widget {}
`;

const createFixture = async (): Promise<{
  root: string;
  entityFile: string;
  generatedDeclaration: string;
}> => {
  const root = await mkdtemp(path.join(tmpdir(), 'rx-client-generator-vite-'));
  const entityDir = path.join(root, 'entities');
  const sourceDir = path.join(root, 'src');
  const generatedDir = path.join(sourceDir, 'generated');
  const entityFile = path.join(entityDir, 'Widget.ts');
  await Promise.all([mkdir(entityDir, { recursive: true }), mkdir(sourceDir, { recursive: true })]);
  await Promise.all([
    writeFile(entityFile, entitySource(), 'utf8'),
    writeFile(
      path.join(sourceDir, 'main.ts'),
      "import { ENTITIES } from './generated/index.js';\nexport const entityCount = ENTITIES.length;\n",
      'utf8'
    ),
    writeFile(path.join(root, 'index.html'), '<script type="module" src="/src/main.ts"></script>\n', 'utf8')
  ]);
  return {
    root,
    entityFile,
    generatedDeclaration: path.join(generatedDir, 'index.d.ts')
  };
};

describe('rxClientGeneratorVitePlugin integration', () => {
  const roots: string[] = [];
  const servers: ViteDevServer[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(server => server.close()));
    await Promise.all(roots.splice(0).map(root => rm(root, { force: true, recursive: true })));
  });

  it('generates before a first build resolves generated imports', async () => {
    const fixture = await createFixture();
    roots.push(fixture.root);

    await build({
      configFile: false,
      root: fixture.root,
      logLevel: 'silent',
      resolve: { alias: { '@aiao/rx': rxEntry } },
      plugins: [
        rxClientGeneratorVitePlugin({
          entities: [fixture.entityFile],
          outDir: path.join(fixture.root, 'src/generated')
        })
      ],
      build: { outDir: path.join(fixture.root, 'dist') }
    });

    expect(await pathExists(fixture.generatedDeclaration)).toBe(true);
    expect(await pathExists(path.join(fixture.root, 'dist/index.html'))).toBe(true);
  });

  it('rebuilds serially on consecutive entity changes and triggers full reload', async () => {
    const fixture = await createFixture();
    roots.push(fixture.root);
    const server = await createServer({
      configFile: false,
      root: fixture.root,
      logLevel: 'silent',
      resolve: { alias: { '@aiao/rx': rxEntry } },
      // 用例只看插件的重新生成与整页刷新：依赖预构建在后台往 .vite/deps_temp_* 写，关服务器不等它，
      // 拆夹具时删目录会撞上 ENOTEMPTY。关掉自动发现、不列 include 即整个关掉预构建
      optimizeDeps: { noDiscovery: true },
      plugins: [
        rxClientGeneratorVitePlugin({
          entities: [fixture.entityFile],
          outDir: path.join(fixture.root, 'src/generated')
        })
      ]
    });
    servers.push(server);
    await server.listen();
    const send = vi.spyOn(server.ws, 'send');
    // 监听器的初次扫描是异步的：没盯上实体文件之前改它，这次改动会被漏掉。监听表按真实路径登记（macOS 的临时目录是符号链接）
    const entityDir = await realpath(path.dirname(fixture.entityFile));
    await waitFor(async () => {
      expect(server.watcher.getWatched()[entityDir]).toContain(path.basename(fixture.entityFile));
    });

    expect(await readFile(fixture.generatedDeclaration, 'utf8')).not.toContain('title: string;');

    await writeFile(fixture.entityFile, entitySource('title'), 'utf8');
    await waitFor(async () => {
      expect(await readFile(fixture.generatedDeclaration, 'utf8')).toContain('title: string;');
    });

    await writeFile(fixture.entityFile, entitySource('name'), 'utf8');
    await waitFor(async () => {
      const declaration = await readFile(fixture.generatedDeclaration, 'utf8');
      expect(declaration).toContain('name: string;');
      expect(declaration).not.toContain('title: string;');
    });

    expect(send).toHaveBeenCalledWith({ type: 'full-reload' });
  });

  it('propagates initial generation failures from the Vite build', async () => {
    const fixture = await createFixture();
    roots.push(fixture.root);
    await writeFile(fixture.entityFile, '@Entity({ name: }) class Broken {}', 'utf8');

    await expect(
      build({
        configFile: false,
        root: fixture.root,
        logLevel: 'silent',
        plugins: [
          rxClientGeneratorVitePlugin({
            entities: [fixture.entityFile],
            outDir: path.join(fixture.root, 'src/generated')
          })
        ],
        build: { outDir: path.join(fixture.root, 'dist') }
      })
    ).rejects.toThrow();

    expect(await pathExists(path.join(fixture.root, 'dist/index.html'))).toBe(false);
  });
});

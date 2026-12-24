import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * 入口核对（ADMIN-US-281 AC#13）：协作包的集成用例、契约栈夹具、基准脚本、全栈用例的测试服务、本地开发的准备脚本与部署脚本，
 * 都经安装清单（`src/server/install.ts`）先装平台的日志同步 SQL、再装产品迁移。没有任何入口绕过它只装产品迁移，
 * 也没有任何入口装平台的测试夹具或 demo 的 SQL。
 *
 * 判定「绕过」：导入或成员调用 `applyMigrations`、调用旧的 `migrate` 目标（现名与改名前的项目名都算）或 `bootstrap.js --migrate`、
 * 引用平台的整套初始化脚本 `init-db.sh` 或测试夹具 `03-business-tables.sql`。放行的只有迁移函数自己的定义与单测、安装清单，
 * 以及安装用例里故意造「只装了产品迁移的库」的那一处夹具。
 */
const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const scanned = [
  'packages/rx-collaboration/src',
  'packages/rx-collaboration/scripts',
  'rx-admin-template/apps/fullstack-e2e/e2e',
  'rx-admin-template/scripts',
  'rx-admin-template/deploy/scripts'
];
const allowed = new Set([
  'packages/rx-collaboration/src/server/migrate.ts',
  'packages/rx-collaboration/src/server/migrate.spec.ts',
  'packages/rx-collaboration/src/server/install.ts',
  'packages/rx-collaboration/src/server/install.integration.spec.ts'
]);
const bypasses: readonly [string, RegExp][] = [
  ['导入 applyMigrations', /import\s*\{[^}]*\bapplyMigrations\b[^}]*\}\s*from/],
  ['调用 applyMigrations', /\.applyMigrations\s*\(/],
  ['旧的 migrate 目标', /(admin|rx)-collaboration:migrate\b/],
  ['旧的 bootstrap --migrate', /bootstrap\.js['"]?\s*,?\s*['"]?--migrate\b/],
  ['平台的整套初始化脚本 init-db.sh', /init-db\.sh/],
  ['平台的测试夹具 03-business-tables.sql', /03-business-tables\.sql/]
];
const sourceFile = /\.(ts|mts|mjs|js|sh)$/;

/** 逐个文件找绕过安装清单的入口，返回「文件：原因」。 */
export function findBypasses(root: string, directories: readonly string[], allow: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const walk = (relative: string) => {
    const absolute = path.join(root, relative);
    for (const name of readdirSync(absolute)) {
      if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue;
      const child = path.posix.join(relative, name);
      if (statSync(path.join(root, child)).isDirectory()) walk(child);
      else if (sourceFile.test(name) && !allow.has(child)) {
        const text = readFileSync(path.join(root, child), 'utf8');
        for (const [reason, pattern] of bypasses) if (pattern.test(text)) found.push(`${child}：${reason}`);
      }
    }
  };
  for (const directory of directories) walk(directory);
  return found;
}

const scratch: string[] = [];
afterEach(() => {
  for (const directory of scratch.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe('入口核对：没有任何入口绕过安装清单（ADMIN-US-281 AC#13）', () => {
  it('协作包、本地开发与部署脚本里的每个入口都经安装清单', () => {
    expect(findBypasses(workspace, scanned, allowed)).toEqual([]);
  });

  it('夹具：加一个只调用 applyMigrations() 的入口，核对失败并指出文件', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'install-entries-'));
    scratch.push(root);
    mkdirSync(path.join(root, 'packages/rx-collaboration/src/server'), { recursive: true });
    writeFileSync(
      path.join(root, 'packages/rx-collaboration/src/server/shortcut.integration.spec.ts'),
      "import { applyMigrations } from './migrate.js';\nawait applyMigrations(pool);\n"
    );
    mkdirSync(path.join(root, 'scripts'), { recursive: true });
    writeFileSync(
      path.join(root, 'scripts/seed.mjs'),
      "await server.applyMigrations(pool);\nexec('docker/init-db.sh');\n"
    );
    expect(findBypasses(root, ['packages/rx-collaboration/src', 'scripts'], new Set())).toEqual([
      'packages/rx-collaboration/src/server/shortcut.integration.spec.ts：导入 applyMigrations',
      'scripts/seed.mjs：调用 applyMigrations',
      'scripts/seed.mjs：平台的整套初始化脚本 init-db.sh'
    ]);
  });
});

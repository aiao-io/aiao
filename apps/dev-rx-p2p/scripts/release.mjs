/**
 * 发布 Worker 与网页（同一个 Worker 版本，一起上线），并把回滚点记进 requirements/evidence/releases.json。
 *
 *   pnpm nx run dev-rx-p2p:deploy-check                    # 只检查，不登录、不改线上
 *   pnpm nx run dev-rx-p2p:deploy                          # 正式发布，要先 `wrangler login`
 *   pnpm nx run dev-rx-p2p:deploy --new-worker=<name>      # 改名后第一次发布，见 worker-rename-checklist.md
 *
 * 先由 Nx 完成正式构建。流程与各项检查见 release-flow.mjs，上线顺序见 requirements/plans/launch-checklist.md。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';
import { release } from './release-flow.mjs';

const appDir = fileURLToPath(new URL('..', import.meta.url));
const recordsPath = join(appDir, 'requirements/evidence/releases.json');
const WRANGLER = join(appDir, 'node_modules/.bin/wrangler');

const { values: options } = parseArgs({
  options: { 'dry-run': { type: 'boolean', default: false }, 'new-worker': { type: 'string' } }
});

const run = (file, args, extra = {}) => execFileSync(file, args, { cwd: appDir, encoding: 'utf8', ...extra });

const inTemporary = use => {
  const directory = mkdtempSync(join(tmpdir(), 'p2p-release-'));
  try {
    return use(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

const readConfig = () => {
  const path = join(appDir, 'wrangler.jsonc');
  const { config, error } = ts.parseConfigFileTextToJson(path, readFileSync(path, 'utf8'));
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return config;
};

const readDist = config => {
  const directory = join(appDir, config.assets.directory);
  const files = readdirSync(directory, { recursive: true }).map(file => file.split(sep).join('/'));
  return { files, indexHtml: readFileSync(join(directory, 'index.html'), 'utf8') };
};

const succeeds = (file, args) => {
  try {
    run(file, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

const readGit = () => ({
  clean: run('git', ['status', '--porcelain']) === '',
  onMain: succeeds('git', ['merge-base', '--is-ancestor', 'HEAD', 'origin/main'])
});

const wrangler = {
  dryRun: () => inTemporary(outdir => run(WRANGLER, ['deploy', '--dry-run', '--outdir', outdir], { stdio: 'inherit' })),
  secretNames: () => JSON.parse(run(WRANGLER, ['secret', 'list'])).map(secret => secret.name),
  status: () => JSON.parse(run(WRANGLER, ['deployments', 'status', '--json'])),
  deploy: commit =>
    inTemporary(directory => {
      const output = join(directory, 'output.ndjson');
      run(WRANGLER, ['deploy', '--tag', commit.slice(0, 8), '--message', `dev-rx-p2p ${commit}`], {
        stdio: 'inherit',
        env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: output }
      });
      const lines = readFileSync(output, 'utf8').trim().split('\n');
      const deployed = lines.map(line => JSON.parse(line)).find(line => line.type === 'deploy');
      if (!deployed?.version_id)
        throw new Error('wrangler 没有报告版本号：用 `wrangler deployments status` 核对线上版本');
      return { versionId: deployed.version_id, targets: deployed.targets ?? [] };
    })
};

if (!options['dry-run']) run('git', ['fetch', 'origin', 'main'], { stdio: 'inherit' });
const config = readConfig();
const records = JSON.parse(readFileSync(recordsPath, 'utf8'));
const upgradeSql = run(process.execPath, [join(appDir, 'scripts/supabase-setup-sql.mjs'), '--upgrade'], {
  maxBuffer: 1 << 26
});

try {
  await release(
    {
      config,
      latest: records[0],
      dist: readDist(config),
      git: readGit(),
      commit: run('git', ['rev-parse', 'HEAD']).trim(),
      schemaSha256: createHash('sha256').update(upgradeSql).digest('hex'),
      dryRun: options['dry-run'],
      newWorker: options['new-worker']
    },
    {
      wrangler,
      fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }),
      wait,
      now: () => new Date().toISOString(),
      log: message => console.log(message),
      record: entry => writeFileSync(recordsPath, `${JSON.stringify([entry, ...records], null, 2)}\n`)
    }
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

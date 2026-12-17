/**
 * 证据输出目录的参数解析与校验（ADMIN-US-217，`collect-evidence.mjs` 用）。
 *
 * 写证据之前要把输出目录清空，所以先确认「清空」不会伤到别的东西：
 * - 目标不存在或是空目录：直接写，不删任何东西（CI 把证据写到 `$RUNNER_TEMP` 下的新目录就是这种）；
 * - 目标非空：只有在 `deploy/evidence/` 之下（不含它本身）、并且显式加了 `--force` 才先清空再写；
 *   在 `deploy/evidence/` 之外的非空目录（拼错的 `--out`，如 `~`）一律拒绝，加 `--force` 也不行；
 * - 默认目录 `deploy/evidence/local-preview-<日期>` 同一天重跑时它已经有内容（可能是已入库的证据）：不静默抹掉，
 *   拒绝并提示换目录或显式 `--force`。
 * 校验在读取任何验收结果、删除任何东西之前完成。
 */
import { lstat, readdir } from 'node:fs/promises';
import path from 'node:path';

const usage = '用法：collect-evidence.mjs [--out <目录>] [--force]';

/**
 * 解析命令行参数（不含 node 与脚本路径）：`--out <目录>` 与 `--force`。`--out` 缺值（最后一个参数、后面紧跟另一个选项、空串）、
 * 重复、未知参数（含 `--out=<目录>` 写法）都直接报错：悄悄忽略 `--out` 会让证据落到默认目录。
 * @param {string[]} argv
 * @returns {{ out: string | null, force: boolean }}
 */
export function parseEvidenceArgs(argv) {
  let out = null;
  let force = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--force') force = true;
    else if (arg === '--out') {
      if (out !== null) throw new Error('--out 只能指定一次');
      const value = argv[index + 1];
      if (value === undefined || value === '' || value.startsWith('--'))
        throw new Error('--out 需要一个目录，例如 --out deploy/evidence/local-preview-2026-12-10');
      out = value;
      index += 1;
    } else throw new Error(`未知参数：${arg}。${usage}`);
  }
  return { out, force };
}

/**
 * 目标目录的现状：`missing`（不存在）、`empty`（空目录）、`populated`（有内容的目录）、`not-directory`（文件或符号链接，
 * 不跟随链接，免得经它清空别处）。
 * @param {string} dir
 * @returns {Promise<'missing' | 'empty' | 'populated' | 'not-directory'>}
 */
export async function inspectEvidenceTarget(dir) {
  const info = await lstat(dir).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (info === null) return 'missing';
  if (!info.isDirectory()) return 'not-directory';
  return (await readdir(dir)).length === 0 ? 'empty' : 'populated';
}

/** `target` 是否严格在 `root` 之下（`root` 本身与同名前缀的兄弟目录都不算）。 */
function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative !== '' && relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/**
 * 决定证据写到哪里、写之前要不要先清空它；不满足上面的规则就报错，什么都不删。
 * @param {{ out: string | null, force: boolean }} args {@link parseEvidenceArgs} 的结果
 * @param {{ evidenceRoot: string, date: string, cwd?: string }} context `evidenceRoot` 是 `deploy/evidence/`，`date` 是默认目录名里的日期
 * @param {(dir: string) => Promise<string>} [inspect] 读目标现状（单测注入）
 * @returns {Promise<{ out: string, replace: boolean }>} `replace` 为 true 时要先清空 `out`
 */
export async function planEvidenceOutput(
  { out, force },
  { evidenceRoot, date, cwd = process.cwd() },
  inspect = inspectEvidenceTarget
) {
  const target = out === null ? path.join(evidenceRoot, `local-preview-${date}`) : path.resolve(cwd, out);
  const state = await inspect(target);
  if (state === 'not-directory') throw new Error(`证据输出路径 ${target} 已存在且不是目录，拒绝覆盖`);
  if (state !== 'populated') return { out: target, replace: false };
  if (!isInside(evidenceRoot, target))
    throw new Error(
      `证据输出目录 ${target} 非空且不在 deploy/evidence/ 之下（deploy/evidence/ 本身也不行），拒绝清空；请换一个不存在或为空的目录`
    );
  if (!force)
    throw new Error(
      `证据输出目录 ${target} 已有内容，不会静默覆盖；换一个 --out，或确认要重新生成时加 --force（会先清空该目录）`
    );
  return { out: target, replace: true };
}

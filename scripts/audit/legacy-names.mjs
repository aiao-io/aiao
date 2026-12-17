#!/usr/bin/env node
/**
 * 旧名账本审计：`rxdb` / `RxDB`（rxdb → rx 改名前的名字）只许出现在账本登记过的地方。
 *
 * 为什么要有它：改名靠一次性的批量替换完成，之后没有任何东西拦住「某处又写回旧名」，也没有任何东西
 * 拦住「某个落盘值被顺手改掉」。`requirements/api-baseline` 只记导出名不记常量值，改了落盘常量不会红。
 * 账本是 `requirements/persisted-identifiers.json`（与 `persisted-identifiers.mjs` 共用一份）：
 *
 * - `entries` 里 `state: "frozen"` 的条目是冻结的落盘值（改名即破坏存量数据）。**必须**仍在第一个
 *   `canonicalFiles` 里——有人把它改掉同样报错。
 * - `legacyNameGate.exemptPaths`：整个文件按历史记录处理（证据、更新日志、改名方案、迁移页、旧标签布局脚本……）。
 * - `legacyNameGate.legacyModules`：迁移模块与「模拟旧库」的测试夹具，旧名是它们的输入。
 * - `legacyNameGate.exemptLinePatterns`：同一行里出现这些模式就放行（上游 RxDB 的致谢与对比、旧包名、旧域名、
 *   旧仓库名、明说「旧名 / LEGACY_ / 改名前」的行）。
 *
 * 用法：`node scripts/audit/legacy-names.mjs [--check] [--list]`
 * `--check` 有违规时以非零状态退出；`--list` 打印全部违规（默认只打前 40 条）。
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LEDGER_PATH = 'requirements/persisted-identifiers.json';
const TEXT_EXTENSIONS = new Set(
  'ts tsx js mjs cjs mts cts json jsonc md mdx sql sh yml yaml toml rs html css scss vue txt env conf plist xml svg tpl njk'.split(
    ' '
  )
);

/**
 * 把账本里的 glob 编译成正则。支持 `**`（任意层目录）与 `*`（单层内任意字符）。
 *
 * @param glob - 相对仓库根的路径模式
 */
export function globToRegExp(glob) {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '\uE000')
    .replace(/\*\*/g, '\uE001')
    .replace(/\*/g, '[^/]*')
    .replace(/\uE000/g, '(?:.*/)?')
    .replace(/\uE001/g, '.*');
  return new RegExp(`^${escaped}$`);
}

/**
 * 在文件集合里找出账本没有覆盖的旧名。
 *
 * @param files - 路径 → 文本
 * @param ledger - 账本（`requirements/legacy-name-ledger.json` 的内容）
 * @returns 违规列表与冻结值检查结果
 */
export function auditLegacyNames(files, ledger) {
  const exempt = [...ledger.exemptPaths, ...ledger.legacyModules].map(globToRegExp);
  const frozen = ledger.frozen.map(entry => new RegExp(entry.pattern, 'g'));
  const linePatterns = ledger.exemptLinePatterns.map(pattern => new RegExp(pattern, 'g'));
  const violations = [];
  for (const [file, text] of files) {
    if (exempt.some(re => re.test(file))) continue;
    if (!/rxdb/i.test(text)) continue;
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
      let line = lines[index];
      if (!/rxdb/i.test(line)) continue;
      for (const re of linePatterns) line = line.replace(re, '');
      for (const re of frozen) line = line.replace(re, '');
      if (/rxdb/i.test(line)) violations.push({ file, line: index + 1, text: lines[index].trim().slice(0, 160) });
    }
  }
  const missingFrozen = ledger.frozen.filter(entry => {
    const text = files.get(entry.mustExistIn);
    return text === undefined || !new RegExp(entry.pattern).test(text);
  });
  return { violations, missingFrozen };
}

function loadTrackedTextFiles() {
  const names = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 1 << 28 })
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const files = new Map();
  for (const name of names) {
    const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
    if (!TEXT_EXTENSIONS.has(ext)) continue;
    try {
      files.set(name, readFileSync(path.join(ROOT, name), 'utf8'));
    } catch {
      // 已删除但尚未暂存的文件：不在工作区就不审
    }
  }
  return files;
}

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 从账本取出闸门配置：冻结值来自 `state: "frozen"` 的条目，其余在 `legacyNameGate`。
 *
 * @param ledger - `requirements/persisted-identifiers.json` 的内容
 */
export function configFromLedger(ledger) {
  const gate = ledger.legacyNameGate ?? {};
  return {
    frozen: ledger.entries
      .filter(entry => entry.state === 'frozen')
      .map(entry => ({
        pattern: escapeRegExp(entry.old),
        mustExistIn: entry.canonicalFiles[0],
        reason: entry.note ?? entry.id
      })),
    exemptPaths: gate.exemptPaths ?? [],
    legacyModules: gate.legacyModules ?? [],
    exemptLinePatterns: gate.exemptLinePatterns ?? []
  };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const ledger = configFromLedger(JSON.parse(readFileSync(path.join(ROOT, LEDGER_PATH), 'utf8')));
  const files = loadTrackedTextFiles();
  const { violations, missingFrozen } = auditLegacyNames(files, ledger);
  if (missingFrozen.length > 0) {
    console.error('❌ 冻结的落盘值不在账本指定的文件里（被改名或被删了？这类值改了会破坏已落盘的数据）：');
    for (const entry of missingFrozen)
      console.error(`   ${entry.pattern}  应在 ${entry.mustExistIn}  — ${entry.reason}`);
  }
  if (violations.length > 0) {
    console.error(`❌ ${violations.length} 处旧名没有登记在 ${LEDGER_PATH}：`);
    const shown = args.has('--list') ? violations : violations.slice(0, 40);
    for (const v of shown) console.error(`   ${v.file}:${v.line}  ${v.text}`);
    if (shown.length < violations.length)
      console.error(`   … 另有 ${violations.length - shown.length} 处（--list 看全部）`);
    console.error('   处理办法：改成现名；确属历史记录、迁移输入或冻结值，就把它登记进账本并写明理由。');
  }
  if (violations.length === 0 && missingFrozen.length === 0) {
    console.log(`✅ 旧名只出现在账本登记过的地方（扫描 ${files.size} 个文本文件）。`);
    return;
  }
  if (args.has('--check')) process.exit(1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

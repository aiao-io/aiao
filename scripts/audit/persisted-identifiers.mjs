/**
 * 落盘与跨进程标识符账本门禁。
 *
 * 这道检查不尝试用裸 grep 判断「rxdb 是否清零」：旧值有的要双读兼容，有的参与哈希/编码必须冻结，
 * 还有一部分只是上游或历史证据。它只认 requirements/persisted-identifiers.json 里的登记，先保证
 * 每个高风险值都有真实代码锚点，后续每完成一组迁移再收紧 state。
 */

import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MANIFEST_PATH = 'requirements/persisted-identifiers.json';
export const LEVELS = new Set(['A', 'C', 'D']);
export const STATES = new Set(['pending', 'compat-read', 'frozen', 'migrated']);

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '../..');

const isText = content => !content.includes('\u0000');

const listRepositoryFiles = root =>
  execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  })
    .split('\u0000')
    .filter(Boolean);

const readRepositoryTexts = async (root, files) => {
  const texts = new Map();
  for (const relative of files) {
    const content = await readFile(path.join(root, relative), 'utf8').catch(() => null);
    if (content !== null && isText(content)) texts.set(relative, content);
  }
  return texts;
};

const countOccurrences = (text, literal) => {
  let count = 0;
  let offset = 0;
  while (true) {
    const index = text.indexOf(literal, offset);
    if (index < 0) return count;
    count += 1;
    offset = index + literal.length;
  }
};

export function validateManifest(manifest) {
  const errors = [];
  if (manifest === null || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return ['manifest must be a JSON object'];
  }
  if (manifest.version !== 1) errors.push('version must be 1');
  if (typeof manifest.baseline !== 'string' || manifest.baseline.length === 0) errors.push('baseline is required');
  if (!Array.isArray(manifest.entries)) {
    errors.push('entries must be an array');
    return errors;
  }

  const ids = new Set();
  for (const [index, entry] of manifest.entries.entries()) {
    const label = `entries[${index}]`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${label} must be an object`);
      continue;
    }
    if (typeof entry.id !== 'string' || entry.id.length === 0) errors.push(`${label}.id is required`);
    else if (ids.has(entry.id)) errors.push(`${label}.id duplicates ${entry.id}`);
    else ids.add(entry.id);
    if (!LEVELS.has(entry.level)) errors.push(`${label}.level must be A, C or D`);
    if (!STATES.has(entry.state)) errors.push(`${label}.state is invalid`);
    if (typeof entry.old !== 'string' || entry.old.length === 0) errors.push(`${label}.old is required`);
    if (entry.target !== undefined && typeof entry.target !== 'string') errors.push(`${label}.target must be a string`);
    if (!Array.isArray(entry.canonicalFiles) || entry.canonicalFiles.length === 0) {
      errors.push(`${label}.canonicalFiles must not be empty`);
    }
  }
  return errors;
}

/**
 * @param {Record<string, unknown>} manifest
 * @param {Map<string, string>} texts
 */
export function auditTexts(manifest, texts) {
  const errors = [];
  const report = [];
  for (const entry of manifest.entries ?? []) {
    const matches = [];
    for (const [file, text] of texts) {
      const count = countOccurrences(text, entry.old);
      if (count > 0) matches.push({ file, count });
    }
    const canonical = new Set(entry.canonicalFiles ?? []);
    const missingCanonical = [...canonical].filter(file => !matches.some(match => match.file === file));
    if (entry.state !== 'migrated' && missingCanonical.length > 0) {
      errors.push(`${entry.id}: old value ${JSON.stringify(entry.old)} is missing from ${missingCanonical.join(', ')}`);
    }
    if (entry.state === 'migrated' && entry.target === undefined) {
      errors.push(`${entry.id}: migrated entries must declare target`);
    }
    report.push({
      id: entry.id,
      level: entry.level,
      state: entry.state,
      old: entry.old,
      target: entry.target,
      matches
    });
  }
  return { errors, report };
}

export async function auditRepository(root = REPO_ROOT) {
  const manifest = JSON.parse(await readFile(path.join(root, MANIFEST_PATH), 'utf8'));
  const manifestErrors = validateManifest(manifest);
  if (manifestErrors.length > 0) return { errors: manifestErrors, report: [], manifest };
  const texts = await readRepositoryTexts(root, listRepositoryFiles(root));
  const result = auditTexts(manifest, texts);
  return { ...result, errors: result.errors, manifest };
}

const main = async () => {
  const args = new Set(process.argv.slice(2));
  if (!args.has('--check')) throw new Error('Usage: node scripts/audit/persisted-identifiers.mjs --check [--report]');
  const result = await auditRepository();
  if (result.errors.length > 0) {
    console.error('❌ persisted identifier ledger failed:');
    for (const error of result.errors) console.error(`   ${error}`);
    process.exitCode = 1;
    return;
  }
  const totalMatches = result.report.reduce(
    (total, entry) => total + entry.matches.reduce((sum, match) => sum + match.count, 0),
    0
  );
  console.log(
    `✅ persisted identifier ledger passed (${result.report.length} entries, ${totalMatches} registered matches).`
  );
  if (args.has('--report')) {
    for (const entry of result.report) {
      const files = entry.matches
        .slice(0, 5)
        .map(match => `${match.file}×${match.count}`)
        .join(', ');
      const suffix = entry.matches.length > 5 ? `, ... 共 ${entry.matches.length} 个文件` : '';
      console.log(`- [${entry.level}/${entry.state}] ${entry.id}: ${files}${suffix}`);
    }
  }
};

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

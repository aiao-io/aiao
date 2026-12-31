/**
 * 一次发布里有没有密钥（`env-check` 用）：页面、函数产物，以及装进数据库的 SQL。协作包只经这三处上线，所以扫它们，不扫协作包的源码。
 */
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { scanArtifacts, scanFiles } from '../../../scripts/check-secrets.mjs';
import { frameworks } from './paths.mjs';

async function filesUnder(root) {
  const entries = await readdir(root, { withFileTypes: true, recursive: true });
  return entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
}

/**
 * 在一组文件里逐字节找密钥原值，太短的值不找。
 *
 * @param {string[]} files
 * @param {Map<string, string>} values 变量名 → 原值
 * @returns {Promise<{ file: string, name: string }[]>}
 */
export async function findValues(files, values) {
  const hits = [];
  for (const file of files) {
    const content = await readFile(file).catch(() => undefined);
    if (!content) continue;
    for (const [name, value] of values) if (value.length >= 8 && content.includes(value)) hits.push({ file, name });
  }
  return hits;
}

/**
 * 扫一次发布：三端与用户端的页面用产物规则；函数与 SQL 只在服务端用，可以出现变量名，只用值规则。三者都再搜密钥原值。
 *
 * @param {string} root 发布目录
 * @param {string[]} sql 这次发布装进数据库的 SQL 文件，不在发布目录里
 * @param {Map<string, string>} values 部署环境里的密钥：变量名 → 原值
 * @returns {Promise<{ files: string[], findings: { file: string, line: number, rule: string }[], hits: { file: string, name: string }[] }>}
 */
export async function scanRelease(root, sql, values) {
  const pages = [...frameworks, 'storefront'].map(name => path.join(root, 'web', name));
  const files = await filesUnder(root);
  const serverSide = [...(await filesUnder(path.join(root, 'functions'))), ...sql];
  return {
    files,
    findings: [...(await scanArtifacts(pages)), ...(await scanFiles(serverSide))],
    hits: await findValues([...files, ...sql], values)
  };
}

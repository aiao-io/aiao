#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export function linkSourceLocations(content, blobBase, trackedPaths) {
  return content
    .replace(/^Defined in: (.+):(\d+)$/gm, (location, path, line) => {
      const repositoryPath = path.replaceAll('\\_', '_');
      if (!trackedPaths.has(repositoryPath)) return location;
      const display = path.replace(/^packages\//, '');
      const urlPath = repositoryPath.split('/').map(encodeURIComponent).join('/');
      return `Defined in: [${display}:${line}](${blobBase}${urlPath}#L${line})`;
    })
    .replace(/[ \t]+$/gm, '');
}

function syncEnglishApiTree() {
  const websiteRoot = fileURLToPath(new URL('..', import.meta.url));
  const zh = join(websiteRoot, 'docs', 'api');
  const en = join(websiteRoot, 'i18n', 'en', 'docusaurus-plugin-content-docs', 'current', 'api');
  const git = (...args) =>
    execFileSync('git', args, { cwd: websiteRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const sha = git('rev-parse', 'HEAD').trim();
  const blobBase = `https://github.com/aiao-io/aiao/blob/${sha}/`;
  const trackedPaths = new Set(git('ls-tree', '--full-tree', '-r', '-z', '--name-only', sha).split('\0'));
  const files = readdirSync(zh, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());

  rmSync(en, { recursive: true, force: true });
  for (const entry of files) {
    const file = join(entry.parentPath, entry.name);
    const target = join(en, relative(zh, file));
    mkdirSync(dirname(target), { recursive: true });
    const content = readFileSync(file);
    writeFileSync(
      target,
      file.endsWith('.md') ? linkSourceLocations(content.toString('utf8'), blobBase, trackedPaths) : content
    );
  }
  console.log(`en api tree synced at ${sha}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) syncEnglishApiTree();

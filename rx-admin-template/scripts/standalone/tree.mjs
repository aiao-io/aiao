/** 从某次提交读文件，写到目录里。不看工作区：没提交的改动不会混进副本。 */
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const git = (repository, args, input) =>
  execFileSync('git', args, { cwd: repository, input, maxBuffer: 1024 * 1024 * 1024 });

/** 能按 UTF-8 原样还原的是文本，其余留着字节。 */
function contentOf(bytes) {
  const text = bytes.toString('utf8');
  return bytes.includes(0) || !Buffer.from(text).equals(bytes) ? bytes : text;
}

/** 按次序读出几个 git 对象的内容。 */
function readObjects(repository, names) {
  const output = git(repository, ['cat-file', '--batch'], names.map(name => `${name}\n`).join(''));
  let position = 0;
  return names.map(name => {
    const end = output.indexOf('\n', position);
    const [, type, size] = output.toString('utf8', position, end).split(' ');
    if (type !== 'blob') throw new Error(`${name} 不是提交里的文件`);
    const start = end + 1;
    position = start + Number(size) + 1;
    return contentOf(output.subarray(start, position - 1));
  });
}

/**
 * 一次提交里某个目录的全部文件。
 *
 * @param {string} repository 仓库里的任一目录
 * @param {string} commit
 * @param {string} directory 相对仓库根
 * @returns {import('./rules.mjs').Files} 路径相对 `directory`
 * @throws 有可执行文件、符号链接或子模块：副本按普通文件写，这些会丢
 */
export function readDirectory(repository, commit, directory) {
  const lines = git(repository, ['ls-tree', '-r', '-z', `${commit}:${directory}`])
    .toString('utf8')
    .split('\0');
  const entries = lines.filter(Boolean).map(line => /^(\d+) \w+ (\w+)\t(.*)$/s.exec(line).slice(1));
  const special = entries.filter(([mode]) => mode !== '100644').map(([mode, , file]) => `${file}（${mode}）`);
  if (special.length) throw new Error(`${directory} 里有不是普通文件的内容：${special.join('、')}`);
  const contents = readObjects(
    repository,
    entries.map(([, object]) => object)
  );
  return new Map(entries.map(([, , file], index) => [file, contents[index]]));
}

/**
 * 一次提交里的一个文本文件。
 *
 * @param {string} repository
 * @param {string} commit
 * @param {string} file 相对仓库根
 * @returns {string}
 */
export const readFileAt = (repository, commit, file) => readObjects(repository, [`${commit}:${file}`])[0];

/**
 * 一次提交里有没有某个路径。
 *
 * @param {string} repository
 * @param {string} commit
 * @returns {(path: string) => 'blob' | 'tree' | undefined}
 */
export function pathTypes(repository, commit) {
  const files = git(repository, ['ls-tree', '-r', '--name-only', '-z', commit]).toString('utf8').split('\0');
  const blobs = new Set(files.filter(Boolean));
  const trees = new Set();
  for (const file of blobs)
    for (let directory = path.posix.dirname(file); !trees.has(directory); directory = path.posix.dirname(directory))
      trees.add(directory);
  return name =>
    blobs.has(name) ? 'blob'
    : trees.has(name) ? 'tree'
    : undefined;
}

/**
 * 写到一个目录里。
 *
 * @param {string} root
 * @param {import('./rules.mjs').Files} files
 */
export async function writeTree(root, files) {
  for (const [file, content] of files) {
    const target = path.join(root, file);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

/**
 * 把一个 git 仓库的工作区整个换成另一份内容。
 *
 * @param {string} root
 * @param {import('./rules.mjs').Files} files
 */
export async function replaceTree(root, files) {
  const entries = (await readdir(root)).filter(name => name !== '.git');
  await Promise.all(entries.map(name => rm(path.join(root, name), { recursive: true })));
  await writeTree(root, files);
}

/**
 * 把目录里的 `before` 换成 `after`：只写变了的，删掉没有了的。
 *
 * @param {string} root
 * @param {import('./rules.mjs').Files} before 目录里现在的内容
 * @param {import('./rules.mjs').Files} after
 */
export async function updateTree(root, before, after) {
  const gone = [...before.keys()].filter(file => !after.has(file));
  await Promise.all(gone.map(file => rm(path.join(root, file))));
  await writeTree(root, new Map([...after].filter(([file, content]) => before.get(file) !== content)));
}

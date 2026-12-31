import { FinalError, withRetry } from './command.mjs';

const CANDIDATE_TAG = /^v(\d+\.\d+\.\d+)-rc\.(\d+)$/;
const PEELED_SUFFIX = '^{}';

/** 候选版发出之后仍可以改的文件：文档、由它生成的包知识，以及使用方清单。 */
const FREE_FILES = [/\.mdx?$/, /^requirements\/generated\//, /^requirements\/downstream-repositories\.json$/];

export const isPrerelease = version => version.includes('-');

/**
 * 读远端上某个版本的正式标签与候选标签，不看本地标签：本地的可能没推，也可能与远端不一致。
 *
 * @param {{ run: typeof import('./command.mjs').runCommand, remote: string, version: string, sleep?: (ms: number) => Promise<unknown> }} options
 * @returns {Promise<Map<string, string>>} 标签名 → 它指向的提交
 */
export async function readRemoteTags({ run, remote, version, sleep }) {
  const output = await withRetry(async () => {
    const result = await run('git', ['ls-remote', '--tags', remote, `refs/tags/v${version}*`]);
    if (result.status !== 0) throw new Error(`读不到远端标签（${remote}）：${result.stderr.trim()}`);
    return result.stdout;
  }, sleep);
  const tags = new Map();
  for (const line of output.split('\n').filter(Boolean)) {
    const [commit, reference] = line.split('\t');
    // 附注标签先列标签对象自己，再列带 ^{} 的一行，后者才是提交
    tags.set(reference.replace('refs/tags/', '').replace(PEELED_SUFFIX, ''), commit);
  }
  return tags;
}

/**
 * @param {Map<string, string>} tags `readRemoteTags` 的结果
 * @param {string} version 正式版本号
 * @returns {{ tag: string, version: string, commit: string } | undefined} 序号最大的候选版
 */
export function latestCandidate(tags, version) {
  const [latest] = [...tags]
    .map(([tag, commit]) => ({ tag, commit, match: CANDIDATE_TAG.exec(tag) }))
    .filter(({ match }) => match?.[1] === version)
    .sort((left, right) => Number(right.match[2]) - Number(left.match[2]));
  return latest && { tag: latest.tag, version: latest.tag.slice(1), commit: latest.commit };
}

/** 解析 `git diff-tree --raw -z`：每个文件是一段元数据加一段路径。 */
function parseRawDiff(output) {
  const fields = output.split('\0').filter(Boolean);
  return fields
    .filter((_, index) => index % 2 === 0)
    .map((meta, index) => {
      const [fromMode, toMode, fromBlob, toBlob, status] = meta.slice(1).split(' ');
      return { path: fields[index * 2 + 1], fromMode, toMode, fromBlob, toBlob, status };
    });
}

/**
 * 候选提交到待发布提交之间，除了版本号、文档与生成的包知识，还改了哪些文件。
 *
 * @param {{ run: typeof import('./command.mjs').runCommand, from: string, to: string, candidateVersion: string, version: string }} options
 * @returns {Promise<string[]>} 按路径排序；空数组表示使用方测过的就是现在要发的
 */
export async function candidateDrift({ run, from, to, candidateVersion, version }) {
  const git = async (args, encoding) => {
    const result = await run('git', args, { encoding });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} 失败：${result.stderr.trim()}`);
    return result.stdout;
  };
  const local = await run('git', ['cat-file', '-e', `${from}^{commit}`]);
  if (local.status !== 0) {
    throw new FinalError(`本地没有候选版的提交 ${from}：先运行 git fetch origin tag v${candidateVersion}`);
  }

  const candidatePattern = new RegExp(`${candidateVersion.replaceAll('.', '\\.')}(?!\\d)`, 'g');
  // latin1 逐字节对应，二进制文件也能准确比较
  const normalized = async blob => (await git(['cat-file', 'blob', blob], 'latin1')).replace(candidatePattern, version);
  const onlyVersionChanged = async ({ status, fromMode, toMode, fromBlob, toBlob }) =>
    status === 'M' && fromMode === toMode && (await normalized(fromBlob)) === (await normalized(toBlob));

  const drifted = [];
  for (const file of parseRawDiff(await git(['diff-tree', '-r', '--raw', '-z', '--no-renames', from, to]))) {
    if (FREE_FILES.some(pattern => pattern.test(file.path))) continue;
    if (!(await onlyVersionChanged(file))) drifted.push(file.path);
  }
  return drifted.sort();
}

import { FinalError, runCommand, withRetry } from './command.mjs';

/** 每个请求是一个 `gh` 进程；再高会触发 GitHub 的次级限流。 */
const MAX_PARALLEL = 8;
const NOT_LOGGED_IN_STATUS = 4;

/** 仓库暂时读不到时 GitHub 同样回 409，只能靠这句话区分。 */
const EMPTY_REPOSITORY = /Git Repository is empty/;

class EmptyRepositoryError extends FinalError {}

function createLimiter(limit) {
  const waiting = [];
  let running = 0;
  return async task => {
    if (running >= limit) await new Promise(resolve => waiting.push(resolve));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

function assertAnswered(endpoint, { status, stderr }) {
  if (status === 0) return;
  const code = Number(/\(HTTP (\d+)\)/.exec(stderr)?.[1]);
  if (status === NOT_LOGGED_IN_STATUS || code === 401) {
    throw new FinalError('gh 没有登录，或登录已失效：先运行 gh auth login，再重跑');
  }
  const message = `读不到 ${endpoint}：${stderr.trim()}`;
  if (code === 409 && EMPTY_REPOSITORY.test(stderr)) throw new EmptyRepositoryError(message);
  if (code === 404) throw new FinalError(message);
  throw new Error(message);
}

/**
 * 用本机 `gh` 的登录读 GitHub，只读不写。读不全一律抛错，不返回部分结果。
 *
 * @param {{ organization: string, run?: typeof runCommand, sleep?: (ms: number) => Promise<unknown> }} options
 */
export function createGitHub({ organization, run = runCommand, sleep }) {
  const limit = createLimiter(MAX_PARALLEL);
  const request = (endpoint, flags, parse) =>
    limit(() =>
      withRetry(async () => {
        const result = await run('gh', ['api', ...flags, endpoint]);
        assertAnswered(endpoint, result);
        return parse(JSON.parse(result.stdout));
      }, sleep)
    );

  const get = endpoint => request(endpoint, [], body => body);

  /** 读完全部分页。`key` 是对象结果里放列表的字段，直接返回数组的接口不传。 */
  const list = (endpoint, key) =>
    request(endpoint, ['--paginate', '--slurp'], pages => {
      if (!key) return pages.flat();
      const items = pages.flatMap(page => page[key]);
      const total = pages[0].total_count;
      if (items.length !== total) throw new Error(`${endpoint} 应有 ${total} 条，只读到 ${items.length} 条`);
      return items;
    });

  /** 组织的全部仓库，含已归档的。 */
  async function listRepositories() {
    const summary = await get(`orgs/${organization}`);
    if (!Number.isInteger(summary.total_private_repos)) {
      throw new FinalError(
        `gh 登录的账号没有权限看 ${organization} 的闭源仓库数：要用组织成员的登录，令牌带 repo 权限`
      );
    }
    const repositories = await list(`orgs/${organization}/repos?type=all&per_page=100`);
    const counts = [
      ['公开', summary.public_repos, repositories.filter(repository => !repository.private).length],
      ['闭源', summary.total_private_repos, repositories.filter(repository => repository.private).length]
    ];
    for (const [label, expected, visible] of counts) {
      if (expected !== visible) {
        throw new FinalError(`${organization} 的${label}仓库应有 ${expected} 个，只列出 ${visible} 个，扫描不完整`);
      }
    }
    return repositories.map(repository => ({
      name: repository.name,
      private: repository.private,
      archived: repository.archived,
      defaultBranch: repository.default_branch
    }));
  }

  /** 某个分支或提交上的全部文件。 */
  async function listFiles(repository, reference) {
    const endpoint = `repos/${organization}/${repository}/git/trees/${encodeURIComponent(reference)}?recursive=1`;
    const body = await get(endpoint).catch(error => {
      if (error instanceof EmptyRepositoryError) return { truncated: false, tree: [] };
      throw error;
    });
    if (body.truncated) throw new FinalError(`${repository} 的文件列表被截断，扫描不完整`);
    return body.tree.filter(({ type }) => type === 'blob').map(({ path, sha }) => ({ path, sha }));
  }

  const readBlob = (repository, sha) =>
    request(`repos/${organization}/${repository}/git/blobs/${sha}`, [], ({ content, encoding, size }) => {
      const bytes = Buffer.from(content, encoding);
      if (bytes.length !== size) throw new Error(`${repository} 的文件 ${sha} 内容不完整`);
      return bytes.toString('utf8');
    });

  return { organization, get, list, listRepositories, listFiles, readBlob };
}

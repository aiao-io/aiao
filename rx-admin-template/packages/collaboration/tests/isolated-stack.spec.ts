import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
import { isolatedStackNames } from '../scripts/isolated-stack.mjs';

/**
 * 全栈用例的编排脚本（`scripts/e2e-own-stack.mjs`）按一次性栈的标识推出 compose 项目名与数据库容器名，不再经 `bash -c` 去 source
 * `docker/supabase-ci-identity.sh`（CodeQL js/shell-command-injection-from-environment）：推导必须与身份脚本逐字一致，标识只认
 * compose 项目名允许的字符。
 */
const names = isolatedStackNames as (id: string | undefined) => { project: string; database: string };
const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

describe('一次性栈的 compose 项目名与数据库容器名', () => {
  it('由标识推出：rx-supabase-<标识> 与 rx-supabase-db-<标识>', () => {
    expect(names('admin-e2e-4242')).toEqual({
      project: 'rx-supabase-admin-e2e-4242',
      database: 'rx-supabase-db-admin-e2e-4242'
    });
  });

  it('与 docker/supabase-ci-identity.sh 显式给出 SUPABASE_CI_ID 时的推导逐字一致', async () => {
    const { stdout } = await promisify(execFile)(
      'bash',
      [
        '-c',
        'source docker/supabase-ci-identity.sh && printf "%s\\n%s" "$SUPABASE_CI_PROJECT_NAME" "$SUPABASE_DB_CONTAINER"'
      ],
      { cwd: repoRoot, env: { PATH: process.env['PATH'], SUPABASE_CI_ID: 'admin-e2e-4242' } }
    );
    const [project, database] = stdout.split('\n');
    expect(names('admin-e2e-4242')).toEqual({ project, database });
  });

  it.each([undefined, '', 'Admin-E2E', 'a b', 'x;rm -rf /', '$(id)', '../db', '-leading'])(
    '标识 %j 不是 compose 项目名允许的写法：拒绝',
    id => {
      expect(() => names(id)).toThrow(/SUPABASE_CI_ID/);
    }
  );
});

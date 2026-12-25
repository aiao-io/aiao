import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
// @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
import { gatewayFailures, isolatedStackNames } from '../scripts/isolated-stack.mjs';

/**
 * 全栈用例的编排脚本（`scripts/e2e-own-stack.mjs`）按一次性栈的标识推出 compose 项目名与数据库容器名，不再经 `bash -c` 去 source
 * `docker/supabase-ci-identity.sh`（CodeQL js/shell-command-injection-from-environment）：推导必须与身份脚本逐字一致，标识只认
 * compose 项目名允许的字符。
 */
const names = isolatedStackNames as (id: string | undefined) => {
  project: string;
  database: string;
  gateway: string;
  rest: string;
};
const failures = gatewayFailures as (log: string) => string[];
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));

describe('一次性栈的 compose 项目名与容器名', () => {
  it('由标识推出：rx-supabase-<标识> 与 rx-supabase-<服务>-<标识>', () => {
    expect(names('admin-e2e-4242')).toEqual({
      project: 'rx-supabase-admin-e2e-4242',
      database: 'rx-supabase-db-admin-e2e-4242',
      gateway: 'rx-supabase-kong-admin-e2e-4242',
      rest: 'rx-supabase-rest-admin-e2e-4242'
    });
  });

  it('与 docker/supabase-ci-identity.sh 显式给出 SUPABASE_CI_ID 时的推导逐字一致', async () => {
    const { stdout } = await promisify(execFile)(
      'bash',
      [
        '-c',
        'source docker/supabase-ci-identity.sh && printf "%s\\n" "$SUPABASE_CI_PROJECT_NAME" "$SUPABASE_DB_CONTAINER" "$SUPABASE_KONG_CONTAINER" "$SUPABASE_REST_CONTAINER"'
      ],
      { cwd: repoRoot, env: { PATH: process.env['PATH'], SUPABASE_CI_ID: 'admin-e2e-4242' } }
    );
    const [project, database, gateway, rest] = stdout.split('\n');
    expect(names('admin-e2e-4242')).toEqual({ project, database, gateway, rest });
  });

  it.each([undefined, '', 'Admin-E2E', 'a b', 'x;rm -rf /', '$(id)', '../db', '-leading'])(
    '标识 %j 不是 compose 项目名允许的写法：拒绝',
    id => {
      expect(() => names(id)).toThrow(/SUPABASE_CI_ID/);
    }
  );
});

describe('用例失败后从网关日志里挑出的行', () => {
  it('只留错误级别的行与 5xx 的访问记录：夹具报错里的 request_id 在这里查得到原因', () => {
    const error =
      '2026/12/24 14:15:57 [error] 1412#0: *3981 upstream prematurely closed connection while reading response header from upstream, request: "POST /rest/v1/rpc/rx_team_invite HTTP/1.1", request_id: "ea1f"';
    const answered =
      '172.18.0.1 - - [24/Dec/2026:14:15:57 +0000] "POST /rest/v1/rpc/rx_team_invite HTTP/1.1" 502 177 "-" "node" kong_request_id: "ea1f"';
    const log = [
      '2026/12/24 14:01:40 [notice] 1#0: start worker processes',
      '172.18.0.1 - - [24/Dec/2026:14:15:56 +0000] "GET /rest/v1/admin_workspaces HTTP/1.1" 200 502 "-" "node" kong_request_id: "0001"',
      error,
      answered,
      ''
    ].join('\n');
    expect(failures(log)).toEqual([error, answered]);
  });
});

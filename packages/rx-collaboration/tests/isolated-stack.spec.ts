import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error 纯 JS 的 Node 脚本，没有类型声明
import { gatewayFailures, isolatedStackNames, printFunctionLog } from '../scripts/isolated-stack.mjs';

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
const print = printFunctionLog as (edge: { container: string; logs(): Promise<string> }) => Promise<void>;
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

describe('停函数容器之前打印它的日志', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
  afterEach(() => void vi.restoreAllMocks());
  const output = () => vi.mocked(console.error).mock.calls.flat().join('\n');

  it('原样打印最后 200 行，写明容器名与总行数：500 与资源超限的原因只写在这里', async () => {
    const lines = Array.from({ length: 250 }, (_, index) => `line ${index}`);
    const report = 'AIAO_ERROR {"error":{"name":"TypeError"}}';
    await print({ container: 'admin-edge-1a2b3c4d', logs: async () => `${[...lines, report].join('\n')}\n` });
    const [title, ...rest] = output().split('\n');
    expect(title).toContain('admin-edge-1a2b3c4d');
    expect(title).toContain('251');
    expect(rest).toEqual([...lines.slice(-199), report]);
  });

  it('取日志失败只写一条，不抛错，后面的清理照常做', async () => {
    const logs = () => Promise.reject(new Error('No such container: admin-edge-1a2b3c4d'));
    await print({ container: 'admin-edge-1a2b3c4d', logs });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(output()).toContain('No such container: admin-edge-1a2b3c4d');
  });

  it('测试服务停下时先打印，再删本轮的数据与容器：删数据可能用完 Playwright 给的宽限期', () => {
    const server = readFileSync(new URL('../scripts/browser-server.mjs', import.meta.url), 'utf8');
    const stop = /^async function stop\(\) \{\n([\s\S]*?)^\}/m.exec(server)?.[1] ?? '';
    const steps = ['printFunctionLog(edge)', 'removeRows(owner)', 'edge?.stop()'].map(step => stop.indexOf(step));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual(steps.toSorted((a, b) => a - b));
  });
});

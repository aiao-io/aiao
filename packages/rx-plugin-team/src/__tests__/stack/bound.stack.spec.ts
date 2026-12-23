/**
 * ADMIN-US-290 阶段 C 的平台后续 P2（US-334 的后续）的真栈用例：应用自己持有事务时，平台的命令经 `pgTeamBoundDatabase` 在这个事务里
 * 一步步执行，每一步一个保存点。两个入口（Node 与 Edge Function）的测试应用都有 `/ext/app/bound`（`stack-extension.ts`）：一个事务里
 * 依次写应用审计、跑一次平台写完之后被扩展拒绝的上传、执行一条出错的 SQL、跑一次在只读应用存储上写入的上传、再写应用审计，然后提交。
 * 服务端留下了什么以迁移所有者在库里数行为准。
 */
import { randomUUID } from 'node:crypto';
import { rootCommit, uploadBody } from '../commit-fixtures.js';
import { account, container, literal, member, runId, sql, team, url, type Account } from './stack-env.js';

const entries: [string, string][] = [
  ['Node', `${process.env['TEAM_STACK_COMMANDS_NODE'] ?? ''}/ext`],
  ['Edge Function', `${process.env['TEAM_STACK_COMMANDS_EDGE'] ?? ''}/ext`]
];

const teamId = `b-${runId}`;
let author: Account;

beforeAll(async () => {
  const admin = await account('b-admin');
  author = await account('b-author');
  await team(teamId, admin);
  await member(teamId, author, ['read', 'edit']);
});

describe.skipIf(!url || !container).each(entries)('P2 绑在应用事务上的存储（命令入口：%s）', (entry, base) => {
  it('失败的一步（平台写了提交与引用之后被扩展拒绝、出错的 SQL、在只读的应用存储上写入）什么都不留，外层事务照常可用、照常提交', async () => {
    const appId = `bound-${entry.startsWith('Node') ? 'node' : 'edge'}`;
    const where = `team_id = ${literal(teamId)} AND app_id = ${literal(appId)}`;
    const upload = () => uploadBody('main', null, [rootCommit('root')], `op-${randomUUID()}`);
    const response = await fetch(`${base}/app/bound`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ teamId, appId, userId: author.id, refused: upload(), sneaked: upload() })
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      refused: { code: 'state', problem: 'ext:bound_refused' },
      broken: { sqlstate: '22012' },
      sneaked: { fault: 'beforeUpload' },
      head: null
    });
    expect(await sql(`SELECT string_agg(command, ',' ORDER BY id) FROM rx_team_ext_test.audit WHERE ${where}`)).toBe(
      'bound-1,bound-5'
    );
    const platform = await sql(`SELECT concat_ws('/',
      (SELECT count(*) FROM rx_team.commits WHERE ${where}),
      (SELECT count(*) FROM rx_team.refs WHERE ${where}),
      (SELECT count(*) FROM rx_team.commit_operations WHERE ${where}))`);
    expect(platform).toBe('0/0/0');
  });
});

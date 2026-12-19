/**
 * US-334 AC#5：不带 `meta` 的请求指纹与扩展点落地之前逐字节相同（金值由落地前的代码算出）。回执按指纹判重放，
 * 指纹变了，保留期内已记下的回执就再也对不上。
 */
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import { createTeamPull } from '../server/pull-engine.js';
import { parseTeamPullCreateCommand } from '../server/pull-parse.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import { admin, author, now, PriceDesk, priceSchema, priceUnit, taskCommit } from './pull-fixtures.js';

describe('请求指纹的金值', () => {
  it('不带 meta 的上传与建 PR：记下的请求指纹与落地前相同', async () => {
    const desk = new PriceDesk();
    await desk.register(admin, priceSchema);
    await desk.upload(author, 'main', null, [rootCommit('root')]);
    const task = taskCommit('t-1', 'root', author, [priceUnit('insert', 'p1', { id: 'p1', sku: 'A', amount: 1 })]);
    const body = uploadBody('tasks/t', null, [task], 'op-golden-upload');
    await uploadTeamCommits(desk.database, author, parseTeamCommitUpload(desk.partition, body), { now });
    await createTeamPull(
      desk.as(author),
      parseTeamPullCreateCommand({ operationId: 'op-golden-create', sourceRef: 'tasks/t', title: '金值' })
    );
    const upload = desk.database.state.receipts['acme|prices|op-golden-upload'];
    const create = desk.database.state.pullReceipts[`acme|prices|${author}|op-golden-create`];
    expect(upload.requestFingerprint).toBe('8a3e92d04f4d1f0765c3c6f966b4255bc1784b2a49c6ae08a59f64aca24c59db');
    expect(create.requestFingerprint).toBe('1c94deb6909d95ff9fe5f3e6fa5c3b380a50c4c795ae281c6d9fc6539004b8ae');
  });
});

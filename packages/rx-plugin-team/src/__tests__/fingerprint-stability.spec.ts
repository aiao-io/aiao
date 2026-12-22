/**
 * US-334 AC#5：不带 `meta` 的请求指纹与扩展点落地之前逐字节相同（金值由落地前的代码算出）。回执按指纹判重放，
 * 指纹变了，保留期内已记下的回执就再也对不上。
 */
import { parseTeamCommitUpload, uploadTeamCommits } from '../server/commit-engine.js';
import { createTeamPull, setTeamMergePolicy } from '../server/pull-engine.js';
import { parseTeamPolicyCommand, parseTeamPullCreateCommand } from '../server/pull-parse.js';
import { commandTour } from './command-fixtures.js';
import { rootCommit, uploadBody } from './commit-fixtures.js';
import { admin, author, now, PriceDesk, priceSchema, priceUnit, reviewer, taskCommit } from './pull-fixtures.js';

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

  it('US-337：旧形状（阶段不带标识与 after）的改规则请求，记下的请求指纹与阶段前置落地前相同', async () => {
    const desk = new PriceDesk();
    await desk.register(admin, priceSchema);
    const policy = {
      stages: [
        { name: 'business', minimum: 1, reviewers: [reviewer] },
        { name: 'finance', minimum: 2, reviewers: [] }
      ],
      keepApprovals: true
    };
    await setTeamMergePolicy(
      desk.as(admin),
      parseTeamPolicyCommand({ operationId: 'op-golden-policy', expectedRevision: 1, policy })
    );
    const stored = desk.database.state.pullReceipts[`acme|prices|${admin}|op-golden-policy`];
    expect(stored.requestFingerprint).toBe('07e56fc4d096d9736837bc21230d2e688271b261ae9ef76eb5aad265db1d2ce7');
  });

  it('ADMIN-US-290 P-E2：其余 PR 与工作台命令收 meta 之后，不带 meta 的请求指纹与之前相同', async () => {
    // 候选标识由 crypto.randomUUID() 生成、计进批准与合并的指纹：换成从 1 数起的确定值
    let count = 0;
    const uuids = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      const tail = String(++count).padStart(12, '0');
      return `00000000-0000-4000-8000-${tail}`;
    });
    const desk = new PriceDesk();
    try {
      await commandTour(desk, ({ body, send }) => send(body));
      const prints = Object.entries(desk.database.state.pullReceipts).map(([key, stored]) => [
        key.split('|')[3].replace('op-tour-', ''),
        stored.requestFingerprint
      ]);
      expect(Object.fromEntries(prints)).toEqual({
        policy: 'fb7d4499866cf06f93f9b5d2c82be5bb132d8394c028d1cc106120a2b6b1363a',
        direct: '8bc433651cceb84c199ba3e6646367f1a9ec2b39bb4a148a6933e46b3bfa1a96',
        'create-a': '2ad02089812ae24778722ba933c70f25b564579d40769f10ed0a75aa80c70712',
        'create-c': 'ef057de366dd4ed3bf43dd5c5277074ed11bb196116ac204cd1116bcfbbaa4cd',
        schema: '50a159ac00e07f4cdded0e49425964ac7fd21bc13dc7a9809333655947865d8f',
        request_changes: 'a679406f22d59c39b2d053f4666511be6d0932ae52d4e56cb1be33db7758a6d5',
        dismiss: '87c646afc8d123d69afdd1b80b919043c4fea1b50b51b1ae807f9dcaec6258c2',
        approve: '4c087d0493483b1f297b22479fc24a77e1211c3b3b9ae1926f2b61bb9f18cee2',
        candidate: 'cd4e2fd916d0b6e4cd9bd5ce39802fdd298a51d328da8167acb8b36c25293850',
        merge: 'ac21c26f2755af42716d2fd7b7d092da4fa1e3fad97da000aea482a828197b92',
        edit: 'f470100b4c64ec8422763ea23eaf9e2665027b48deb3f8c2242cf84fead3bee5',
        draft: '085e979feb5dba811c3fff9080b764d31d93edf27f015c6f8d0d87daa7bf3e66',
        ready: '58ad0d643c2e437cef2a1b21e7ecdce233222921404784563fbc5132ec4d3886',
        close: '66c310c53f4f8a71e73c1a04cc83e88eb2676c54340ef24b7c4e20d02b1a3168',
        reopen: '56eaf7caa4c7d50d649f03109d41920462195412f992fd167faac3f90e7add11',
        retarget: '9d6fd127753d023e8912d54f847c417ca6a3240cb8c1039a57314ad46b38c2f0',
        submit: '21c16f32fea65de6e25df38aa873f37f5639717a189eba5f5c55801dc9a2b038',
        auto_merge: 'f8c0ef50898be093cafafc72b4bb232225ba8904594a12759708de3442936a83',
        approve_merge: 'ab84c4f34610635f40d3ad0f871b08721cac5ebbb008f2e04303bcf1602fbd1c',
        merge_branch: '95e5fc8d74e4d89581ff3d574050ba44f5ef3884d9c5f11125dfa3d9c9cf8f98',
        // P-E5 新加的命令：从落地起就钉住
        to_draft: '1ffac7a345b79214cf6b524a7d534e82ed3726fa219943df1cea779de3d1a847',
        to_review: '5ce51dc4e6be176bd26170d3f515b7d90073b945683d87ea4fa520a052a6f2bf'
      });
    } finally {
      uuids.mockRestore();
    }
  });
});

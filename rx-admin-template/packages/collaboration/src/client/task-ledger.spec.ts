import { describe, expect, it } from 'vitest';
import { taskCommit } from '../commit.testing.js';
import { receiptRetentionMs } from '../model.js';
import { assetSchema, diffAssets } from '../schema.testing.js';
import { teamRequestOf } from '../team-commands/request.js';
import type { PendingRequest } from './pending-requests.js';
import {
  autoRetryWindowMs,
  contextKey,
  followedEntry,
  isCopySchemaKey,
  pendingPrefix,
  retryWindowPassed,
  successorEntry,
  TaskLedger,
  updatedEntry,
  uploadCommand,
  type PendingUpload,
  type TaskEntry
} from './task-ledger.js';
import { memoryStorage } from './team.testing.js';

const context = (taskId: string, userId = 'alice', teamId = 'team') => ({ userId, teamId, appId: 'app', taskId });
const entry = (taskId: string, userId = 'alice', teamId = 'team', createdAt = 1): TaskEntry => ({
  context: context(taskId, userId, teamId),
  name: `Task ${taskId}`,
  nameSource: 'user',
  base: 'root',
  branchId: `task/${taskId}/1`,
  remoteHead: 'root',
  registered: true,
  createdAt,
  unpushed: 0,
  behind: 0,
  uploads: [],
  locked: false,
  verifiedAt: 1
});
const keyOf = (taskId: string, userId = 'alice', teamId = 'team') =>
  `admin-collaboration-branch-v1:${JSON.stringify([userId, teamId, 'app', taskId])}`;

describe('本机分支记录：只记同步与解锁需要的元数据，记录本身在团队库里（ADMIN-US-249 按条目分键）', () => {
  it('每条分支一个存储键（格式版本、用户、空间与分支的云端标识），跨用户的条目互不可见；列出时按建分支时间', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.write(context('b', 'alice', 'other'), () => entry('b', 'alice', 'other', 2));
    ledger.write(context('a'), () => entry('a', 'alice', 'team', 1));
    ledger.write(context('c', 'bob'), () => entry('c', 'bob'));
    expect(ledger.read(context('a'))?.name).toBe('Task a');
    expect(ledger.read(context('a', 'alice', 'other'))).toBeUndefined();
    expect(ledger.list('alice').map(item => item.context.taskId)).toEqual(['a', 'b']);
    expect(ledger.list('bob').map(item => item.context.taskId)).toEqual(['c']);
    expect(contextKey(context('a'))).toBe(JSON.stringify(['alice', 'team', 'app', 'a']));
    expect([...storage.keys()].sort()).toEqual([keyOf('a'), keyOf('b', 'alice', 'other'), keyOf('c', 'bob')].sort());
  });

  it('改写只碰这一条的键：两个账本实例交错改写不同分支时不会盖掉对方（两个标签页）', () => {
    const storage = memoryStorage();
    const first = new TaskLedger(storage);
    const second = new TaskLedger(storage);
    first.write(context('a'), () => entry('a'));
    second.write(context('b'), () => entry('b'));
    first.write(context('a'), current => ({ ...current!, name: '甲' }));
    second.write(context('b'), current => ({ ...current!, name: '乙' }));
    expect(
      first
        .list('alice')
        .map(item => item.name)
        .sort()
    ).toEqual(['乙', '甲']);
  });

  it('改写时交给回调当前条目（没有时为 undefined），回调交回的上下文必须与键一致，返回的是副本', () => {
    const ledger = new TaskLedger(memoryStorage());
    const created = ledger.write(context('a'), current => {
      expect(current).toBeUndefined();
      return entry('a');
    });
    created.name = '外部改动不回写';
    const renamed = ledger.write(context('a'), current => ({ ...current!, name: '改名' }));
    expect(renamed.name).toBe('改名');
    expect(ledger.read(context('a'))?.name).toBe('改名');
    expect(() => ledger.write(context('a'), () => entry('other'))).toThrow('本地上下文不匹配');
    expect(ledger.read(context('a'))?.name).toBe('改名');
  });

  it('删除一条只删它自己的键', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.write(context('a'), () => entry('a'));
    ledger.write(context('b'), () => entry('b'));
    ledger.remove(context('a'));
    expect(ledger.list('alice').map(item => item.context.taskId)).toEqual(['b']);
    expect([...storage.keys()]).toEqual([keyOf('b')]);
  });

  it('跨实例持久：同一份存储上新建的账本读得到之前写下的条目（刷新页面、另开标签页）', () => {
    const storage = memoryStorage();
    new TaskLedger(storage).write(context('a'), () => entry('a'));
    expect(new TaskLedger(storage).read(context('a'))).toEqual(entry('a'));
  });

  it('锁定只锁当前用户的全部条目，不删除；其他用户的条目不受影响', () => {
    const ledger = new TaskLedger(memoryStorage());
    ledger.write(context('a'), () => entry('a'));
    ledger.write(context('b'), () => entry('b'));
    ledger.write(context('c', 'bob'), () => entry('c', 'bob'));
    ledger.lock('alice');
    expect(ledger.list('alice').map(item => item.locked)).toEqual([true, true]);
    expect(ledger.list('bob').map(item => item.locked)).toEqual([false]);
  });

  it('解锁一个工作台：联网确认同一账号仍有权限之后，这个账号在这个工作台的全部条目一起解锁，验证时间不动；别的工作台、别的账号仍锁着（契约 C01）', () => {
    const ledger = new TaskLedger(memoryStorage());
    ledger.write(context('a'), () => entry('a'));
    ledger.write(context('b'), () => ({ ...entry('b'), verifiedAt: 0 }));
    ledger.write(context('c', 'alice', 'other'), () => entry('c', 'alice', 'other', 3));
    ledger.write(context('d', 'bob'), () => entry('d', 'bob'));
    ledger.lock('alice');
    ledger.lock('bob');
    ledger.unlock({ userId: 'alice', teamId: 'team', appId: 'app' }, ledger.lockStamp('alice'));
    expect(ledger.list('alice').map(item => [item.context.taskId, item.locked, item.verifiedAt])).toEqual([
      ['a', false, 1],
      ['b', false, 0],
      ['c', true, 1]
    ]);
    expect(ledger.list('bob').map(item => item.locked)).toEqual([true]);
  });

  it('锁定戳：每次锁定加一（没有条目时也加），按账号分开；同一份存储上的另一个账本读到同一个值（另一个标签页），条目照常列出、不把它当成条目', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.write(context('a'), () => entry('a'));
    expect([ledger.lockStamp('alice'), ledger.lockStamp('bob')]).toEqual([0, 0]);
    ledger.lock('alice');
    new TaskLedger(storage).lock('alice');
    ledger.lock('bob');
    expect([ledger.lockStamp('alice'), ledger.lockStamp('bob')]).toEqual([2, 1]);
    expect(new TaskLedger(storage).lockStamp('alice')).toBe(2);
    expect(ledger.list('alice').map(item => [item.context.taskId, item.locked])).toEqual([['a', true]]);
    expect(ledger.list('bob')).toEqual([]);
  });

  it('解锁带着读取发出之前的锁定戳：读取在途期间又锁过（另一个标签页退出、被移出）时不解锁，戳没变时照常解锁（契约 C01 修订第 ⑥ 项）', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
    ledger.write(context('a'), () => entry('a'));
    ledger.lock('alice');
    const sent = ledger.lockStamp('alice');
    new TaskLedger(storage).lock('alice');
    ledger.unlock(scope, sent);
    expect(ledger.read(context('a'))?.locked).toBe(true);
    ledger.unlock(scope, ledger.lockStamp('alice'));
    expect(ledger.read(context('a'))?.locked).toBe(false);
  });

  it('联网确认之后写下一条分支：锁定戳没变时解除锁定、记下验证时间；确认用的读取发出之后又锁过时写成锁定的、验证时间不动，锁定之后才写下的新条目同样锁上（契约 C01 修订第 ⑥ 项）', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.write(context('a'), () => entry('a'));
    ledger.lock('alice');
    const sent = ledger.lockStamp('alice');
    new TaskLedger(storage).lock('alice');
    expect(ledger.confirm(ledger.read(context('a'))!, sent)).toMatchObject({ locked: true, verifiedAt: 1 });
    expect(ledger.read(context('a'))).toMatchObject({ locked: true, verifiedAt: 1 });
    expect(ledger.confirm({ ...entry('b'), verifiedAt: 0 }, sent)).toMatchObject({ locked: true, verifiedAt: 0 });
    expect(ledger.read(context('b'))).toMatchObject({ locked: true, verifiedAt: 0 });

    const now = ledger.lockStamp('alice');
    const before = Date.now();
    ledger.confirm(ledger.read(context('a'))!, now);
    expect(ledger.read(context('a'))?.locked).toBe(false);
    expect(ledger.read(context('a'))!.verifiedAt).toBeGreaterThanOrEqual(before);
    // 别的条目不动
    expect(ledger.read(context('b'))?.locked).toBe(true);
  });

  it('锁定戳在存储里损坏（不是非负整数）时按 0 读，下一次锁定从 1 记起', () => {
    for (const broken of ['x', '-3', '1.5', 'Infinity', '']) {
      const storage = memoryStorage();
      const ledger = new TaskLedger(storage);
      ledger.lock('alice');
      const key = [...storage.keys()].find(item => item.startsWith('admin-collaboration-lock-stamp-v1:'))!;
      storage.setItem(key, broken);
      expect(ledger.lockStamp('alice'), broken).toBe(0);
      ledger.lock('alice');
      expect(ledger.lockStamp('alice'), broken).toBe(1);
    }
  });

  it('存储里的一条损坏（不是 JSON、不是对象）时按没有这条处理：离线冷启动与退出不再报错，下一次写入覆盖坏值', () => {
    for (const broken of ['[{"context"', '[1]', 'null', '"text"']) {
      const storage = memoryStorage();
      storage.setItem(keyOf('a'), broken);
      const ledger = new TaskLedger(storage);
      expect(ledger.list('alice'), broken).toEqual([]);
      expect(ledger.read(context('a')), broken).toBeUndefined();
      expect(() => ledger.lock('alice'), broken).not.toThrow();
      ledger.write(context('a'), () => entry('a'));
      expect(ledger.list('alice'), broken).toEqual([entry('a')]);
    }
  });

  it('存储里的一条是 JSON 对象却形状不对（旧版本遗留、被改写）时同样按没有这条处理：必填字段缺失或类型不对、可选字段类型不对都不交出去，其余条目照常，下一次写入覆盖坏值', () => {
    type Raw = Record<string, unknown>;
    const damages: ReadonlyArray<readonly [string, (value: Raw) => void]> = [
      ['缺 context', value => delete value['context']],
      ['context 缺一项', value => delete (value['context'] as Raw)['teamId']],
      ['context 的一项不是字符串', value => ((value['context'] as Raw)['taskId'] = 7)],
      ['名称不是字符串', value => (value['name'] = 1)],
      ['名称来源不认识', value => (value['nameSource'] = 'robot')],
      ['起点缺失', value => delete value['base']],
      ['平台分支不是字符串', value => (value['branchId'] = null)],
      ['云端头不是字符串', value => (value['remoteHead'] = 0)],
      ['已登记不是布尔', value => (value['registered'] = 'yes')],
      ['建分支时间不是数字', value => (value['createdAt'] = '昨天')],
      ['未推送数缺失', value => delete value['unpushed']],
      ['未推送数是字符串', value => (value['unpushed'] = '3')],
      ['未推送数是 null（NaN 序列化后的样子）', value => (value['unpushed'] = null)],
      ['落后数不是数字', value => (value['behind'] = {})],
      ['待确认上传缺失', value => delete value['uploads']],
      ['待确认上传不是数组', value => (value['uploads'] = {})],
      [
        '待确认上传里一项缺幂等键',
        value => (value['uploads'] = [{ expectedHead: 'h0', head: 'h1', createdAt: 1, register: null }])
      ],
      [
        '待确认上传的登记信息不是对象',
        value => (value['uploads'] = [{ operationId: 'op', expectedHead: 'h0', head: 'h1', createdAt: 1, register: 5 }])
      ],
      ['已锁定缺失', value => delete value['locked']],
      ['验证时间不是数字', value => (value['verifiedAt'] = null)],
      ['最早未推送时间不是数字', value => (value['unpushedSince'] = '昨天')],
      ['只在工作树里的条数不是数字', value => (value['unpushedSaved'] = [])],
      ['另存标记缺字段', value => (value['forkArchive'] = { taskId: 'fork' })],
      ['带走标记的条数不是数字', value => (value['carrying'] = { taskId: 'c', branchId: 'task/c/1', count: '2' })],
      ['已合并确认不是布尔', value => (value['mergedSeen'] = 1)],
      ['已合并去向的状态不认识', value => (value['mergedMove'] = { state: 'lost' })],
      ['已合并去向缺字段', value => (value['mergedMove'] = { state: 'moved', taskId: 'm' })],
      ['已合并去向的带不走项不是数组', value => (value['mergedMove'] = { state: 'blocked', problems: 'x' })],
      ['接替标记缺字段', value => (value['succession'] = { taskId: 't' })],
      ['更新标记缺平台分支', value => (value['updating'] = {})],
      ['本机归档时间不是数字', value => (value['archivedAt'] = 'x')],
      ['本机已删除标记不是 true', value => (value['deleted'] = 1)],
      ['别的设备归档遮罩标记不是 true', value => (value['archivedSeen'] = false)]
    ];
    for (const [label, damage] of damages) {
      const storage = memoryStorage();
      const raw = JSON.parse(JSON.stringify(entry('a'))) as Raw;
      damage(raw);
      storage.setItem(keyOf('a'), JSON.stringify(raw));
      const ledger = new TaskLedger(storage);
      ledger.write(context('b'), () => entry('b', 'alice', 'team', 2));
      expect(ledger.read(context('a')), label).toBeUndefined();
      expect(
        ledger.list('alice').map(item => item.context.taskId),
        label
      ).toEqual(['b']);
      expect(() => ledger.lock('alice'), label).not.toThrow();
      expect(
        ledger.list('alice').map(item => item.locked),
        label
      ).toEqual([true]);
      ledger.write(context('a'), () => entry('a'));
      expect(
        ledger.list('alice').map(item => item.context.taskId),
        label
      ).toEqual(['a', 'b']);
    }
  });

  it('合规的条目不会被判成坏值：每个可选字段都带上、已合并去向的三种状态、没有原起点的旧登记信息都读得回来；多余的未知字段不拦', () => {
    const full: TaskEntry = {
      ...entry('a'),
      unpushed: 3,
      unpushedSince: 5,
      unpushedSaved: 1,
      behind: 2,
      uploads: [
        {
          operationId: 'op',
          expectedHead: 'h0',
          head: 'h1',
          createdAt: 9,
          register: { name: '甲', base: 'root', originBase: 'older' }
        },
        { operationId: 'op2', expectedHead: 'h1', head: 'h2', createdAt: 10, register: null }
      ],
      forkArchive: { taskId: 'fork', head: 'h1' },
      carrying: { taskId: 'c', branchId: 'task/c/1', count: 2, origin: 'task/o/1' },
      mergedSeen: true,
      originBase: 'older',
      succeededFrom: 'prev',
      succession: {
        operationId: 'op3',
        taskId: 't2',
        branchId: 'task/t2/1',
        base: 'b',
        head: 'h',
        expectedHead: 'e',
        createdAt: 1,
        origin: { head: 'h', workingTree: 4 }
      },
      updating: { branchId: 'task/u/1' },
      archivedAt: 7,
      deleted: true,
      archivedSeen: true
    };
    const moves: Array<TaskEntry['mergedMove']> = [
      undefined,
      { state: 'moved', taskId: 'm', name: '乙', count: 2 },
      { state: 'moved', taskId: 'm', name: '乙', count: 2, dismissed: true },
      {
        state: 'blocked',
        problems: [
          { kind: 'depends', entity: 'Asset', recordId: 'r1', name: '电脑' },
          { kind: 'field', entity: 'Asset', recordId: 'r2', name: '显示器', label: '价格' },
          { kind: 'record', entity: 'Asset', recordId: 'r3', name: 'r3' }
        ]
      },
      { state: 'blocked', problems: [] },
      { state: 'discarded' }
    ];
    for (const mergedMove of moves) {
      const storage = memoryStorage();
      const ledger = new TaskLedger(storage);
      const written = { ...full, mergedMove };
      ledger.write(context('a'), () => written);
      expect(new TaskLedger(storage).read(context('a')), JSON.stringify(mergedMove)).toEqual(written);
      expect(new TaskLedger(storage).list('alice'), JSON.stringify(mergedMove)).toEqual([written]);
    }
    const storage = memoryStorage();
    const legacy = {
      ...entry('a'),
      uploads: [
        { operationId: 'op', expectedHead: 'h0', head: 'h1', createdAt: 1, register: { name: '甲', base: 'root' } }
      ],
      fromNewerVersion: { anything: true }
    };
    storage.setItem(keyOf('a'), JSON.stringify(legacy));
    expect(new TaskLedger(storage).read(context('a'))).toEqual(legacy);
  });
});

describe('身份进入过的工作台（ADMIN-US-237，C12「一个工作台」）', () => {
  it('按身份记下，跨实例可读；别的身份读不到；损坏的值按没有处理', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    expect(ledger.workbench('alice')).toBeNull();
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'app', name: '资产工作台' });
    expect(new TaskLedger(storage).workbench('alice')).toEqual({ teamId: 'team', appId: 'app', name: '资产工作台' });
    expect(ledger.workbench('bob')).toBeNull();
    for (const broken of ['{', '[]', '"x"', JSON.stringify({ teamId: 'team' })]) {
      storage.setItem(`admin-collaboration-workbench-v1:${JSON.stringify(['carol'])}`, broken);
      expect(ledger.workbench('carol'), broken).toBeNull();
    }
  });

  it('不与分支条目共用键：列出分支时看不到它', () => {
    const ledger = new TaskLedger(memoryStorage());
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'app', name: '资产工作台' });
    expect(ledger.list('alice')).toEqual([]);
  });
});

describe('工作台级记录：上次打开时间与按工作台删除（ADMIN-US-234 AC#5）', () => {
  const scope = { userId: 'alice', teamId: 'team', appId: 'app' };

  it('上次打开时间按 用户 × 工作台 记下，跨实例可读；没记过时为 null', () => {
    const storage = memoryStorage();
    new TaskLedger(storage).markOpened(scope, 1234);
    expect(new TaskLedger(storage).opened(scope)).toBe(1234);
    expect(new TaskLedger(storage).opened({ ...scope, userId: 'bob' })).toBeNull();
  });

  it('首次载入的进度（ADMIN-US-239）：载入中记下已载入与总数，换账号各自独立；载完之后不再有进度；读不懂的值当作没有', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    expect(ledger.spaceLoadProgress(scope)).toBeNull();
    ledger.setSpaceLoadProgress(scope, { loaded: 100, total: 250 });
    expect(ledger.spaceLoadProgress(scope)).toEqual({ loaded: 100, total: 250 });
    expect(ledger.spaceLoaded(scope)).toBe(false);
    expect(ledger.spaceLoadProgress({ ...scope, userId: 'bob' })).toBeNull();
    ledger.setSpaceLoadProgress(scope, { loaded: 100, total: null });
    expect(ledger.spaceLoadProgress(scope)).toEqual({ loaded: 100, total: null });
    ledger.markSpaceLoaded(scope);
    expect(ledger.spaceLoadProgress(scope)).toBeNull();
    expect(ledger.spaceLoaded(scope)).toBe(true);
    const key = [...storage.keys()].find(item => item.includes('space-loaded'))!;
    storage.setItem(key, '{坏了');
    expect(ledger.spaceLoadProgress(scope)).toBeNull();
    expect(ledger.spaceLoaded(scope)).toBe(false);
  });

  it('首次载入进行中的标记（ADMIN-US-239）：记下载入前的分支，跨实例可读、换账号各自独立；清除、载入完成与按工作台删除之后为 null；首次载入前为 null', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    // 升级前留下的本机记录：只有旧的键，没有这个标记
    ledger.setSpaceLoadProgress(scope, { loaded: 1, total: 3 });
    expect(ledger.loadOrigin(scope)).toBeNull();
    ledger.setLoadOrigin(scope, 'task/jia/1');
    expect(new TaskLedger(storage).loadOrigin(scope)).toBe('task/jia/1');
    expect(ledger.loadOrigin({ ...scope, userId: 'bob' })).toBeNull();
    expect(ledger.spaceLoadProgress(scope)).toEqual({ loaded: 1, total: 3 });
    ledger.setLoadOrigin(scope, null);
    expect(ledger.loadOrigin(scope)).toBeNull();
    ledger.setLoadOrigin(scope, 'task/jia/1');
    ledger.markSpaceLoaded(scope);
    expect(ledger.loadOrigin(scope)).toBeNull();
    ledger.setLoadOrigin(scope, 'task/jia/1');
    ledger.removeWorkbench(scope);
    expect(ledger.loadOrigin(scope)).toBeNull();
  });

  it('恢复进行中的标记（ADMIN-US-258 AC#10）：记下原分支与新分支，换账号各自独立，清除后为 null；读不懂的值当作没有', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    expect(ledger.restoring(scope)).toBeNull();
    ledger.setRestoring(scope, { origin: 'task/a/1', branchId: 'task/r/2' });
    expect(new TaskLedger(storage).restoring(scope)).toEqual({ origin: 'task/a/1', branchId: 'task/r/2' });
    expect(ledger.restoring({ ...scope, userId: 'bob' })).toBeNull();
    const key = [...storage.keys()].find(item => item.includes('restoring'))!;
    storage.setItem(key, '{坏了');
    expect(ledger.restoring(scope)).toBeNull();
    ledger.setRestoring(scope, { origin: 'task/a/1', branchId: 'task/r/2' });
    ledger.setRestoring(scope, null);
    expect(ledger.restoring(scope)).toBeNull();
    ledger.setRestoring(scope, { origin: 'task/a/1', branchId: 'task/r/2' });
    ledger.removeWorkbench(scope);
    expect(ledger.restoring(scope)).toBeNull();
  });

  it('按工作台删除：这个工作台的分支条目、首次载入标记、主干头、拉取标记、主干保护、待确认请求、上次打开时间与进入记录都清掉；别的账号与别的工作台不动', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.write(context('a'), () => entry('a'));
    ledger.write(context('b'), () => entry('b'));
    ledger.write(context('o', 'alice', 'other'), () => entry('o', 'alice', 'other'));
    ledger.write(context('c', 'bob'), () => entry('c', 'bob'));
    ledger.markSpaceLoaded(scope);
    ledger.setMainHead(scope, 'head');
    ledger.setPullOrigin(scope, 'task/a/1');
    ledger.rememberProtection(scope, { version: 1, stages: [], readAt: 1 });
    ledger.writePending(scope, {
      operationId: 'op',
      command: { type: 'thread', operationId: 'op' },
      taskId: null,
      createdAt: 1
    } as unknown as PendingRequest);
    ledger.markOpened(scope, 1);
    ledger.rememberWorkbench('alice', { teamId: 'team', appId: 'app', name: '工作台' });
    ledger.rememberWorkbench('bob', { teamId: 'team', appId: 'app', name: '工作台' });
    ledger.markSpaceLoaded({ ...scope, userId: 'bob' });
    ledger.setSchemaVersion(scope, 1);
    ledger.setSchemaManifest(scope, 1, assetSchema);
    ledger.setCopySchemaVersion(scope, 1);
    ledger.removeWorkbench(scope);
    expect(ledger.schemaVersion(scope)).toBeNull();
    expect(ledger.copySchemaVersion(scope)).toBeNull();
    expect(ledger.schemaManifest(scope, 1)).toBeNull();
    expect(ledger.list('alice').map(item => item.context.taskId)).toEqual(['o']);
    expect(ledger.spaceLoaded(scope)).toBe(false);
    expect(ledger.mainHead(scope)).toBeNull();
    expect(ledger.pullOrigin(scope)).toBeNull();
    expect(ledger.protection(scope)).toBeNull();
    expect(ledger.pendingRequests(scope)).toEqual([]);
    expect(ledger.opened(scope)).toBeNull();
    expect(ledger.workbench('alice')).toBeNull();
    expect(ledger.list('bob')).toHaveLength(1);
    expect(ledger.workbench('bob')).not.toBeNull();
    expect(ledger.spaceLoaded({ ...scope, userId: 'bob' })).toBe(true);
  });
});

describe('数据模式清单随本机副本落盘（ADMIN-US-239）', () => {
  const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
  it('按版本存清单（版本不可变），另记上次在线读到的当前版本；按工作台与账号分键；读不懂的值当作没有', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    expect(ledger.schemaVersion(scope)).toBeNull();
    expect(ledger.schemaManifest(scope, 1)).toBeNull();
    ledger.setSchemaManifest(scope, 1, assetSchema);
    ledger.setSchemaVersion(scope, 1);
    expect(ledger.schemaVersion(scope)).toBe(1);
    expect(ledger.schemaManifest(scope, 1)).toEqual(assetSchema);
    expect(ledger.schemaManifest(scope, 2)).toBeNull();
    expect(ledger.schemaManifest({ ...scope, userId: 'bob' }, 1)).toBeNull();
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)!;
      if (key.includes('schema')) storage.setItem(key, '{坏了');
    }
    expect(ledger.schemaManifest(scope, 1)).toBeNull();
    expect(ledger.schemaVersion(scope)).toBeNull();
  });
});

describe('可写地打开过副本的应用编号（ADMIN-US-292 AC#8）', () => {
  it('按账号与工作台分键，只升不降；没记过或读不懂时为 null；键能从 storage 事件里认出来', () => {
    const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    expect(ledger.copySchemaVersion(scope)).toBeNull();
    ledger.setCopySchemaVersion(scope, 3);
    ledger.setCopySchemaVersion(scope, 2);
    expect(ledger.copySchemaVersion(scope)).toBe(3);
    expect(ledger.copySchemaVersion({ ...scope, userId: 'bob' })).toBeNull();
    const key = storage.key(0)!;
    expect(isCopySchemaKey(key)).toBe(true);
    expect(isCopySchemaKey('admin-collaboration-schema-version-v1:x')).toBe(false);
    storage.setItem(key, '坏了');
    expect(ledger.copySchemaVersion(scope)).toBeNull();
  });
});

describe('自动重试期限：比服务端回执保留期早一天', () => {
  it('期限内可以自动重试，到期或没有有效时间时不再自动重试', () => {
    expect(autoRetryWindowMs).toBe(receiptRetentionMs - 86_400_000);
    const now = 1_000_000_000_000;
    expect(retryWindowPassed(now - autoRetryWindowMs + 1, now)).toBe(false);
    expect(retryWindowPassed(now - autoRetryWindowMs, now)).toBe(true);
    expect(retryWindowPassed(undefined, now)).toBe(true);
    expect(retryWindowPassed(Number.NaN, now)).toBe(true);
  });
});

describe('待确认请求按 用户 × 工作台、按幂等键各自成键（ADMIN-US-232）', () => {
  const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
  const request = (operationId: string, createdAt: number): PendingRequest => ({
    operationId,
    type: 'upload',
    branchId: 'branch-a',
    branchName: '甲',
    createdAt,
    command: null,
    range: { expectedHead: 'h0', head: 'h1' },
    code: 'unavailable',
    missing: false
  });
  /** 走平台的命令的记录，带着发给平台的请求。 */
  const translated = (operationId: string, type: string): PendingRequest => ({
    ...request(operationId, 5),
    type,
    command: { type },
    range: null,
    team: {
      client: 'pulls',
      call: 'merge',
      path: 'pulls/pr-1/merge',
      body: { operationId, candidateId: 'c1', meta: { admin: { type, fingerprint: 'f' } } }
    }
  });

  it('按首次发出时间列出；关掉重开（新建实例读同一份存储）仍在；别的工作台与别的用户看不到', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.writePending(scope, request('b', 20));
    ledger.writePending(scope, request('a', 10));
    expect(new TaskLedger(storage).pendingRequests(scope).map(item => item.operationId)).toEqual(['a', 'b']);
    expect(ledger.pendingRequests({ ...scope, teamId: 'other' })).toEqual([]);
    expect(ledger.pendingRequests({ ...scope, userId: 'bob' })).toEqual([]);
    expect(ledger.pendingRequest(scope, 'a')).toMatchObject({ createdAt: 10 });
    expect(ledger.list('alice')).toEqual([]);
  });

  it('同一个幂等键再写即改写；清掉一条不碰别的；两个实例交错写不互相覆盖', () => {
    const storage = memoryStorage();
    const first = new TaskLedger(storage);
    const second = new TaskLedger(storage);
    first.writePending(scope, request('a', 10));
    second.writePending(scope, request('b', 20));
    first.writePending(scope, { ...request('a', 10), missing: true });
    second.removePending(scope, 'b');
    expect(first.pendingRequests(scope)).toEqual([{ ...request('a', 10), missing: true }]);
  });

  it('损坏的记录（不是 JSON、缺字段、首次发出时间无效）按没有处理并清掉', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    ledger.writePending(scope, request('ok', 1));
    const prefix = pendingPrefix(scope);
    storage.setItem(`${prefix}broken`, '{not json');
    storage.setItem(`${prefix}partial`, JSON.stringify({ operationId: 'partial', type: 'upload' }));
    storage.setItem(`${prefix}nan`, JSON.stringify({ ...request('nan', 1), createdAt: 'yesterday' }));
    expect(ledger.pendingRequests(scope).map(item => item.operationId)).toEqual(['ok']);
    expect(storage.getItem(`${prefix}broken`)).toBeNull();
    expect(storage.getItem(`${prefix}partial`)).toBeNull();
    expect(ledger.pendingRequest(scope, 'nan')).toBeUndefined();
  });

  it('阶段 M 之前写下的成员调整与撤回邀请记录（member、revoke_invite）不再列出；清掉它们交回条数，别的记录与别的工作台不动（ADMIN-US-290）', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    const retired = (operationId: string, type: string): PendingRequest => ({
      ...request(operationId, 5),
      type,
      branchId: null,
      branchName: null,
      range: null,
      command: { type, expectedGeneration: 1 }
    });
    ledger.writePending(scope, request('upload', 1));
    ledger.writePending(scope, retired('member', 'member'));
    ledger.writePending(scope, retired('revoke', 'revoke_invite'));
    const other = { ...scope, appId: 'other' };
    ledger.writePending(other, retired('elsewhere', 'member'));
    expect(ledger.pendingRequests(scope).map(item => item.operationId)).toEqual(['upload']);
    expect(ledger.dropRetiredPending(scope)).toBe(2);
    expect(ledger.pendingRequest(scope, 'member')).toBeUndefined();
    expect(ledger.pendingRequest(scope, 'revoke')).toBeUndefined();
    expect(ledger.pendingRequest(scope, 'upload')).toMatchObject({ type: 'upload' });
    expect(ledger.pendingRequest(other, 'elsewhere')).toMatchObject({ type: 'member' });
    expect(ledger.dropRetiredPending(scope)).toBe(0);
  });

  it('走平台的命令连同发给平台的请求原样存取；键不变，仍是 -pending-v2（ADMIN-US-290 阶段 E2）', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    const merge = translated('merge-op', 'merge');
    ledger.writePending(scope, merge);
    expect(storage.key(0)).toBe('admin-collaboration-pending-v2:["alice","team","app"]:merge-op');
    const kept = new TaskLedger(storage).pendingRequest(scope, 'merge-op');
    expect(kept).toEqual(merge);
    expect(JSON.stringify(kept!.team!.body)).toBe(JSON.stringify(merge.team!.body));
    expect(ledger.pendingRequests(scope)).toEqual([merge]);
  });

  it('存下的平台请求形状不对、或幂等键不是这条记录的：按损坏处理并清掉，不重发一份说不清的请求', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    const good = translated('op', 'merge');
    const broken: unknown[] = [
      null,
      'pulls',
      { ...good.team, client: 'admin' },
      { ...good.team, call: 1 },
      { ...good.team, path: undefined },
      { ...good.team, body: null },
      { ...good.team, body: { ...good.team!.body, operationId: 'other' } }
    ];
    for (const team of broken) {
      storage.setItem(`${pendingPrefix(scope)}op`, JSON.stringify({ ...good, team }));
      expect(ledger.pendingRequest(scope, 'op'), JSON.stringify(team)).toBeUndefined();
      expect(ledger.pendingRequests(scope)).toEqual([]);
      expect(storage.getItem(`${pendingPrefix(scope)}op`)).toBeNull();
    }
  });

  it('阶段 C 的客户端写下的、没有平台请求的记录：清掉并交回条数；推送、Admin 自己的命令、带着请求的与别的工作台的不动（ADMIN-US-290 阶段 E2）', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    const untranslated = (operationId: string, type: string): PendingRequest => ({
      ...translated(operationId, type),
      team: undefined
    });
    ledger.writePending(scope, request('upload', 1));
    ledger.writePending(scope, untranslated('thread', 'thread'));
    ledger.writePending(scope, untranslated('submit', 'submit'));
    ledger.writePending(scope, untranslated('policy', 'policy'));
    ledger.writePending(scope, translated('merge', 'merge'));
    const other = { ...scope, appId: 'other' };
    ledger.writePending(other, untranslated('elsewhere', 'submit'));
    expect(ledger.dropUntranslatedPending(scope)).toBe(2);
    expect(ledger.pendingRequests(scope).map(item => item.operationId)).toEqual(['upload', 'merge', 'thread']);
    expect(ledger.pendingRequest(other, 'elsewhere')).toMatchObject({ type: 'submit' });
    expect(ledger.dropUntranslatedPending(scope)).toBe(0);
  });

  it('阶段 C 留下的、没有平台请求的记录还没清掉时也不列出：确认不了、重发不了，不能当成一条可以重试的（ADMIN-US-290 阶段 E2）', () => {
    const ledger = new TaskLedger(memoryStorage());
    ledger.writePending(scope, { ...translated('submit', 'submit'), team: undefined });
    ledger.writePending(scope, translated('merge', 'merge'));
    expect(ledger.pendingRequests(scope).map(item => item.operationId)).toEqual(['merge']);
    // 没有删：清掉它们、提示一次由控制器做
    expect(ledger.dropUntranslatedPending(scope)).toBe(1);
  });
});

describe('推送的平台请求由本机记录重建（ADMIN-US-290 阶段 E2，T36）', () => {
  const branch = context('branch-a');
  const commits = [
    taskCommit({
      id: 'c1',
      parent: 'root',
      authorId: 'alice',
      message: '调价',
      changes: diffAssets({}, { category: { entity: 'AssetCategory', fields: { name: '办公设备' } } })
    })
  ];
  /** 关掉重开之后由本机记录里的这次上传重建出请求，翻成平台的。 */
  async function rebuilt(upload: PendingUpload, refHead: string | null) {
    const storage = memoryStorage();
    new TaskLedger(storage).write(branch, () => ({ ...entry('branch-a'), uploads: [upload] }));
    const [kept] = new TaskLedger(storage).read(branch)!.uploads;
    return teamRequestOf(uploadCommand(branch.taskId, kept, commits), { refHead });
  }
  const upload = (register: PendingUpload['register']): PendingUpload => ({
    operationId: 'op-1',
    expectedHead: 'root',
    head: 'c1',
    createdAt: 7,
    register
  });

  it('首次推送带登记信息（名称、起点；声明过原起点时也带），预期头是 null；本机记账用的时间与头不发出', async () => {
    const { path, call, body } = await rebuilt(upload({ name: '调价', base: 'root', originBase: 'b0' }), null);
    expect({ path, call }).toEqual({ path: 'commits', call: 'upload' });
    expect(body).toEqual({
      operationId: 'op-1',
      ref: 'tasks/branch-a',
      expectedHead: null,
      commits,
      meta: {
        register: { name: '调价', base: 'root', originBase: 'b0' },
        admin: { type: 'upload', fingerprint: expect.any(String) }
      }
    });
  });

  it('第一次的回应丢了、云端已收下这一批之后再重建：请求体逐字节相同，平台按幂等键交回原来的回执', async () => {
    const register = { name: '调价', base: 'root', originBase: null };
    const first = await rebuilt(upload(register), null);
    const again = await rebuilt(upload(register), 'c1');
    expect(JSON.stringify(again)).toBe(JSON.stringify(first));
  });

  it('已登记的分支照记录里的预期头，不带登记信息', async () => {
    const { body } = await rebuilt(upload(null), 'elsewhere');
    expect(body).toMatchObject({ expectedHead: 'root', meta: { admin: { type: 'upload' } } });
    expect(body['meta']).not.toHaveProperty('register');
  });
});

describe('更新分支的本机记录（ADMIN-US-256 步骤二）', () => {
  it('原起点只在第一次更新时记下：仅在此设备的分支更新后起点改为新起点、改指新平台分支，第二次更新不改原起点', () => {
    const local: TaskEntry = {
      ...entry('local'),
      registered: false,
      base: 'b0',
      remoteHead: 'b0',
      behind: 3,
      unpushed: 4,
      updating: { branchId: 'task/local/new' }
    };
    const once = updatedEntry(local, { branchId: 'task/local/new', base: 'b1', unpushed: 2 });
    expect(once).toMatchObject({
      context: local.context,
      name: local.name,
      nameSource: 'user',
      registered: false,
      branchId: 'task/local/new',
      base: 'b1',
      remoteHead: 'b1',
      originBase: 'b0',
      behind: 0,
      unpushed: 2,
      uploads: []
    });
    expect(once.updating).toBeUndefined();
    const twice = updatedEntry(once, { branchId: 'task/local/newer', base: 'b2', unpushed: 0 });
    expect(twice).toMatchObject({ base: 'b2', remoteHead: 'b2', originBase: 'b0', unpushed: 0 });
    expect(twice.unpushedSince).toBeUndefined();
  });

  it('接替被接受后的改指：接替分支的条目继承名称、已登记、以新起点为起点、云端头是回执的头、记下接替自与原起点；原起点取原分支的原起点或起点', () => {
    const original: TaskEntry = {
      ...entry('old'),
      base: 'b0',
      remoteHead: 'h0',
      behind: 3,
      unpushed: 1,
      succession: {
        operationId: 'op',
        taskId: 'new',
        branchId: 'task/new/1',
        base: 'b1',
        head: 'h1',
        expectedHead: 'h0',
        createdAt: 5,
        origin: { head: 'h0', workingTree: 2 }
      }
    };
    const next = successorEntry(original, { head: 'h1', unpushed: 0, now: 9 });
    expect(next).toEqual({
      context: { ...original.context, taskId: 'new' },
      name: original.name,
      nameSource: 'user',
      base: 'b1',
      branchId: 'task/new/1',
      remoteHead: 'h1',
      registered: true,
      createdAt: original.createdAt,
      unpushed: 0,
      behind: 0,
      uploads: [],
      originBase: 'b0',
      succeededFrom: 'old',
      locked: false,
      verifiedAt: 9
    });
    const change = { head: 'h1', unpushed: 2, now: 9 };
    expect(successorEntry({ ...original, originBase: 'a0' }, change).originBase).toBe('a0');
    // 分了几批、只有第一批随接替登记发出：其余的计入未推送，保存时间沿用原分支的，没记过时取此刻（ADMIN-US-234）
    expect(successorEntry(original, change)).toMatchObject({ unpushed: 2, unpushedSince: 9 });
    expect(successorEntry({ ...original, unpushedSince: 5 }, change)).toMatchObject({ unpushed: 2, unpushedSince: 5 });
    expect(() => successorEntry({ ...original, succession: undefined }, change)).toThrow();
  });

  it('接替标记与进行中标记随条目落盘，跨实例读得到', () => {
    const storage = memoryStorage();
    const ledger = new TaskLedger(storage);
    const marker = {
      operationId: 'op',
      taskId: 'new',
      branchId: 'task/new/1',
      base: 'b1',
      head: 'h1',
      expectedHead: 'h0',
      createdAt: 5,
      origin: { head: 'h0', workingTree: 2 }
    };
    ledger.write(context('old'), () => ({ ...entry('old'), succession: marker, updating: { branchId: 'task/old/2' } }));
    expect(new TaskLedger(storage).read(context('old'))).toMatchObject({
      succession: marker,
      updating: { branchId: 'task/old/2' }
    });
  });

  it('跟到接替分支（另一台设备，ADMIN-US-256 步骤三）：条目改指接替分支，名称、起点、接替自与原起点取团队页里接替分支的值，云端头是导入到的头；建分支时间沿用原条目', () => {
    const original: TaskEntry = { ...entry('old'), base: 'b0', remoteHead: 'h0', behind: 3, unpushed: 0, createdAt: 4 };
    const successor = { id: 'new', name: '调价', base: 'b1', succeededFrom: 'old', originBase: 'b0' };
    const followed = followedEntry(original, successor, {
      branchId: 'task/new/1',
      head: 'h1',
      behind: 2,
      unpushed: 0,
      now: 9
    });
    expect(followed).toEqual({
      context: { ...original.context, taskId: 'new' },
      name: '调价',
      nameSource: 'user',
      base: 'b1',
      branchId: 'task/new/1',
      remoteHead: 'h1',
      registered: true,
      createdAt: 4,
      unpushed: 0,
      behind: 2,
      uploads: [],
      originBase: 'b0',
      succeededFrom: 'old',
      locked: false,
      verifiedAt: 9
    });
    // 搬过来的修改：未推送数与起算时间
    const moved = followedEntry(
      original,
      { ...successor, originBase: null },
      {
        branchId: 'task/new/1',
        head: 'h1',
        behind: 0,
        unpushed: 3,
        now: 9
      }
    );
    expect(moved).toMatchObject({ unpushed: 3, unpushedSince: 9 });
    expect(
      followedEntry({ ...original, unpushedSince: 2 }, successor, {
        branchId: 'task/new/1',
        head: 'h1',
        behind: 0,
        unpushed: 3,
        now: 9
      }).unpushedSince
    ).toBe(2);
    expect('originBase' in moved).toBe(false);
  });

  it('离线记下的云端分支状态可以是已被接替（此设备还有内容、照列的原分支）', () => {
    const ledger = new TaskLedger(memoryStorage());
    const scope = { userId: 'alice', teamId: 'team', appId: 'app' };
    const branches = [
      { id: 'new', name: '调价', state: 'pushed' as const },
      { id: 'old', name: '调价', state: 'succeeded' as const }
    ];
    ledger.rememberRemoteBranches(scope, branches);
    expect(ledger.remoteBranches(scope)).toEqual(branches);
  });
});

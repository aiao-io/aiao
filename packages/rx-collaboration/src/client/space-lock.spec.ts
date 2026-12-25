import { afterEach, describe, expect, it, vi } from 'vitest';
import { ackTimeoutMs, lockName, spaceKey, SpaceLock, whenSpaceClosed, type SpaceMessage } from './space-lock.js';
import { MemoryChannelHub, MemoryLocks } from './space-lock.testing.js';

/** 同一浏览器里的两个标签页：共用锁，各开一个通道。 */
function tabs() {
  const locks = new MemoryLocks();
  const hub = new MemoryChannelHub();
  const a = new SpaceLock('space-db', 'tab-a', locks, hub.open());
  const b = new SpaceLock('space-db', 'tab-b', locks, hub.open());
  return { locks, hub, a, b };
}

afterEach(() => vi.useRealTimers());

describe('空间级的锁与通道（ADMIN-US-250）', () => {
  it('独占段：发 begin、等另一页回执再执行，结束发 end；期间锁被独占持有', async () => {
    const { locks, a, b } = tabs();
    const seen: SpaceMessage['type'][] = [];
    b.subscribe(message => seen.push(message.type));
    const held = await a.exclusive('switch', async () => {
      expect(seen).toEqual(['begin']);
      return locks.heldExclusive(lockName('space-db'));
    });
    expect(held).toBe(true);
    await vi.waitFor(() => expect(seen).toEqual(['begin', 'end']));
    expect(locks.heldExclusive(lockName('space-db'))).toBe(false);
  });

  it('收到独占段通知后先通知本页的订阅方，再向发起页发回执', async () => {
    const locks = new MemoryLocks();
    const hub = new MemoryChannelHub();
    const a = new SpaceLock('space-db', 'tab-a', locks, hub.open());
    const channel = hub.open();
    const b = new SpaceLock('space-db', 'tab-b', locks, channel);
    const post = channel.postMessage.bind(channel);
    const order: string[] = [];
    vi.spyOn(channel, 'postMessage').mockImplementation(message => {
      if (message.type === 'ack') order.push('ack');
      post(message);
    });
    b.subscribe(message => order.push(message.type));

    await a.exclusive('pull', async () => void order.push('pull'));

    expect(order).toEqual(['begin', 'ack', 'pull', 'end', 'ack']);
    a.close();
    b.close();
  });

  it('拿到锁就调用 entered（本页的遮罩立即挡住），之后才发 begin、等回执、执行；拿不到锁时不调用，排队的轮到时才调用（ADMIN-US-250 AC#3）', async () => {
    const { a, b } = tabs();
    let release: () => void = () => undefined;
    const pulling = a.exclusive('pull', () => new Promise<void>(resolve => (release = resolve)));
    await new Promise(resolve => setTimeout(resolve, 0));
    const refused = vi.fn();
    await expect(b.exclusive('switch', async () => undefined, undefined, refused)).rejects.toMatchObject({
      code: 'running'
    });
    expect(refused).not.toHaveBeenCalled();
    const turn = vi.fn();
    const entering = b.queued('enter', async () => 'entered', undefined, undefined, turn);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(turn).not.toHaveBeenCalled();
    release();
    await pulling;
    await expect(entering).resolves.toBe('entered');
    expect(turn).toHaveBeenCalledOnce();
    // 只有一页：begin 没有回执、要等满上限，entered 在等之前就已调用；work 失败时 entered 也只调用一次
    vi.useFakeTimers();
    const alone = new SpaceLock('other-db', 'tab-c', new MemoryLocks(), new MemoryChannelHub().open());
    const order: string[] = [];
    const done = alone.exclusive(
      'pull',
      async () => void order.push('work'),
      undefined,
      () => order.push('entered')
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(['entered']);
    await vi.advanceTimersByTimeAsync(ackTimeoutMs);
    expect(order).toEqual(['entered', 'work']);
    await vi.advanceTimersByTimeAsync(ackTimeoutMs);
    await done;
    const failing = alone.exclusive(
      'pull',
      async () => {
        order.push('failed');
        throw new Error('落地失败');
      },
      undefined,
      () => order.push('entered')
    );
    const settled = expect(failing).rejects.toThrow('落地失败');
    await vi.advanceTimersByTimeAsync(ackTimeoutMs * 2);
    await settled;
    expect(order).toEqual(['entered', 'work', 'entered', 'failed']);
  });

  it('另一页在独占段里时，本页的独占段与推送都不排队，按正在做什么拒绝（running）', async () => {
    const { a, b } = tabs();
    let release: () => void = () => undefined;
    const running = a.exclusive('pull', () => new Promise<void>(resolve => (release = resolve)));
    await vi.waitFor(() => expect(release).not.toBe(undefined));
    await new Promise(resolve => setTimeout(resolve, 0));
    await expect(b.exclusive('switch', async () => undefined)).rejects.toMatchObject({
      code: 'running',
      message: '另一个标签页正在拉取'
    });
    await expect(b.push(async () => undefined)).rejects.toMatchObject({
      code: 'running',
      message: '另一个标签页正在拉取'
    });
    release();
    await running;
    await expect(b.exclusive('switch', async () => 'ok')).resolves.toBe('ok');
  });

  it('排队的独占段（进入空间）：另一页在独占段或推送段里时不拒绝，等它结束再执行，照样发 begin 与带位置的 end（AC#14）', async () => {
    const { locks, a, b } = tabs();
    const seen: SpaceMessage['type'][] = [];
    a.subscribe(message => message.type !== 'ack' && seen.push(message.type));
    let release: () => void = () => undefined;
    const pulling = a.exclusive('pull', () => new Promise<void>(resolve => (release = resolve)));
    await new Promise(resolve => setTimeout(resolve, 0));
    const order: string[] = [];
    const entering = b.queued(
      'enter',
      async () => {
        order.push('enter');
        return locks.heldExclusive(lockName('space-db'));
      },
      async () => 'branch-b'
    );
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(order).toEqual([]);
    order.push('pull-done');
    release();
    await pulling;
    await expect(entering).resolves.toBe(true);
    expect(order).toEqual(['pull-done', 'enter']);
    await vi.waitFor(() => expect(seen).toEqual(['begin', 'end']));
    let pushed: () => void = () => undefined;
    const pushing = a.push(() => new Promise<void>(resolve => (pushed = resolve)));
    await new Promise(resolve => setTimeout(resolve, 0));
    const after = b.queued('enter', async () => 'entered');
    await new Promise(resolve => setTimeout(resolve, 10));
    pushed();
    await pushing;
    await expect(after).resolves.toBe('entered');
  });

  it('推送段：其他页照常拿共享锁（保存不挡），推送、拉取与切换被拒；结束时发带边界的 end', async () => {
    const { a, b } = tabs();
    const ends: boolean[] = [];
    b.subscribe(message => message.type === 'end' && ends.push(message.push));
    let release: () => void = () => undefined;
    const pushing = a.push(() => new Promise<void>(resolve => (release = resolve)));
    await new Promise(resolve => setTimeout(resolve, 0));
    await expect(b.exclusive('switch', async () => undefined)).rejects.toMatchObject({ code: 'running' });
    await expect(b.push(async () => undefined)).rejects.toMatchObject({ message: '另一个标签页正在推送' });
    release();
    await pushing;
    await vi.waitFor(() => expect(ends).toEqual([true]));
  });

  it('本页自己的推送段还没结束时本页再推送或起独占段：按 running 拒绝并写明本页正在推送，不写成另一个标签页；推送段结束（成败都）后照常', async () => {
    const { a, b } = tabs();
    let release: () => void = () => undefined;
    const pushing = a.push(() => new Promise<void>(resolve => (release = resolve)));
    await new Promise(resolve => setTimeout(resolve, 0));
    const again = vi.fn(async () => undefined);
    await expect(a.push(again)).rejects.toMatchObject({
      code: 'running',
      message: '本页正在推送',
      details: { operation: 'push' }
    });
    expect(again).not.toHaveBeenCalled();
    await expect(a.exclusive('switch', async () => undefined)).rejects.toMatchObject({
      code: 'running',
      message: '本页正在推送'
    });
    // 另一页照旧按另一个标签页正在推送拒绝
    await expect(b.push(async () => undefined)).rejects.toMatchObject({ message: '另一个标签页正在推送' });
    release();
    await pushing;
    await expect(a.push(() => Promise.reject(new Error('上传失败')))).rejects.toThrow('上传失败');
    await expect(a.push(async () => 'ok')).resolves.toBe('ok');
  });

  it('本机副本修复（ADMIN-US-236）：独占段的 begin 写明 repair；期间另一页的独占段与推送按「另一个标签页正在修复本机副本」拒绝，结束后照常', async () => {
    const { a, b } = tabs();
    const begun: string[] = [];
    b.subscribe(message => message.type === 'begin' && begun.push(message.operation));
    let release: () => void = () => undefined;
    const repairing = a.exclusive('repair', () => new Promise<void>(resolve => (release = resolve)));
    await vi.waitFor(() => expect(begun).toEqual(['repair']));
    await expect(b.exclusive('switch', async () => undefined)).rejects.toMatchObject({
      code: 'running',
      message: '另一个标签页正在修复本机副本',
      details: { operation: 'repair' }
    });
    await expect(b.push(async () => undefined)).rejects.toMatchObject({
      code: 'running',
      message: '另一个标签页正在修复本机副本'
    });
    release();
    await repairing;
    await expect(b.exclusive('pull', async () => 'ok')).resolves.toBe('ok');
  });

  it('独占段动作 update 写明另一个标签页正在更新分支', async () => {
    const { a, b } = tabs();
    const begun: string[] = [];
    b.subscribe(message => message.type === 'begin' && begun.push(message.operation));
    let release: () => void = () => undefined;
    const updating = a.exclusive('update', () => new Promise<void>(resolve => (release = resolve)));
    await vi.waitFor(() => expect(begun).toEqual(['update']));
    // 更新分支（ADMIN-US-256）的两段都占「更新分支」：期间另一页的独占段与推送都按它拒绝，不排队
    await expect(b.exclusive('switch', async () => undefined)).rejects.toMatchObject({
      code: 'running',
      message: '另一个标签页正在更新分支',
      details: { operation: 'update' }
    });
    await expect(b.push(async () => undefined)).rejects.toMatchObject({
      code: 'running',
      message: '另一个标签页正在更新分支'
    });
    release();
    await updating;
    await expect(b.exclusive('pull', async () => 'ok')).resolves.toBe('ok');
  });

  it('推送段的 end 写明撤销边界推进了没有：按 work 的结果判定；不给判定与 work 失败时按推进了（失败之前可能已存成版本）', async () => {
    const { a, b } = tabs();
    const advanced: boolean[] = [];
    b.subscribe(message => message.type === 'end' && message.push && advanced.push(message.advanced));
    const pushed = (outcome: string) => outcome === 'pushed';
    await expect(a.push(async () => 'stale', pushed)).resolves.toBe('stale');
    await expect(a.push(async () => 'pushed', pushed)).resolves.toBe('pushed');
    await a.push(async () => undefined);
    const failing = async (): Promise<string> => {
      throw new Error('上传失败');
    };
    await expect(a.push(failing, pushed)).rejects.toThrow('上传失败');
    await vi.waitFor(() => expect(advanced).toEqual([false, true, true, true]));
  });

  it('跟随方排队等共享锁：独占段结束后才拿到；没有另一页回执时最多等 300 毫秒', async () => {
    const { a, b } = tabs();
    let release: () => void = () => undefined;
    const order: string[] = [];
    const running = a.exclusive('switch', () =>
      new Promise<void>(resolve => (release = resolve)).then(() => order.push('end'))
    );
    await new Promise(resolve => setTimeout(resolve, 0));
    const turn = b.waitTurn().then(() => order.push('turn'));
    release();
    await Promise.all([running, turn]);
    expect(order).toEqual(['end', 'turn']);
    // 只有一页：没有回执，等满上限后照常执行
    vi.useFakeTimers();
    const alone = new SpaceLock('other-db', 'tab-c', new MemoryLocks(), new MemoryChannelHub().open());
    const work = vi.fn(async () => undefined);
    const done = alone.exclusive('pull', work);
    await vi.advanceTimersByTimeAsync(299);
    expect(work).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(work).toHaveBeenCalledOnce();
    // end 同样最多等 300 毫秒的回执
    await vi.advanceTimersByTimeAsync(300);
    await done;
  });

  it('两个标签页排队进入：第三页的两次跟随都读到放锁时的最终位置，不误判为发起页崩溃', async () => {
    const { locks, hub, a, b } = tabs();
    const follower = new SpaceLock('space-db', 'tab-c', locks, hub.open());
    const turns: ReturnType<SpaceLock['waitTurn']>[] = [];
    follower.subscribe(message => {
      if (message.type === 'begin') turns.push(follower.waitTurn());
    });
    const hold = Promise.withResolvers<void>();
    const held = locks.request(lockName('space-db'), { mode: 'exclusive' }, () => hold.promise);
    const first = a.queued(
      'enter',
      async () => undefined,
      async () => 'branch-1'
    );
    const second = b.queued(
      'enter',
      async () => undefined,
      async () => 'branch-2'
    );
    hold.resolve();
    await Promise.all([held, first, second]);
    const position = { branchId: 'branch-2', advanced: true };
    await expect(Promise.all(turns)).resolves.toEqual([position, position]);
    await expect(follower.waitTurn()).resolves.toBeUndefined();
  });

  it('独占段的 end 带上发起页结束时的位置，等跟随方回执再放锁：跟随方拿到锁时取到它；没收到 end 时为 undefined', async () => {
    const { a, b } = tabs();
    let release: () => void = () => undefined;
    const running = a.exclusive(
      'switch',
      () => new Promise<void>(resolve => (release = resolve)),
      async () => 'branch-2'
    );
    await new Promise(resolve => setTimeout(resolve, 0));
    const turn = b.waitTurn();
    release();
    await running;
    await expect(turn).resolves.toEqual({ branchId: 'branch-2', advanced: true });
    // 取走之后再等一次：没有新的 end
    await expect(b.waitTurn()).resolves.toBeUndefined();
    // 读位置失败按 null
    await a.exclusive(
      'pull',
      async () => undefined,
      () => Promise.reject(new Error('closed'))
    );
    await expect(b.waitTurn()).resolves.toEqual({ branchId: null, advanced: true });
  });

  it('独占段的 end 带上撤销边界推进了没有：只读的独占段（更新分支的第一段）为 false、出错时也是，跟随方拿到锁时一并取到；不声明时与排队的独占段都按推进了（ADMIN-US-250 撤销边界，ADMIN-US-256）', async () => {
    const { a, b } = tabs();
    const ends: boolean[] = [];
    b.subscribe(message => message.type === 'end' && !message.push && ends.push(message.advanced));
    await a.exclusive(
      'update',
      async () => undefined,
      async () => 'branch-1',
      undefined,
      false
    );
    await expect(b.waitTurn()).resolves.toEqual({ branchId: 'branch-1', advanced: false });
    await a.exclusive(
      'update',
      async () => undefined,
      async () => 'branch-1'
    );
    await expect(b.waitTurn()).resolves.toEqual({ branchId: 'branch-1', advanced: true });
    // 只读的独占段里出错：照样不推进（它不写分支、不写本机记录）
    await expect(
      a.exclusive(
        'update',
        () => Promise.reject(new Error('读不出来')),
        async () => 'branch-1',
        undefined,
        false
      )
    ).rejects.toThrow('读不出来');
    await expect(b.waitTurn()).resolves.toEqual({ branchId: 'branch-1', advanced: false });
    // 排队的独占段（进入工作台）总是推进
    await a.queued(
      'enter',
      async () => undefined,
      async () => 'branch-2'
    );
    await expect(b.waitTurn()).resolves.toEqual({ branchId: 'branch-2', advanced: true });
    expect(ends).toEqual([false, true, false, true]);
  });

  it('推送途中通道被关掉（换空间、退出）：推送照常走完并放锁，结束消息不再发、不报错', async () => {
    const { locks, a } = tabs();
    let release: () => void = () => undefined;
    const pushing = a.push(() => new Promise<string>(resolve => (release = () => resolve('done'))));
    await new Promise(resolve => setTimeout(resolve, 0));
    a.close();
    release();
    await expect(pushing).resolves.toBe('done');
    expect(locks.heldExclusive(lockName('space-db'))).toBe(false);
    await expect(a.exclusive('switch', async () => 'ok')).resolves.toBe('ok');
  });

  it('本页有写入时广播 changed；关闭后不再收到消息', async () => {
    const { a, b } = tabs();
    const seen = vi.fn();
    b.subscribe(seen);
    a.changed();
    await vi.waitFor(() => expect(seen).toHaveBeenCalledWith({ type: 'changed', from: 'tab-a' }));
    b.close();
    a.changed();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(seen).toHaveBeenCalledOnce();
  });
});

describe('工作台的库开着（ADMIN-US-234 AC#6）', () => {
  const scope = { userId: 'alice', teamId: 'team', appId: 'app' };

  it('开着库的页面持有共享锁：等待上限内拿不到独占锁时拒绝（state），不执行删除；放开之后照常执行', async () => {
    const locks = new MemoryLocks();
    const page = new SpaceLock(spaceKey(scope), 'tab-a', locks, new MemoryChannelHub().open());
    const release = page.holdOpen();
    await new Promise(resolve => setTimeout(resolve, 0));
    const drop = vi.fn(async () => 'dropped');
    await expect(whenSpaceClosed(locks, scope, 20, drop)).rejects.toMatchObject({
      code: 'state',
      message: '工作台仍在其他标签页里开着：关闭那些标签页后重试'
    });
    expect(drop).not.toHaveBeenCalled();
    release();
    await expect(whenSpaceClosed(locks, scope, 20, drop)).resolves.toBe('dropped');
  });

  it('等待上限之内放开（刚离开的标签页还在关库）：等它放开再执行；删除本身的失败原样抛出', async () => {
    const locks = new MemoryLocks();
    const page = new SpaceLock(spaceKey(scope), 'tab-a', locks, new MemoryChannelHub().open());
    const release = page.holdOpen();
    await new Promise(resolve => setTimeout(resolve, 0));
    setTimeout(release, 5);
    await expect(whenSpaceClosed(locks, scope, 1000, async () => 'dropped')).resolves.toBe('dropped');
    const failure = new Error('删不掉');
    await expect(
      whenSpaceClosed(locks, scope, 1000, async () => {
        throw failure;
      })
    ).rejects.toBe(failure);
  });
});

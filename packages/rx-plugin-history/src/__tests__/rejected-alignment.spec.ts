/**
 * @fileoverview 一行被拒、别的分支也改过它：推送当场把本机退到远端的样子，之后切来切去都不变。
 *
 * @remarks
 * 这里的 {@link MemoryDevice} 照推送一侧的规则对齐业务表、改写被拒的那条记下的旧值，切换之后再看表里是什么。
 * 远端的值一律与本机原来的旧值不同：哪一步写回了本机的旧值，一眼看得出来。
 */
import { describe, expect, it } from 'vitest';
import type { MemoryRow } from './fixtures/memory-branch-history.js';
import { MemoryDevice } from './fixtures/memory-device.js';

const REMOTE_ROW: MemoryRow = { title: '远', note: '远注' };

/** 远端此刻的行；缺省 a、b 都在，值都是别人改过的 */
const remoteOf = (rows: Readonly<Record<string, MemoryRow>> = { a: REMOTE_ROW, b: REMOTE_ROW }) =>
  new Map(Object.entries(rows));

/** 停在 `main` 上，有推过的 a、b 两行；`before` 在后面这些改动之前就分出去了 */
const pushed = (): MemoryDevice => {
  const device = new MemoryDevice();
  device.insert('a', { title: '旧', note: '旧注' });
  device.insert('b', { title: '旧', note: '旧注' });
  device.push(remoteOf(), () => false);
  device.branch('before');
  return device;
};

/** 依次切到这些分支，每次都是给定的样子 */
const expectWhenSwitching = async (
  device: MemoryDevice,
  entityId: string,
  steps: readonly (readonly [branchId: string, row: MemoryRow | undefined])[]
): Promise<void> => {
  for (const [branchId, row] of steps) {
    await device.switchTo(branchId);
    expect(device.rows.get(entityId), `切到 ${branchId}`).toEqual(row);
  }
};

const onMain = ({ branchId }: { readonly branchId: string }): boolean => branchId === 'main';

describe('同一轮里下级分支也改过这一行', () => {
  it('下级改的是别的字段：没改过的已经是远端的值，来回切换都不变', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('work');
    device.update('a', { note: '子注' });
    device.push(remoteOf(), onMain);
    expect(device.rows.get('a')).toEqual({ title: '远', note: '子注' });
    const [onRoot, onWork] = [
      { title: '远', note: '旧注' },
      { title: '远', note: '子注' }
    ];
    await expectWhenSwitching(device, 'a', [
      ['main', onRoot],
      ['work', onWork],
      ['main', onRoot],
      ['before', onRoot],
      ['main', onRoot]
    ]);
  });

  it('下级也改了同一个字段：切回来是远端的值，再切走也不变', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('work');
    device.update('a', { title: '子' });
    device.push(remoteOf(), onMain);
    const row = { title: '远', note: '旧注' };
    await expectWhenSwitching(device, 'a', [
      ['main', row],
      ['before', row],
      ['work', { title: '子', note: '旧注' }],
      ['main', row]
    ]);
  });

  it('下级的也被拒：整行都是远端的，来回切换都不变', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('work');
    device.update('a', { note: '子注' });
    device.push(remoteOf(), () => true);
    await expectWhenSwitching(device, 'a', [
      ['main', REMOTE_ROW],
      ['before', REMOTE_ROW],
      ['work', REMOTE_ROW]
    ]);
  });

  it('隔着两层分支都被拒、最下面的接受了：两条都退，接受的留着', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('child');
    device.update('a', { note: '子注' });
    await device.fork('grandchild');
    device.update('a', { extra: '孙' });
    device.push(remoteOf(), ({ branchId }) => branchId !== 'grandchild');
    const row = { title: '远', note: '远注' };
    expect(device.rows.get('a')).toEqual({ ...row, extra: '孙' });
    await device.switchTo('before');
    expect(device.rows.get('a')).toMatchObject(row);
    await device.switchTo('grandchild');
    expect(device.rows.get('a')).toEqual({ ...row, extra: '孙' });
  });

  it.each(['改了它', '删了它'])('被拒的是新建，下级%s：别的分支上都没有这一行', async edit => {
    const device = pushed();
    device.insert('c', { title: '我', note: '我注' });
    device.update('c', { title: '我2' });
    device.branch('sibling');
    device.update('c', { note: '我注2' });
    await device.fork('work');
    if (edit === '改了它') device.update('c', { note: '子注' });
    else device.delete('c');
    device.push(remoteOf(), onMain);
    // 下级的修改算数，那一行就在下级上；退掉的是它之前被拒的修改
    const onWork = edit === '改了它' ? { title: '我', note: '子注' } : undefined;
    expect(device.rows.get('c')).toEqual(onWork);
    await expectWhenSwitching(device, 'c', [
      ['main', undefined],
      ['work', onWork],
      ['before', undefined],
      ['sibling', undefined],
      ['work', onWork]
    ]);
  });

  it('被拒的是删掉又重建：远端有这一行，照修改对齐，来回切换都不变', async () => {
    const device = pushed();
    device.delete('a');
    device.insert('a', { title: '我', note: '我注' });
    await device.fork('work');
    device.update('a', { note: '子注' });
    device.push(remoteOf(), onMain);
    expect(device.rows.get('a')).toEqual({ title: '远', note: '子注' });
    await device.switchTo('main');
    expect(device.rows.get('a')).toMatchObject({ title: '远' });
  });

  it('远端已经没有这一行，下级还改着它：被拒的退回旧值，下级改的留着', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('work');
    device.update('a', { note: '子注' });
    device.push(remoteOf({ b: REMOTE_ROW }), onMain);
    const onWork = { title: '旧', note: '子注' };
    expect(device.rows.get('a')).toEqual(onWork);
    await expectWhenSwitching(device, 'a', [
      ['main', { title: '旧', note: '旧注' }],
      ['work', onWork]
    ]);
  });

  it('上级的改动写得更晚、同一轮被接受：不算下级，整行都对齐过', async () => {
    const device = pushed();
    await device.fork('work');
    device.update('a', { title: '子' });
    await device.switchTo('main');
    device.update('a', { note: '我注' });
    await device.switchTo('work');
    device.push(remoteOf(), ({ branchId }) => branchId === 'work');
    await expectWhenSwitching(device, 'a', [
      ['before', REMOTE_ROW],
      ['work', REMOTE_ROW]
    ]);
  });
});

describe('别的分支上还有同一行没推的改动', () => {
  it('写在这次推送的最后一条之后：照样退，别的分支上的改动不受影响', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    device.delete('b');
    await device.switchTo('before');
    device.update('a', { note: '别注' });
    device.update('b', { note: '别注' });
    await device.switchTo('main');
    device.push(remoteOf(), () => true);
    expect([...device.rows]).toEqual([
      ['a', REMOTE_ROW],
      ['b', REMOTE_ROW]
    ]);
    await device.switchTo('before');
    const onBefore = { title: '远', note: '别注' };
    expect([...device.rows]).toEqual([
      ['a', onBefore],
      ['b', onBefore]
    ]);
    device.push(remoteOf(), () => false);
    await expectWhenSwitching(device, 'b', [
      ['main', { title: '远', note: '旧注' }],
      ['before', onBefore]
    ]);
  });

  it('切到后来分出的分支再切回来：两边都没有被拒的值', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('work');
    device.update('a', { note: '子注' });
    await device.switchTo('main');
    device.push(remoteOf(), () => true);
    await expectWhenSwitching(device, 'a', [
      ['work', { title: '远', note: '子注' }],
      ['main', { title: '远', note: '旧注' }]
    ]);
  });

  it.each(['后来又改了别的记录', '后来新建又删掉一条'])(
    '写在这次推送的最后一条之前（%s）：一样退，来回切换都不变',
    async later => {
      const device = pushed();
      device.update('a', { title: '我' });
      await device.switchTo('before');
      device.update('a', { note: '别注' });
      await device.switchTo('main');
      if (later === '后来又改了别的记录') device.update('b', { note: '我注' });
      else {
        device.insert('c', { title: '我', note: '我注' });
        device.delete('c');
      }
      device.push(remoteOf(), ({ entityId }) => entityId === 'a');
      expect(device.rows.get('a')).toEqual(REMOTE_ROW);
      await device.switchTo('before');
      expect(device.rows.get('a')).toEqual({ title: '远', note: '别注' });
      await device.switchTo('main');
      expect(device.rows.get('a')).toMatchObject({ title: '远' });
    }
  );

  it('退回之后又改、又推，再被拒一次：早先被拒的不再出现', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.switchTo('before');
    device.update('a', { note: '别注' });
    await device.switchTo('main');
    device.push(remoteOf(), () => true);
    expect(device.rows.get('a')).toEqual(REMOTE_ROW);
    device.update('a', { title: '我2' });
    device.push(remoteOf(), () => false);
    device.update('a', { note: '我注' });
    device.push(remoteOf(), () => true);
    expect(device.rows.get('a')).toEqual(REMOTE_ROW);
    await device.switchTo('before');
    expect(device.rows.get('a')).toEqual({ title: '远', note: '别注' });
  });

  it('连着被拒两次：来回切换都是远端的值', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.switchTo('before');
    device.update('a', { note: '别注' });
    await device.switchTo('main');
    device.push(remoteOf(), () => true);
    device.update('a', { title: '我2' });
    device.push(remoteOf(), () => true);
    await expectWhenSwitching(device, 'a', [
      ['before', { title: '远', note: '别注' }],
      ['main', { title: '远', note: '旧注' }]
    ]);
  });
});

describe('退回之后又在别的分支上新建', () => {
  it('被拒的新建在一条分支上改过，另一条分支用同一个 id 新建：切过去是新建的那份', async () => {
    const device = pushed();
    device.insert('c', { title: '我', note: '我注' });
    await device.fork('left');
    device.update('c', { note: '左注' });
    await device.switchTo('main');
    device.update('b', { note: '我注' });
    device.push(remoteOf(), () => true);
    await device.switchTo('before');
    device.insert('c', { title: '新', note: '新注' });
    await expectWhenSwitching(device, 'c', [
      ['left', { title: '我', note: '左注' }],
      ['before', { title: '新', note: '新注' }],
      ['left', { title: '我', note: '左注' }]
    ]);
  });
});

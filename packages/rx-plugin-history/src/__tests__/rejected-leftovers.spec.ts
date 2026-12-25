/**
 * @fileoverview 一行被拒、别的分支也改过它：切换只撤业务表里还留着的，对齐过的不动。
 *
 * @remarks
 * 对没对齐不进日志，历史插件只能照日志推回来。这里的 {@link MemoryDevice} 照推送一侧的规则对齐业务表，
 * 切换之后再看表里是什么。远端的值一律与本机记下的旧值不同：把对齐过的当成没对齐，切换就会写回旧值。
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

  it('下级也改了同一个字段：切回来是旧值；之后拉到别人改的，再切走不动它', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('work');
    device.update('a', { title: '子' });
    device.push(remoteOf(), onMain);
    await expectWhenSwitching(device, 'a', [['main', { title: '旧', note: '旧注' }]]);
    device.pull('a', { title: '远' });
    await expectWhenSwitching(device, 'a', [
      ['before', { title: '远', note: '旧注' }],
      ['main', { title: '远', note: '旧注' }]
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

  it('下级接受了，下级的上级和它的上级都被拒：只对齐过靠下的那条，靠上的照旧撤掉', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('child');
    device.update('a', { note: '子注' });
    await device.fork('grandchild');
    device.update('a', { extra: '孙' });
    device.push(remoteOf(), ({ branchId }) => branchId !== 'grandchild');
    expect(device.rows.get('a')).toMatchObject({ title: '我', note: '远注' });
    await device.switchTo('before');
    expect(device.rows.get('a')).toMatchObject({ title: '旧', note: '远注' });
  });

  it.each(['改了它', '删了它'])('被拒的是新建，下级%s：切走之后都没有这一行', async edit => {
    const device = pushed();
    device.insert('c', { title: '我', note: '我注' });
    device.update('c', { title: '我2' });
    device.branch('sibling');
    device.update('c', { note: '我注2' });
    await device.fork('work');
    if (edit === '改了它') device.update('c', { note: '子注' });
    else device.delete('c');
    device.push(remoteOf(), onMain);
    await expectWhenSwitching(device, 'c', [
      ['main', undefined],
      ['work', undefined],
      ['before', undefined],
      ['sibling', undefined]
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

  it('远端已经没有这一行：什么都没对齐，被拒的值切走时撤掉', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('work');
    device.update('a', { note: '子注' });
    device.push(remoteOf({ b: REMOTE_ROW }), onMain);
    expect(device.rows.get('a')).toEqual({ title: '我', note: '子注' });
    await expectWhenSwitching(device, 'a', [['main', { title: '旧', note: '旧注' }]]);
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
  it('写在这次推送的最后一条之后：没有对齐，切走时撤干净', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    device.delete('b');
    await device.switchTo('before');
    device.update('a', { note: '别注' });
    device.update('b', { note: '别注' });
    await device.switchTo('main');
    device.push(remoteOf(), () => true);
    expect([...device.rows]).toEqual([['a', { title: '我', note: '旧注' }]]);
    await device.switchTo('before');
    expect(device.rows.get('a')).toEqual({ title: '旧', note: '别注' });
    expect(device.rows.get('b')).toEqual({ title: '旧', note: '别注' });
    // 那条后来推上去了，也还是当时没对齐
    device.push(remoteOf(), () => false);
    await expectWhenSwitching(device, 'b', [
      ['main', { title: '旧', note: '旧注' }],
      ['before', { title: '旧', note: '别注' }]
    ]);
  });

  it('没有对齐，切到后来分出的分支再切回来：被拒的值一起退掉', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.fork('work');
    device.update('a', { note: '子注' });
    await device.switchTo('main');
    device.push(remoteOf(), () => true);
    await expectWhenSwitching(device, 'a', [
      ['work', { title: '我', note: '子注' }],
      ['main', { title: '旧', note: '旧注' }]
    ]);
  });

  it.each(['后来又改了别的记录', '后来新建又删掉一条'])(
    '写在这次推送的最后一条之前（%s）：对齐过，来回切换都不变',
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

  it('没有对齐，改了再推又被拒：那次整行对齐过，早先被拒的不再写回旧值', async () => {
    const device = pushed();
    device.update('a', { title: '我' });
    await device.switchTo('before');
    device.update('a', { note: '别注' });
    await device.switchTo('main');
    device.push(remoteOf(), () => true);
    expect(device.rows.get('a')).toMatchObject({ title: '我' });
    // 这条被接受，它记下的旧值是当时还留着的「我」
    device.update('a', { title: '我2' });
    device.push(remoteOf(), () => false);
    device.update('a', { note: '我注' });
    device.push(remoteOf(), () => true);
    expect(device.rows.get('a')).toEqual(REMOTE_ROW);
    await device.switchTo('before');
    expect(device.rows.get('a')).toEqual({ title: '旧', note: '别注' });
  });

  it('没有对齐，再推时那一行整行对齐过：来回切换都是远端的值', async () => {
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
      ['left', undefined],
      ['before', { title: '新', note: '新注' }]
    ]);
  });
});

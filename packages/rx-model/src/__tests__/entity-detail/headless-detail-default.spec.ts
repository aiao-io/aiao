/**
 * 详情控制器供默认详情组件使用的部分（US-403 AC#14）：页签随宿主更新、写入被拒但不算失败、按结局收尾。
 *
 * 默认 `EntityDetail` 的页签随元数据、创建链路与语言重算，保存经写入守卫可能落到「有冲突待用户选择」：
 * 这两种情形原先由默认组件自己记着，改用控制器后由这里的契约承担。
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createEntityDetailController,
  saveEntityDetail,
  type DetailTab,
  type FormFieldConfig
} from '../../headless.js';

const fields: FormFieldConfig[] = [{ field: 'title', displayName: '标题', type: 'string', required: true }];
const basic: DetailTab = { key: 'basic', label: '基本信息', type: 'form' };
const system: DetailTab = { key: 'system', label: '系统字段', type: 'form' };

describe('详情控制器的页签更新', () => {
  it('结构相同的页签不发事件、不动当前页签；变了就替换并回到第一个页签', () => {
    const detail = createEntityDetailController({ fields, data: { title: 'A' }, tabs: [basic, system] });
    detail.selectTab('system');
    const events: string[] = [];
    detail.subscribe((_snapshot, event) => events.push(event.type));

    detail.setTabs([{ ...basic }, { ...system }]);
    expect(events).toEqual([]);
    expect(detail.snapshot.activeTab).toBe('system');

    const english = [
      { ...basic, label: 'Basic' },
      { ...system, label: 'System' }
    ];
    detail.setTabs(english);
    expect(events).toEqual(['tabsChanged']);
    expect(detail.snapshot.tabs).toEqual(english);
    expect(detail.snapshot.activeTab).toBe('basic');

    detail.setTabs([]);
    expect(detail.snapshot.activeTab).toBe('basic');
    expect(() => detail.selectTab('system')).toThrow(/Unknown detail tab/);
    detail.dispose();
  });
});

describe('详情控制器的保存结局', () => {
  it('onSave 返回 false 表示没有写入：保存结束、详情保持打开、不记错误，草稿保留', async () => {
    const detail = createEntityDetailController({ fields, data: { title: 'A' } });
    detail.setField('title', 'B');
    const events: string[] = [];
    detail.subscribe((_snapshot, event) => events.push(event.type));

    await expect(saveEntityDetail(detail, async () => false)).resolves.toBe('declined');
    expect(events.slice(-2)).toEqual(['saving', 'saveDeclined']);
    expect(detail.snapshot).toMatchObject({ saving: false, open: true, error: null });
    expect(detail.snapshot.form.data).toEqual({ title: 'B' });
    detail.dispose();
  });

  it('按结局给出 saved / invalid / superseded，失败照旧抛出', async () => {
    const detail = createEntityDetailController({ fields, data: { title: 'A' } });
    await expect(saveEntityDetail(detail, vi.fn())).resolves.toBe('saved');
    expect(detail.snapshot.open).toBe(false);

    detail.open();
    detail.setField('title', '');
    await expect(saveEntityDetail(detail, vi.fn())).resolves.toBe('invalid');

    detail.setField('title', 'C');
    const gate = Promise.withResolvers<void>();
    const pending = saveEntityDetail(detail, () => gate.promise);
    detail.cancel();
    gate.resolve();
    await expect(pending).resolves.toBe('superseded');

    const failure = new Error('denied');
    await expect(saveEntityDetail(detail, () => Promise.reject(failure))).rejects.toBe(failure);
    expect(detail.snapshot.error).toBe(failure);
    detail.dispose();
  });

  it('上一次保存的失败原因在草稿变化（输入、宿主重置、取消）或开新会话时作废', async () => {
    const detail = createEntityDetailController({ fields, data: { title: 'A' } });
    const failure = new Error('denied');
    const fail = async (): Promise<void> => {
      await saveEntityDetail(detail, () => Promise.reject(failure)).catch(() => undefined);
      expect(detail.snapshot.error).toBe(failure);
    };

    await fail();
    detail.setField('title', 'B');
    expect(detail.snapshot.error).toBeNull();

    await fail();
    detail.form.setData({ title: 'C' });
    expect(detail.snapshot.error).toBeNull();

    await fail();
    detail.cancel();
    expect(detail.snapshot.error).toBeNull();

    await fail();
    detail.open();
    expect(detail.snapshot.error).toBeNull();
    detail.dispose();
  });
});

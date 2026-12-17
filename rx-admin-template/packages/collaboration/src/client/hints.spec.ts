import { Window } from 'happy-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dismissHint,
  dismissedHints,
  firstPullHint,
  firstPushHint,
  firstSaveHint,
  hintNode,
  hintSlot
} from './hints.js';

beforeEach(() => {
  const window = new Window();
  for (const name of ['document', 'HTMLElement', 'Node'] as const) vi.stubGlobal(name, window[name]);
});
afterEach(() => vi.unstubAllGlobals());

/** 内存里的 `localStorage` 替身。 */
function memory(): Pick<Storage, 'getItem' | 'setItem'> & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value)
  };
}

describe('首次使用的说明（ADMIN-US-240）', () => {
  it('关闭过的说明按账号记在本机存储里，换账号各自独立；读不懂的值当作没有关闭过', () => {
    const storage = memory();
    expect(dismissedHints(storage, 'alice').size).toBe(0);
    dismissHint(storage, 'alice', 'first-save');
    dismissHint(storage, 'alice', 'first-push');
    dismissHint(storage, 'alice', 'first-save');
    expect([...dismissedHints(storage, 'alice')].sort()).toEqual(['first-push', 'first-save']);
    expect(dismissedHints(storage, 'bob').size).toBe(0);
    // 不进外壳偏好的设备共用前缀
    expect([...storage.values.keys()].every(key => !key.startsWith('aiao.workbench'))).toBe(true);
    storage.setItem([...storage.values.keys()][0]!, '{坏了');
    expect(dismissedHints(storage, 'alice').size).toBe(0);
  });

  it('三条说明各一句话、不超过 60 个字；首次推送的后半句按下一步写', () => {
    expect(firstSaveHint()).toEqual({
      id: 'first-save',
      message: '修改已保存在此设备的一条分支上（分支芯片显示它的名字），推送之前只有你能看到'
    });
    expect(firstPushHint('submit').message).toBe(
      '已推送到云端的同一条分支，工作台的成员现在可以看到；送审并合并进主干后才成为正式数据'
    );
    expect(firstPushHint('request-merge').message).toBe(
      '已推送到云端的同一条分支，工作台的成员现在可以看到；请求合并、由有合并权的成员合并进主干后才成为正式数据'
    );
    expect(firstPushHint('merge-to-main').message).toBe(
      '已推送到云端的同一条分支，工作台的成员现在可以看到；合并到主干后才成为正式数据'
    );
    expect(firstPullHint()).toEqual({
      id: 'first-pull',
      message: '这些是已进入主干的修改，拉取不会覆盖你未推送的修改'
    });
    for (const hint of [
      firstSaveHint(),
      firstPushHint('submit'),
      firstPushHint('request-merge'),
      firstPushHint('merge-to-main'),
      firstPullHint()
    ])
      expect(hint.message.length).toBeLessThanOrEqual(60);
  });

  it('说明的元素带标识，「知道了」可以用 Tab 到达，点它关闭；不抢焦点', () => {
    let closed = 0;
    const node = hintNode(firstSaveHint(), () => closed++);
    document.body.append(node);
    expect(node.dataset['testid']).toBe('hint-first-save');
    expect(node.textContent).toContain('推送之前只有你能看到');
    const dismiss = node.querySelector<HTMLButtonElement>('[data-testid="hint-dismiss"]')!;
    expect(dismiss.tagName).toBe('BUTTON');
    expect(dismiss.textContent).toContain('知道了');
    expect(document.activeElement).not.toBe(dismiss);
    dismiss.click();
    expect(closed).toBe(1);
    node.remove();
  });

  it('首次保存的说明所在的区域常驻、带 role="status"：说明不变时元素不变（读屏只读一次、焦点不丢），关闭后清空', () => {
    const slot = hintSlot();
    expect(slot.node.getAttribute('role')).toBe('status');
    expect(slot.node.children.length).toBe(0);
    const hint = firstSaveHint();
    const dismissed: string[] = [];
    slot.show(hint, id => dismissed.push(id));
    const shown = slot.node.querySelector('[data-testid="hint-first-save"]');
    expect(shown).not.toBeNull();
    slot.show(hint, id => dismissed.push(id));
    expect(slot.node.querySelector('[data-testid="hint-first-save"]')).toBe(shown);
    slot.node.querySelector<HTMLButtonElement>('[data-testid="hint-dismiss"]')!.click();
    expect(dismissed).toEqual(['first-save']);
    slot.show(null, () => undefined);
    expect(slot.node.children.length).toBe(0);
  });
});

import { Window } from 'happy-dom';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { disposeUiSdkDom, installUiSdkDom, queryRequired } from './ui-sdk-dom.testing.js';

// 先收拾窗口再撤全局：留在文档里的下拉 300 毫秒后还会查自己有没有名称，那时要用的全局（`CSS`）已经撤掉了
afterEach(async () => {
  await disposeUiSdkDom();
  vi.unstubAllGlobals();
});
// 等过下拉那 300 毫秒的检查再结束本文件：收拾的顺序一旦错了，每次都在这里报出未处理的错误，而不是看机器忙不忙
afterAll(() => new Promise(resolve => setTimeout(resolve, 350)));

describe('installUiSdkDom', () => {
  for (const round of [1, 2, 3]) {
    it(`第 ${round} 个窗口都能登记并升级 ui-sdk 元素`, async () => {
      const window = new Window();
      await installUiSdkDom(window);
      expect(window.customElements.get('ui-select')).toBeDefined();
      const host = window.document.createElement('div');
      window.document.body.append(host);
      host.innerHTML = `<ui-select><ui-select-trigger><button><ui-select-value></ui-select-value></button></ui-select-trigger>
        <ui-select-content><ui-select-item value="a">甲</ui-select-item></ui-select-content></ui-select>`;
      const trigger = host.querySelector('button')!;
      await vi.waitFor(() => expect(trigger.getAttribute('aria-haspopup')).toBe('listbox'));
    });
  }
});

describe('queryRequired', () => {
  it('返回范围里第一个匹配的元素；找不到时抛错并写明选择器', () => {
    vi.stubGlobal('document', new Window().document);
    const host = document.createElement('div');
    host.innerHTML = '<button data-key="a"></button><button data-key="b"></button>';
    expect(queryRequired(host, 'button').getAttribute('data-key')).toBe('a');
    expect(() => queryRequired(host, 'input')).toThrow('找不到元素：input');
  });
});

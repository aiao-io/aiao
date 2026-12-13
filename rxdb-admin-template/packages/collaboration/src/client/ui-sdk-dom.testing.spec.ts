import { Window } from 'happy-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installUiSdkDom } from './ui-sdk-dom.testing.js';

afterEach(() => vi.unstubAllGlobals());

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

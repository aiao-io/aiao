import { mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, provide, type PropType } from 'vue';
import EntityDialog from '../../entity-dialog/EntityDialog.vue';
import { ENTITY_DIALOG_CONTEXT } from '../../entity-dialog/dialog-context';

/**
 * EntityDialog —— **真实组件源码**（对齐 Angular 侧，覆盖率补充）。
 *
 * EntityDetail 的模板宿主组件：覆盖对话框模式（注入对话框上下文）下的
 * 标题栏渲染、全屏切换（真实 `.rx-dialog-pane` 样式写入）、边缘拖拽缩放、
 * 关闭（closeRequested + 上下文 close）与非对话框模式的裸投影渲染。
 * 拖拽/缩放走真实 mousedown/mousemove/mouseup 事件链。
 */

const FLUSH = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

/** 对话框上下文宿主：provide 上下文 + 渲染在 .rx-dialog-pane 里（等价 CDK overlay pane）。 */
const DialogContextHost = defineComponent({
  props: {
    close: { type: Function as PropType<(result?: unknown) => unknown>, required: false, default: undefined }
  },
  setup(props, { slots }) {
    provide(ENTITY_DIALOG_CONTEXT, { close: props.close ?? (() => undefined) });
    return () => h('div', { class: 'rx-dialog-pane' }, slots.default?.());
  }
});

describe('EntityDialog（真实组件）', () => {
  let closeSpy: ReturnType<typeof vi.fn<(result?: unknown) => unknown>>;

  beforeEach(() => {
    closeSpy = vi.fn<(result?: unknown) => unknown>();
    // happy-dom 的 rAF 可能带真实延时；用零延时代替，保证测试确定性
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0) as unknown as number
    );
  });

  /** 挂载对话框组件（对话框语境），宿主挂进 document.body 并等待 rAF 初始化 pane。 */
  async function renderDialog() {
    const wrapper = mount(DialogContextHost, {
      props: { close: closeSpy },
      slots: { default: () => h(EntityDialog, { title: '标题' }) },
      attachTo: document.body
    });
    await FLUSH();
    const dialog = wrapper.findComponent(EntityDialog);
    const pane = wrapper.find('.rx-dialog-pane').element as HTMLElement;
    return { wrapper, dialog, pane };
  }

  it('DIALOG 语境渲染标题栏、全屏/关闭按钮与八个缩放手柄', async () => {
    const { dialog } = await renderDialog();

    expect((dialog.vm as unknown as { isInDialog: boolean }).isInDialog).toBe(true);
    expect(dialog.element.textContent).toContain('标题');
    expect(dialog.element.querySelector('[aria-label="关闭"]')).toBeTruthy();
    expect(dialog.element.querySelector('[aria-label="全屏"]')).toBeTruthy();
    expect(dialog.element.querySelectorAll('.resize-handle').length).toBe(8);
  });

  it('toggleFullscreen 写入 pane 全屏样式并可还原', async () => {
    const { dialog, pane } = await renderDialog();
    const vm = dialog.vm as unknown as { isFullscreen: boolean; toggleFullscreen(): void };

    pane.style.maxHeight = 'calc(100dvh - 1rem)';

    vm.toggleFullscreen();
    expect(vm.isFullscreen).toBe(true);
    expect(pane.style.width).toBe('100vw');
    expect(pane.style.height).toBe('100vh');
    expect(pane.style.maxHeight).toBe('none');
    expect(pane.style.translate).toBe('none');

    vm.toggleFullscreen();
    expect(vm.isFullscreen).toBe(false);
    expect(pane.style.width).toBe('');
    expect(pane.style.maxHeight).toBe('calc(100dvh - 1rem)');
    expect(pane.style.translate).toBe('');
  });

  it('边缘拖拽缩放：mousedown → mousemove 改宽度 → mouseup 收尾', async () => {
    const { dialog, pane } = await renderDialog();
    const handle = dialog.element.querySelector('.resize-e') as HTMLElement;

    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, clientY: 50 }));

    // happy-dom offsetWidth 为 0，最小宽度下限 400
    expect(pane.style.width).toBe('400px');

    document.dispatchEvent(new MouseEvent('mouseup', {}));
    // 收尾后不再响应移动
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 260, clientY: 50 }));
    expect(pane.style.width).toBe('400px');
  });

  it('标题拖到视口边缘时保持整个对话框可见，松开后停止移动', async () => {
    const { wrapper, dialog, pane } = await renderDialog();
    vi.spyOn(pane, 'offsetWidth', 'get').mockReturnValue(600);
    vi.spyOn(pane, 'offsetHeight', 'get').mockReturnValue(400);
    pane.style.left = '100px';
    pane.style.top = '50px';
    const vm = dialog.vm as unknown as { startDrag(event: MouseEvent): void };

    vm.startDrag(new MouseEvent('mousedown', { clientX: 200, clientY: 80 }));
    document.dispatchEvent(
      new MouseEvent('mousemove', { clientX: window.innerWidth + 500, clientY: window.innerHeight + 500 })
    );
    expect(pane.style.left).toBe(`${window.innerWidth - 600}px`);
    expect(pane.style.top).toBe(`${window.innerHeight - 400}px`);

    document.dispatchEvent(new MouseEvent('mousemove', { clientX: -500, clientY: -500 }));
    expect(pane.style.left).toBe('0px');
    expect(pane.style.top).toBe('0px');

    document.dispatchEvent(new MouseEvent('mouseup'));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 300, clientY: 300 }));
    expect(pane.style.left).toBe('0px');
    expect(pane.style.top).toBe('0px');
    wrapper.unmount();
  });

  it('close 输出 closeRequested 并关闭对话框上下文', async () => {
    const { dialog } = await renderDialog();
    const vm = dialog.vm as unknown as { close(): void };

    vm.close();

    expect(dialog.emitted('closeRequested')).toHaveLength(1);
    expect(closeSpy).toHaveBeenCalled();
  });

  it('非 DIAGLOG 语境只渲染投影内容，不渲染标题栏', () => {
    const wrapper = mount(EntityDialog, {
      props: { title: '无对话框' },
      slots: { default: () => h('div', { class: 'content' }, '投影内容') }
    });

    expect((wrapper.vm as unknown as { isInDialog: boolean }).isInDialog).toBe(false);
    expect(wrapper.element.textContent).not.toContain('无对话框');
    expect(wrapper.element.textContent).toContain('投影内容');
    expect(wrapper.element.querySelector('.resize-handle')).toBeNull();
  });
});

/** 只提供上下文、不渲染 pane 包裹的宿主（模拟 pane 未初始化的场景）。 */
const BareContextHost = defineComponent({
  setup(_props, { slots }) {
    provide(ENTITY_DIALOG_CONTEXT, { close: () => undefined });
    return () => slots.default?.();
  }
});

/**
 * 补充分支：西/南/北边缘缩放、从居中位置缩放、
 * pane 未初始化时 startResize / toggleFullscreen 安全返回、
 * 无存档状态时收起全屏。
 */
describe('EntityDialog（分支收尾）', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0) as unknown as number
    );
  });

  async function renderDialog() {
    const wrapper = mount(DialogContextHost, {
      props: { close: vi.fn() },
      slots: { default: () => h(EntityDialog, { title: '标题' }) },
      attachTo: document.body
    });
    await FLUSH();
    const dialog = wrapper.findComponent(EntityDialog);
    const pane = wrapper.find('.rx-dialog-pane').element as HTMLElement;
    return { wrapper, dialog, pane };
  }

  it('西 / 南 / 北边缘缩放走真实 mousedown → mousemove → mouseup 链', async () => {
    const { dialog, pane } = await renderDialog();

    const w = dialog.element.querySelector('.resize-w') as HTMLElement;
    w.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 140, clientY: 50 }));
    // happy-dom offsetWidth 为 0，宽度受最小下限约束
    expect(pane.style.width).toBe('400px');
    document.dispatchEvent(new MouseEvent('mouseup', {}));

    const s = dialog.element.querySelector('.resize-s') as HTMLElement;
    s.dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 90 }));
    expect(pane.style.height).toBe('300px');
    document.dispatchEvent(new MouseEvent('mouseup', {}));

    const n = dialog.element.querySelector('.resize-n') as HTMLElement;
    n.dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
    expect(pane.style.height).toBe('300px');
    document.dispatchEvent(new MouseEvent('mouseup', {}));
  });

  it('从居中位置缩放时保持面板起点', async () => {
    const { dialog, pane } = await renderDialog();
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 0, 0));

    const e = dialog.element.querySelector('.resize-e') as HTMLElement;
    e.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, clientY: 50 }));

    expect(pane.style.width).toBe('400px');
    expect(pane.style.left).toBe('100px');
    expect(pane.style.top).toBe('50px');
    document.dispatchEvent(new MouseEvent('mouseup', {}));
  });

  it('pane 未初始化时 startResize 不拦截、toggleFullscreen 只切换状态', async () => {
    // 不挂 pane（BareContextHost 无 pane 包裹）、不 FLUSH → pane 未初始化
    const wrapper = mount(BareContextHost, {
      slots: { default: () => h(EntityDialog, { title: '标题' }) }
    });
    const dialog = wrapper.findComponent(EntityDialog);
    const vm = dialog.vm as unknown as {
      startResize(e: MouseEvent, dir: string): void;
      toggleFullscreen(): void;
      isFullscreen: boolean;
    };

    const evt = new MouseEvent('mousedown', { clientX: 10, clientY: 10, cancelable: true });
    vm.startResize(evt, 'e');
    expect(evt.defaultPrevented).toBe(false);

    vm.toggleFullscreen();
    expect(vm.isFullscreen).toBe(true);
  });

  it('无存档状态时收起全屏不报错、不写样式', async () => {
    const wrapper = mount(DialogContextHost, {
      props: { close: vi.fn() },
      slots: { default: () => h(EntityDialog, { title: '标题' }) },
      attachTo: document.body
    });
    const dialog = wrapper.findComponent(EntityDialog);
    const pane = wrapper.find('.rx-dialog-pane').element as HTMLElement;
    const vm = dialog.vm as unknown as { toggleFullscreen(): void; isFullscreen: boolean };

    // pane 初始化前切全屏：#savedPaneState 不会被写入
    vm.toggleFullscreen();
    expect(vm.isFullscreen).toBe(true);

    // rAF 之后 #pane 就绪；再切一次收起：无存档状态走空分支
    await FLUSH();
    expect(pane.style.width).not.toBe('100vw');

    vm.toggleFullscreen();
    expect(vm.isFullscreen).toBe(false);
    wrapper.unmount();
  });
});

/** 缩放方向 → 把面板往外拉的指针位移，与按起点 (100, 50)、尺寸 720 × 600 算出的期望内联样式。 */
const RESIZE_CASES = [
  { dir: 'n', dx: 0, dy: -30, style: { left: '100px', top: '20px', height: '630px' } },
  { dir: 's', dx: 0, dy: 30, style: { left: '100px', top: '50px', height: '630px' } },
  { dir: 'e', dx: 40, dy: 0, style: { left: '100px', top: '50px', width: '760px' } },
  { dir: 'w', dx: -40, dy: 0, style: { left: '60px', top: '50px', width: '760px' } },
  { dir: 'ne', dx: 40, dy: -30, style: { left: '100px', top: '20px', width: '760px', height: '630px' } },
  { dir: 'nw', dx: -40, dy: -30, style: { left: '60px', top: '20px', width: '760px', height: '630px' } },
  { dir: 'se', dx: 40, dy: 30, style: { left: '100px', top: '50px', width: '760px', height: '630px' } },
  { dir: 'sw', dx: -40, dy: 30, style: { left: '60px', top: '50px', width: '760px', height: '630px' } }
] as const;

/**
 * 拖动、八向缩放与全屏还原：标题栏的真实 mousedown 移动面板，
 * 四边与四角按真实尺寸缩放（happy-dom 不排版，面板尺寸与起点用桩值），全屏还原回到全屏前的位置。
 */
describe('EntityDialog（拖动、八向缩放与全屏还原）', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0) as unknown as number
    );
  });

  async function renderDialog() {
    const wrapper = mount(DialogContextHost, {
      props: { close: vi.fn() },
      slots: { default: () => h(EntityDialog, { title: '标题' }) },
      attachTo: document.body
    });
    await FLUSH();
    const dialog = wrapper.findComponent(EntityDialog);
    const pane = wrapper.find('.rx-dialog-pane').element as HTMLElement;
    const title = [...pane.querySelectorAll('span')].find(s => s.textContent?.trim() === '标题') as HTMLElement;
    return { wrapper, dialog, pane, title };
  }

  /** 面板的布局桩：起点 (left, top)，尺寸 720 × 600。 */
  function stubPaneLayout(pane: HTMLElement, left = 100, top = 50): void {
    vi.spyOn(pane, 'offsetWidth', 'get').mockReturnValue(720);
    vi.spyOn(pane, 'offsetHeight', 'get').mockReturnValue(600);
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, top, 720, 600));
  }

  /** 按住标题栏从 (100, 100) 拖到 (100 + dx, 100 + dy) 后松开。 */
  function dragTitle(title: HTMLElement, dx: number, dy: number): void {
    title.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true, cancelable: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 100 + dx, clientY: 100 + dy }));
    document.dispatchEvent(new MouseEvent('mouseup', {}));
  }

  it('标题栏按下拖动整个面板，松开后不再跟随指针', async () => {
    const { wrapper, pane, title } = await renderDialog();
    stubPaneLayout(pane);

    title.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 100, bubbles: true, cancelable: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 140, clientY: 120 }));
    expect(pane.style.left).toBe('140px');
    expect(pane.style.top).toBe('70px');

    document.dispatchEvent(new MouseEvent('mouseup', {}));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 500, clientY: 500 }));
    expect(pane.style.left).toBe('140px');
    expect(pane.style.top).toBe('70px');
    wrapper.unmount();
  });

  it.each(RESIZE_CASES)('$dir 手柄按指针位移改变面板尺寸与起点', async ({ dir, dx, dy, style }) => {
    const { wrapper, dialog, pane } = await renderDialog();
    stubPaneLayout(pane);
    const initial = { width: pane.style.width, height: pane.style.height };

    const handle = dialog.element.querySelector(`.resize-${dir}`) as HTMLElement;
    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, clientY: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 500 + dx, clientY: 300 + dy }));
    document.dispatchEvent(new MouseEvent('mouseup', {}));

    // 纯纵向手柄不动宽度，纯横向手柄不动高度
    const expected = { ...initial, ...style };
    expect({
      left: pane.style.left,
      top: pane.style.top,
      width: pane.style.width,
      height: pane.style.height
    }).toEqual(expected);
    wrapper.unmount();
  });

  it('拖动、缩放后全屏再还原：面板回到全屏前的位置与尺寸', async () => {
    const { wrapper, dialog, pane, title } = await renderDialog();
    stubPaneLayout(pane);
    dragTitle(title, 40, 30);
    // 拖动本身写下起点：(100, 50) + (40, 30)；之后按新起点重设布局桩，再从 se 角缩放
    expect({ left: pane.style.left, top: pane.style.top }).toEqual({ left: '140px', top: '80px' });
    stubPaneLayout(pane, 140, 80);
    const se = dialog.element.querySelector('.resize-se') as HTMLElement;
    se.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, clientY: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 540, clientY: 330 }));
    document.dispatchEvent(new MouseEvent('mouseup', {}));
    const rect = () => ({
      left: pane.style.left,
      top: pane.style.top,
      width: pane.style.width,
      height: pane.style.height,
      translate: pane.style.translate
    });
    const before = rect();
    expect(before).toEqual({ left: '140px', top: '80px', width: '760px', height: '630px', translate: 'none' });

    const vm = dialog.vm as unknown as { toggleFullscreen(): void };
    vm.toggleFullscreen();
    expect(rect()).toEqual({ left: '0px', top: '0px', width: '100vw', height: '100vh', translate: 'none' });

    vm.toggleFullscreen();
    expect(rect()).toEqual(before);
    wrapper.unmount();
  });

  it('全屏时拖动与缩放不生效', async () => {
    const { wrapper, dialog, pane, title } = await renderDialog();
    stubPaneLayout(pane);
    (dialog.vm as unknown as { toggleFullscreen(): void }).toggleFullscreen();

    dragTitle(title, 40, 30);
    expect(pane.style.left).toBe('0px');
    expect(pane.style.top).toBe('0px');

    const e = dialog.element.querySelector('.resize-e') as HTMLElement;
    e.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, clientY: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 560, clientY: 300 }));
    document.dispatchEvent(new MouseEvent('mouseup', {}));
    expect(pane.style.width).toBe('100vw');
    wrapper.unmount();
  });
});

import { DialogRef } from '@angular/cdk/dialog';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EntityDialogComponent } from '../../entity-dialog/entity-dialog.component';

/**
 * EntityDialogComponent —— **真实组件源码**（覆盖率补充）。
 *
 * EntityDetailComponent 的模板宿主组件：覆盖对话框模式（DIALOG 语境）下的
 * 标题栏渲染、全屏切换（真实 .cdk-overlay-pane 样式写入）、边缘拖拽缩放、
 * 关闭（closeRequested + DialogRef.close）与非对话框模式的裸投影渲染。
 * 拖拽/缩放走真实 mousedown/mousemove/mouseup 事件链。
 */

const FLUSH = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

describe('EntityDialogComponent（真实组件）', () => {
  let closeSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    closeSpy = vi.fn();
    // happy-dom 的 rAF 可能带真实延时；用零延时代替，保证测试确定性
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0) as unknown as number
    );
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: DialogRef, useValue: { close: closeSpy } }]
    });
  });

  /** 挂载对话框组件（DIALOG 语境），并把宿主挂进模拟的 .cdk-overlay-pane。 */
  async function renderDialog() {
    const fixture = TestBed.createComponent(EntityDialogComponent);
    fixture.componentRef.setInput('title', '标题');
    const closed: unknown[] = [];
    fixture.componentInstance.closeRequested.subscribe(() => closed.push(null));
    fixture.detectChanges();

    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    pane.appendChild(fixture.nativeElement);
    document.body.appendChild(pane);
    await FLUSH();
    return { fixture, component: fixture.componentInstance, closed, pane };
  }

  it('DIALOG 语境渲染标题栏、全屏/关闭按钮与八个缩放手柄', async () => {
    const { fixture, component } = await renderDialog();

    expect(component.isInDialog).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('标题');
    expect(fixture.nativeElement.querySelector('[aria-label="关闭"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelector('[aria-label="全屏"]')).toBeTruthy();
    expect(fixture.nativeElement.querySelectorAll('.resize-handle').length).toBe(8);
  });

  it('toggleFullscreen 写入 pane 全屏样式并可还原', async () => {
    const { component, pane } = await renderDialog();

    pane.style.maxHeight = 'calc(100dvh - 1rem)';

    component.toggleFullscreen();
    expect(component.isFullscreen()).toBe(true);
    expect(pane.style.width).toBe('100vw');
    expect(pane.style.height).toBe('100vh');
    expect(pane.style.maxHeight).toBe('none');

    component.toggleFullscreen();
    expect(component.isFullscreen()).toBe(false);
    expect(pane.style.width).toBe('');
    expect(pane.style.maxHeight).toBe('calc(100dvh - 1rem)');
  });

  it('边缘拖拽缩放：mousedown → mousemove 改宽度 → mouseup 收尾', async () => {
    const { fixture, pane } = await renderDialog();
    const handle = fixture.nativeElement.querySelector('.resize-e') as HTMLElement;

    handle.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, clientY: 50 }));

    // happy-dom offsetWidth 为 0，最小宽度下限 400
    expect(pane.style.width).toBe('400px');

    document.dispatchEvent(new MouseEvent('mouseup', {}));
    // 收尾后不再响应移动
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 260, clientY: 50 }));
    expect(pane.style.width).toBe('400px');
  });

  it('close 输出 closeRequested 并关闭 DialogRef', async () => {
    const { component, closed } = await renderDialog();

    component.close();

    expect(closed).toHaveLength(1);
    expect(closeSpy).toHaveBeenCalled();
  });

  it('非 DIAGLOG 语境只渲染投影内容，不渲染标题栏', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const fixture = TestBed.createComponent(EntityDialogComponent);
    fixture.componentRef.setInput('title', '无对话框');
    fixture.detectChanges();

    expect(fixture.componentInstance.isInDialog).toBe(false);
    expect(fixture.nativeElement.textContent).not.toContain('无对话框');
    expect(fixture.nativeElement.querySelector('.resize-handle')).toBeNull();
  });
});

/**
 * 补充分支：西/南/北边缘缩放、从居中位置缩放、
 * pane 未初始化时 startResize / toggleFullscreen 安全返回、
 * 无存档状态时 close 收起全屏。
 */
describe('EntityDialogComponent（分支收尾）', () => {
  const FLUSH = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0));

  beforeEach(() => {
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0) as unknown as number
    );
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: DialogRef, useValue: { close: vi.fn() } }]
    });
  });

  /** 挂载对话框组件并把宿主挂进模拟的 .cdk-overlay-pane，等待 rAF 初始化 pane。 */
  async function renderDialog() {
    const fixture = TestBed.createComponent(EntityDialogComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('title', '标题');
    fixture.detectChanges();

    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    pane.appendChild(fixture.nativeElement);
    document.body.appendChild(pane);
    await FLUSH();
    return { fixture, component, pane };
  }

  it('西 / 南 / 北边缘缩放走真实 mousedown → mousemove → mouseup 链', async () => {
    const { fixture, pane } = await renderDialog();

    const w = fixture.nativeElement.querySelector('.resize-w') as HTMLElement;
    w.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 140, clientY: 50 }));
    // happy-dom offsetWidth 为 0，宽度受最小下限约束
    expect(pane.style.width).toBe('400px');
    document.dispatchEvent(new MouseEvent('mouseup', {}));

    const s = fixture.nativeElement.querySelector('.resize-s') as HTMLElement;
    s.dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 90 }));
    expect(pane.style.height).toBe('300px');
    document.dispatchEvent(new MouseEvent('mouseup', {}));

    const n = fixture.nativeElement.querySelector('.resize-n') as HTMLElement;
    n.dispatchEvent(new MouseEvent('mousedown', { clientX: 10, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 10, clientY: 10 }));
    expect(pane.style.height).toBe('300px');
    document.dispatchEvent(new MouseEvent('mouseup', {}));
  });

  it('从居中位置缩放时保持面板起点', async () => {
    const { fixture, pane } = await renderDialog();
    vi.spyOn(pane, 'offsetLeft', 'get').mockReturnValue(100);
    vi.spyOn(pane, 'offsetTop', 'get').mockReturnValue(50);

    const e = fixture.nativeElement.querySelector('.resize-e') as HTMLElement;
    e.dispatchEvent(new MouseEvent('mousedown', { clientX: 100, clientY: 50, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 160, clientY: 50 }));

    expect(pane.style.width).toBe('400px');
    expect(pane.style.left).toBe('100px');
    expect(pane.style.top).toBe('50px');
    document.dispatchEvent(new MouseEvent('mouseup', {}));
  });

  it('pane 未初始化时 startResize 不拦截、toggleFullscreen 只切换状态', async () => {
    const fixture = TestBed.createComponent(EntityDialogComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('title', '标题');
    fixture.detectChanges(); // 不挂 pane、不 FLUSH → #pane 未初始化

    const evt = new MouseEvent('mousedown', { clientX: 10, clientY: 10, cancelable: true });
    component.startResize(evt, 'e');
    expect(evt.defaultPrevented).toBe(false);

    component.toggleFullscreen();
    expect(component.isFullscreen()).toBe(true);
  });

  it('无存档状态时 close 收起全屏不报错、不写样式', async () => {
    const fixture = TestBed.createComponent(EntityDialogComponent);
    const component = fixture.componentInstance;
    fixture.componentRef.setInput('title', '标题');
    fixture.detectChanges();

    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    pane.appendChild(fixture.nativeElement);
    document.body.appendChild(pane);

    // pane 初始化前切全屏：#savedPaneState 不会被写入
    component.toggleFullscreen();
    expect(component.isFullscreen()).toBe(true);

    // rAF 之后 #pane 就绪；再切一次收起：无存档状态走空分支
    await FLUSH();
    expect(pane.style.position).toBe('fixed');
    expect(pane.style.width).not.toBe('100vw');

    component.toggleFullscreen();
    expect(component.isFullscreen()).toBe(false);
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
 * 拖动、八向缩放与全屏还原：标题栏经 CdkDrag（cdkDragHandle）移动面板，
 * 四边与四角按真实尺寸缩放（happy-dom 不排版，面板尺寸与起点用桩值），全屏还原回到全屏前的位置。
 */
describe('EntityDialogComponent（拖动、八向缩放与全屏还原）', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'requestAnimationFrame',
      (callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0) as unknown as number
    );
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), { provide: DialogRef, useValue: { close: vi.fn() } }]
    });
  });

  // 本组往 body 挂面板与视口容器，用完摘掉，免得后面的用例按 closest() 找到上一个用例的节点
  afterEach(() => {
    document.body.querySelectorAll('.cdk-overlay-pane, .cdk-overlay-container').forEach(node => node.remove());
  });

  /** 宿主先挂进 .cdk-overlay-pane 再首次渲染：CdkDrag 在首次渲染后按 rootElementSelector 找到面板。 */
  async function renderInPane() {
    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    document.body.appendChild(pane);
    const fixture = TestBed.createComponent(EntityDialogComponent);
    fixture.componentRef.setInput('title', '标题');
    pane.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    await FLUSH();
    const handle = fixture.nativeElement.querySelector('.cdk-drag-handle') as HTMLElement;
    return { fixture, component: fixture.componentInstance, pane, handle };
  }

  /** happy-dom 的 MouseEvent 不带 pageX / pageY，CDK 拖拽按页面坐标算位移；页面没有滚动，按 client 坐标补上。 */
  function pointer(type: string, x: number, y: number): MouseEvent {
    const event = new MouseEvent(type, {
      clientX: x,
      clientY: y,
      buttons: 1,
      detail: 1,
      bubbles: true,
      cancelable: true
    });
    Object.defineProperties(event, { pageX: { value: x }, pageY: { value: y } });
    return event;
  }

  /** 按住标题栏从 (100, 100) 拖到 (100 + dx, 100 + dy) 后松开。 */
  function dragTitle(handle: HTMLElement, dx: number, dy: number): void {
    handle.dispatchEvent(pointer('mousedown', 100, 100));
    document.dispatchEvent(pointer('mousemove', 110, 100));
    document.dispatchEvent(pointer('mousemove', 100 + dx, 100 + dy));
    document.dispatchEvent(pointer('mouseup', 100 + dx, 100 + dy));
  }

  /** 面板的布局桩：起点 (100, 50)，尺寸 720 × 600。 */
  function stubPaneLayout(pane: HTMLElement): void {
    vi.spyOn(pane, 'offsetLeft', 'get').mockReturnValue(100);
    vi.spyOn(pane, 'offsetTop', 'get').mockReturnValue(50);
    vi.spyOn(pane, 'offsetWidth', 'get').mockReturnValue(720);
    vi.spyOn(pane, 'offsetHeight', 'get').mockReturnValue(600);
  }

  it('标题栏（cdkDragHandle）拖动整个面板，松开后不再跟随指针', async () => {
    const { handle, pane } = await renderInPane();
    expect(handle.textContent?.trim()).toBe('标题');

    handle.dispatchEvent(pointer('mousedown', 100, 100));
    document.dispatchEvent(pointer('mousemove', 110, 100));
    document.dispatchEvent(pointer('mousemove', 140, 130));
    expect(pane.style.transform).toMatch(/^translate3d\(40px, 30px, 0(px)?\)$/);

    document.dispatchEvent(pointer('mouseup', 140, 130));
    document.dispatchEvent(pointer('mousemove', 400, 400));
    expect(pane.style.transform).toMatch(/^translate3d\(40px, 30px, 0(px)?\)$/);
  });

  it('标题栏拖动限制在视口（.cdk-overlay-container）内，避免底部操作按钮移出屏幕', async () => {
    const container = document.createElement('div');
    container.className = 'cdk-overlay-container';
    document.body.appendChild(container);
    const { handle, pane } = await renderInPane();
    container.appendChild(pane);
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1024, 768));
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 720, 600));

    handle.dispatchEvent(pointer('mousedown', 150, 70));
    document.dispatchEvent(pointer('mousemove', 160, 70));
    document.dispatchEvent(pointer('mousemove', 10000, 10000));
    // 面板右下角贴住视口：起点 (100, 50) + 位移 = (1024 - 720, 768 - 600)
    expect(pane.style.transform).toMatch(/^translate3d\(204px, 118px, 0(px)?\)$/);
    document.dispatchEvent(pointer('mousemove', -10000, -10000));
    expect(pane.style.transform).toMatch(/^translate3d\(-100px, -50px, 0(px)?\)$/);
    document.dispatchEvent(pointer('mouseup', -10000, -10000));
  });

  it.each(RESIZE_CASES)('$dir 手柄按指针位移改变面板尺寸与起点', async ({ dir, dx, dy, style }) => {
    const { fixture, pane } = await renderInPane();
    stubPaneLayout(pane);

    const initial = { width: pane.style.width, height: pane.style.height };

    const handle = fixture.nativeElement.querySelector(`.resize-${dir}`) as HTMLElement;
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
  });

  it('拖动、缩放后全屏再还原：面板回到全屏前的位置与尺寸', async () => {
    const { fixture, component, handle, pane } = await renderInPane();
    stubPaneLayout(pane);
    dragTitle(handle, 40, 30);
    const se = fixture.nativeElement.querySelector('.resize-se') as HTMLElement;
    se.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, clientY: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 540, clientY: 330 }));
    document.dispatchEvent(new MouseEvent('mouseup', {}));
    const snapshot = () => ({
      transform: pane.style.transform,
      left: pane.style.left,
      top: pane.style.top,
      width: pane.style.width,
      height: pane.style.height
    });
    const before = snapshot();
    expect(before.transform).toMatch(/^translate3d\(40px, 30px, 0(px)?\)$/);

    component.toggleFullscreen();
    expect(pane.style.transform).toMatch(/^translate3d\(0px, 0px, 0(px)?\)$/);
    expect(pane.style.width).toBe('100vw');

    // 还原要同时回到拖动位移与缩放写下的起点与尺寸
    component.toggleFullscreen();
    expect(snapshot()).toEqual(before);
  });

  it('全屏时拖动与缩放不生效', async () => {
    const { fixture, component, handle, pane } = await renderInPane();
    component.toggleFullscreen();

    dragTitle(handle, 40, 30);
    expect(pane.style.transform).toMatch(/^translate3d\(0px, 0px, 0(px)?\)$/);

    const e = fixture.nativeElement.querySelector('.resize-e') as HTMLElement;
    e.dispatchEvent(new MouseEvent('mousedown', { clientX: 500, clientY: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 560, clientY: 300 }));
    document.dispatchEvent(new MouseEvent('mouseup', {}));
    expect(pane.style.width).toBe('100vw');
  });
});

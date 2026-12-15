// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HEADER_COMPACT_BELOW_REM,
  HEADER_MINIMAL_BELOW_REM,
  headerDensityOf,
  observeHeaderDensity,
  type HeaderDensity
} from '../../layout/header-density.js';

describe('headerDensityOf', () => {
  it('按顶栏宽度与根字号（rem）分三档，边界落在较宽的一档', () => {
    const compact = HEADER_COMPACT_BELOW_REM * 16;
    const minimal = HEADER_MINIMAL_BELOW_REM * 16;
    expect(headerDensityOf(compact, 16)).toBe('full');
    expect(headerDensityOf(compact - 1, 16)).toBe('compact');
    expect(headerDensityOf(minimal, 16)).toBe('compact');
    expect(headerDensityOf(minimal - 1, 16)).toBe('minimal');
    expect(headerDensityOf(0, 16)).toBe('minimal');
  });

  it('阈值随根字号缩放：字号调大后同样的像素宽度落在更紧的档', () => {
    expect(headerDensityOf(1100, 16)).toBe('full');
    expect(headerDensityOf(1100, 18)).toBe('compact');
    expect(headerDensityOf(700, 16)).toBe('compact');
    expect(headerDensityOf(700, 18)).toBe('minimal');
  });
});

type ObserverCallback = () => void;

/** 可编程的 ResizeObserver：测试里手动触发回调，并记录观察 / 断开。 */
class FakeResizeObserver {
  static readonly instances: FakeResizeObserver[] = [];
  readonly observed: Element[] = [];
  disconnected = false;

  constructor(readonly callback: ObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.push(target);
  }

  unobserve(): void {
    // 不使用
  }

  disconnect(): void {
    this.disconnected = true;
  }

  fire(): void {
    this.callback();
  }
}

function setup(width: number, fontSize = '16px') {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  window.ResizeObserver = FakeResizeObserver as unknown as typeof ResizeObserver;
  document.documentElement.style.fontSize = fontSize;
  const header = document.createElement('header');
  document.body.append(header);
  const rect = vi.spyOn(header, 'getBoundingClientRect');
  const resize = (next: number): void => {
    rect.mockReturnValue(new DOMRect(0, 0, next, 56));
  };
  resize(width);
  const seen: HeaderDensity[] = [];
  const dispose = observeHeaderDensity(header, density => seen.push(density));
  const [observer] = FakeResizeObserver.instances.slice(-1);
  return { header, seen, dispose, observer, resize };
}

afterEach(() => {
  FakeResizeObserver.instances.length = 0;
  document.documentElement.style.fontSize = '';
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

describe('observeHeaderDensity', () => {
  it('观察顶栏本身；ResizeObserver 通知时按此刻的宽度回报疏密档', () => {
    const { header, seen, observer, resize } = setup(1200);
    expect(observer.observed).toEqual([header]);
    observer.fire();
    resize(900);
    observer.fire();
    resize(500);
    observer.fire();
    expect(seen).toEqual(['full', 'compact', 'minimal']);
  });

  it('按根字号换算阈值', () => {
    const { seen, observer } = setup(1100, '18px');
    observer.fire();
    expect(seen).toEqual(['compact']);
  });

  it('返回的函数断开观察', () => {
    const { dispose, observer } = setup(1200);
    expect(observer.disconnected).toBe(false);
    dispose();
    expect(observer.disconnected).toBe(true);
  });
});

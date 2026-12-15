import { describe, expect, it } from 'vitest';
import { DEFAULT_WIDGET_ORDER, PINNED_WIDGETS } from '../../preferences/defaults.js';
import { createWidgetCatalog, isBuiltinWidget } from '../../widgets/widget-catalog.js';

describe('顶栏部件目录', () => {
  it('没有自定义部件时就是内置部件', () => {
    const catalog = createWidgetCatalog();
    expect(catalog.order).toEqual(DEFAULT_WIDGET_ORDER);
    expect(catalog.pinned).toEqual(PINNED_WIDGETS);
    expect(catalog.custom.size).toBe(0);
  });

  it('自定义部件按登记顺序排在内置部件之后，设置入口排最后；标记不可隐藏的并入不可隐藏集合', () => {
    const catalog = createWidgetCatalog([
      { key: 'sync', labelKey: 'x.sync', pinned: true },
      { key: 'presence', label: '在线成员' },
      { key: 'bell', pinned: true }
    ]);
    expect(catalog.order).toEqual([
      ...DEFAULT_WIDGET_ORDER.filter(key => key !== 'preferences'),
      'sync',
      'presence',
      'bell',
      'preferences'
    ]);
    expect(catalog.pinned).toEqual([...PINNED_WIDGETS, 'sync', 'bell']);
    expect(catalog.custom.get('presence')).toEqual({ key: 'presence', label: '在线成员' });
  });

  it('isBuiltinWidget 只认内置键', () => {
    expect(isBuiltinWidget('search')).toBe(true);
    expect(isBuiltinWidget('sync')).toBe(false);
  });

  it.each([
    ['空键', [{ key: '' }], /Invalid header widget key/],
    ['数字开头', [{ key: '1a' }], /Invalid header widget key/],
    ['含空格', [{ key: 'a b' }], /Invalid header widget key/],
    ['与内置重名', [{ key: 'search' }], /is built in/],
    ['重复登记', [{ key: 'sync' }, { key: 'sync' }], /Duplicate header widget/]
  ])('%s时抛错', (_label, definitions, message) => {
    expect(() => createWidgetCatalog(definitions)).toThrow(message);
  });
});

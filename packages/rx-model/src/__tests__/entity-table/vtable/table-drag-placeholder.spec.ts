import type { ListTable } from '@visactor/vtable';
import { describe, expect, it, vi } from 'vitest';
import { installTableDragPlaceholder } from '../../../entity-table/vtable/table-drag-placeholder.js';

function setup(width: number, height: number) {
  const line = { attribute: { stroke: '#135' }, setAttribute: vi.fn() };
  const label = { setAttribute: vi.fn() };
  const rect = { attribute: { width, height }, setAttributes: vi.fn() };
  const events = new Map<string, (event: object) => void>();
  const table = {
    tableNoFrameWidth: 500,
    tableNoFrameHeight: 300,
    scenegraph: { component: { cellMover: { columnMoverBack: rect, columnMoverLine: line, columnMoverLabel: label } } },
    on: (name: string, cb: (event: object) => void) => events.set(name, cb)
  } as unknown as ListTable;
  installTableDragPlaceholder(table);
  return { line, label, rect, fire: (name: string, event: object = {}) => events.get(name)!(event) };
}

describe('VTable 拖动占位', () => {
  it('向上和向下拖动时使用被拖行的高度，从落点的正确一侧占位', () => {
    const { line, label, rect, fire } = setup(500, 36);
    fire('change_header_position_start', { col: 0, row: 3, lineY: 144, movingColumnOrRow: 'row' });
    expect(line.setAttribute).toHaveBeenCalledWith('visible', false);
    expect(label.setAttribute).toHaveBeenCalledWith('visible', false);
    fire('changing_header_position', { col: 0, row: 1, lineY: 36 });
    expect(rect.setAttributes).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 0, y: 36, width: 500, height: 36 })
    );
    fire('changing_header_position', { col: 0, row: 5, lineY: 216 });
    expect(rect.setAttributes).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 0, y: 180, width: 500, height: 36 })
    );
    fire('change_header_position_fail');
    const calls = rect.setAttributes.mock.calls.length;
    fire('changing_header_position', { col: 0, row: 6, lineY: 252 });
    expect(rect.setAttributes).toHaveBeenCalledTimes(calls);
  });

  it('拖动列时用被拖列宽覆盖落点', () => {
    const { rect, fire } = setup(135, 300);
    fire('change_header_position_start', { col: 1, row: 0, lineX: 170, movingColumnOrRow: 'column' });
    fire('changing_header_position', { col: 3, row: 0, lineX: 380 });
    expect(rect.setAttributes).toHaveBeenLastCalledWith(
      expect.objectContaining({ x: 245, y: 0, width: 135, height: 300 })
    );
    fire('change_header_position');
    const calls = rect.setAttributes.mock.calls.length;
    fire('changing_header_position', { col: 2, row: 0, lineX: 270 });
    expect(rect.setAttributes).toHaveBeenCalledTimes(calls);
  });
});

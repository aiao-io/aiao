import type { ListTable } from '@visactor/vtable';

type DragPosition = { col: number; row: number; lineX: number; lineY: number };
type DragSource = { axis: 'column' | 'row'; index: number; width: number; height: number };

export function installTableDragPlaceholder(table: ListTable): void {
  let source: DragSource | undefined;

  const place = ({ col, row, lineX, lineY }: DragPosition): void => {
    if (!source) return;
    const { axis, index, width, height } = source;
    const column = axis === 'column';
    const edge = column ? lineX : lineY;
    if (!Number.isFinite(edge)) return;
    const target = column ? col : row;
    const offset =
      edge -
      (target >= index ?
        column ? width
        : height
      : 0);
    table.scenegraph.component.cellMover.columnMoverBack.setAttributes({
      x: column ? offset : 0,
      y: column ? 0 : offset,
      dx: 0,
      dy: 0,
      width,
      height
    });
  };

  table.on('change_header_position_start', event => {
    const { col, row, movingColumnOrRow } = event;
    const axis = movingColumnOrRow ?? (table.getCellLocation(col, row) === 'columnHeader' ? 'column' : 'row');
    const { columnMoverBack, columnMoverLine, columnMoverLabel } = table.scenegraph.component.cellMover;
    const column = axis === 'column';
    source = {
      axis,
      index: column ? col : row,
      width: column ? columnMoverBack.attribute.width! : table.tableNoFrameWidth,
      height: column ? table.tableNoFrameHeight : columnMoverBack.attribute.height!
    };
    columnMoverLine.setAttribute('visible', false);
    columnMoverLabel.setAttribute('visible', false);
    columnMoverBack.setAttributes({
      stroke: columnMoverLine.attribute.stroke,
      lineWidth: 1,
      lineDash: [4, 4],
      cornerRadius: 4
    });
    place(event);
  });
  table.on('changing_header_position', place);
  const end = () => {
    source = undefined;
  };
  table.on('change_header_position', end);
  table.on('change_header_position_fail', end);
}

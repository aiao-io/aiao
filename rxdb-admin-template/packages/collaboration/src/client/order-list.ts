import { getEntityMetadata, PropertyType } from '@aiao/rxdb';
import {
  extractEntityFields,
  validateEntityFieldValue,
  type EntityListDataSource,
  type FieldMetadata
} from '@aiao/rxdb-model';
import { dateTime } from './format.js';
import type { OrderBook, OrderBookState, OrderView } from './order-book.js';
import { AdminOrder, ORDER_MODEL } from './order-entities.js';
import { tx } from './translate.js';

/** 本机标记的显示名。 */
const markerLabels: Readonly<Record<Exclude<OrderView['marker'], 'none'>, string>> = {
  unpushed: '未推送，只在此设备',
  unconfirmed: '结果待确认',
  applied: '已生效，待拉取'
};

const metadata = getEntityMetadata(AdminOrder);
const properties = extractEntityFields(metadata);

interface OrderActions {
  create(): void;
  view(id: string): void;
  hasUnsavedNote(id: string): boolean;
  readonly removing: ReadonlySet<string>;
  remove(order: OrderView): Promise<void>;
  undo(): void;
  redo(): void;
}

function fieldOf(name: (typeof ORDER_MODEL.columns)[number]): FieldMetadata {
  const property = metadata.propertyMap.get(name)!;
  const label = tx(property.displayName!);
  if (name === 'source' || name === 'status') {
    return {
      name,
      displayName: label,
      type: PropertyType.enum,
      enum: Object.values(ORDER_MODEL[name]).map(value => tx(value))
    };
  }
  if (property.type !== 'number' && property.type !== 'string' && property.type !== 'date') throw new Error(name);
  return { name, displayName: label, type: property.type };
}

/** 开库前后的标题和公开字段均来自订单模型。 */
export function orderListSchema(): Pick<EntityListDataSource, 'displayName' | 'fields'> {
  return {
    displayName: tx(metadata.displayName!),
    fields: [
      ...ORDER_MODEL.columns.map(fieldOf),
      { name: 'marker', displayName: tx('推送状态'), type: PropertyType.string }
    ]
  };
}

/** 只发布订单模型公开的字段，完整邮箱仅留在当前列表快照中。 */
export function orderListSource(
  book: OrderBook,
  emails: ReadonlyMap<string, string>,
  actions: OrderActions
): EntityListDataSource {
  const state = book.state;
  const orders = new Map(state.orders.map(order => [order.id, order]));
  const canWrite = (order: OrderView, access: OrderBookState) => access.canEdit && !actions.removing.has(order.id);
  const canEdit = (order: OrderView, access: OrderBookState) => canWrite(order, access) && ORDER_MODEL.canEdit(order);
  const canDelete = (order: OrderView, access: OrderBookState) =>
    canWrite(order, access) && !actions.hasUnsavedNote(order.id) && ORDER_MODEL.canDelete(order, access.canManage);
  return {
    ...orderListSchema(),
    records: state.orders.map(order => ({
      id: order.id,
      number: order.number,
      source: tx(ORDER_MODEL.source[order.source]),
      status: tx(ORDER_MODEL.status[order.status]),
      amount: order.amount,
      placedAt: new Date(order.placedAt),
      customerEmail: emails.get(order.id) ?? order.customerEmail ?? '—',
      marker: order.marker === 'none' ? '' : tx(markerLabels[order.marker])
    })),
    formatters: { amount: value => Number(value).toFixed(2), placedAt: value => dateTime(Number(value)) },
    editable: ORDER_MODEL.editable,
    canEdit: id => orders.has(id) && canEdit(orders.get(id)!, state),
    canDelete: id => orders.has(id) && canDelete(orders.get(id)!, state),
    view: actions.view,
    create: state.canEdit ? actions.create : undefined,
    history:
      state.canEdit ?
        {
          undoCount: state.canUndo ? state.unpushed : 0,
          redoCount: state.redoCount,
          undo: actions.undo,
          redo: actions.redo
        }
      : undefined,
    remove: async id => {
      const order = book.state.orders.find(item => item.id === id);
      if (order && canDelete(order, book.state)) await actions.remove(order);
    },
    update: async (id, changes) => {
      const order = book.state.orders.find(item => item.id === id);
      if (!order || !canEdit(order, book.state)) return;
      const number = Object.hasOwn(changes, 'number') ? String(changes['number'] ?? '').trim() : order.number;
      const amount = Object.hasOwn(changes, 'amount') ? changes['amount'] : order.amount;
      if (!number) throw new Error(tx('订单号不能为空'));
      if (
        typeof amount !== 'number' ||
        validateEntityFieldValue(
          properties.find(field => field.field === 'amount')!,
          amount
        )
      )
        throw new Error(tx('金额不能为负'));
      await book.update(id, { number, amount, items: order.items });
    }
  };
}

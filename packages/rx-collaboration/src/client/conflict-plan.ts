import type { Conflict, DataRow, Records, Resolution, SchemaManifest, Value } from '../model.js';
import { canonical, rowAt } from '../records.js';
import { schemaModel, type EntityModel, type RecordField } from '../schema.js';
import { titleOf } from './records-view.js';
import { customError, rawOf, readResolution, type ControlState, type CustomTarget } from './resolution-input.js';

/**
 * 冲突处理面板的纯逻辑（ADMIN-US-255 步骤二）：冲突分类、记录名称与顺序、批量只填未处理的、是否可确认、关联影响，以及选择草稿的
 * 比对与重新确认。面板不自己判定冲突：冲突来自两端共用的 `records.ts` 的 `mergeRecords()`。
 */

/**
 * 一处冲突的种类：字段冲突；整条记录的冲突按三方是否存在分出分支删除（主干改了）、主干删除（分支改了）与双方新建（含实体不一致）。
 */
export type ConflictKind = 'field' | 'source-deleted' | 'target-deleted' | 'both-created';

/** 冲突涉及的记录在三方的内容：共同起点、分支（来源）与主干（目标）。 */
export interface ThreeWay {
  readonly base: Records;
  readonly source: Records;
  readonly target: Records;
}

/** 面板上的一处冲突：冲突本身、种类、所属实体、字段（字段冲突）与记录名称。 */
export interface ConflictItem {
  readonly conflict: Conflict;
  readonly kind: ConflictKind;
  /** 记录所属的实体名。 */
  readonly entity: string;
  /** 实体在清单里的模型；不在清单里时为 undefined。 */
  readonly model: EntityModel | undefined;
  /** 字段冲突的字段模型；整条记录的冲突为 undefined。 */
  readonly field: RecordField | undefined;
  /** 记录名称（`titleOf()`）：被一方删除的取仍存在的那一侧，两侧都不存在时取共同起点一侧。 */
  readonly title: string;
}

/** 一处冲突的选择：控件状态，加上分支或主干变化之后带出、等待逐项重新确认的标记。 */
export interface Selection extends ControlState {
  /** 待重新确认：三个值都没变而三方版本变了，原选择保留但要逐项确认或重选。 */
  readonly recheck?: boolean;
}

/** 三方取值的规范化文本（`canonical()`）：共同起点、分支、主干。 */
export type Sides = readonly [string, string, string];

/** 草稿里的一处：三方取值的规范化文本与选择。 */
export interface DraftItem {
  readonly values: Sides;
  readonly selection: Selection;
}

/** 一个场景（变更请求或分支）的选择草稿：记下时的三方版本签名与各处选择。 */
export interface ConflictDraft {
  readonly versions: string;
  readonly items: Readonly<Record<string, DraftItem>>;
}

/** 草稿比对的结果：带出的选择，以及三方版本是否变了（面板顶部写明分支或主干已变化）。 */
export interface Reconciled {
  readonly selections: Map<string, Selection>;
  readonly changed: boolean;
}

/** 面板的进度：总处数与已处理的处数（不含待重新确认与手动填写有误的）。 */
export interface Progress {
  readonly total: number;
  readonly resolved: number;
}

/**
 * 确认停用的原因：手动填写有误（指向那一处），或还有未处理、待重新确认的（指向第一处，写明各几处）。
 */
export type ConfirmBlocker =
  | { readonly reason: 'invalid'; readonly key: string; readonly message: string }
  | { readonly reason: 'pending'; readonly key: string; readonly open: number; readonly recheck: number };

/** 一处冲突在面板上的状态：未处理（含手动填写有误）、已处理、待重新确认。 */
export type ItemState = 'open' | 'resolved' | 'recheck';

/** 删除一条记录的影响：分支与主干里单值关联指向它的记录总数，以及至多 5 条（按记录标题排序，与差异表同一种；同名按标识）。 */
export interface Impact {
  readonly total: number;
  readonly rows: readonly (readonly [string, DataRow])[];
}

/** 记录名称的排序：与差异表同一种（中文按拼音，数字按数值）。 */
const collator = new Intl.Collator('zh', { numeric: true });
const asRow = (value: Value | DataRow | undefined): DataRow | undefined =>
  value !== null && typeof value === 'object' ? value : undefined;
const asValue = (value: Value | DataRow | undefined): Value | undefined =>
  value !== null && typeof value === 'object' ? undefined : value;

/**
 * 冲突的种类（ADMIN-US-255 技术笔记「整条记录的冲突」）：`field` 不为 null 是字段冲突；整条记录的冲突里共同起点有、一侧没有是那一侧
 * 删除，其余（共同起点没有而两侧都有、实体不一致）按双方新建处理。
 */
export function conflictKind(conflict: Conflict): ConflictKind {
  if (conflict.field !== null) return 'field';
  if (conflict.base === undefined) return 'both-created';
  if (conflict.source === undefined) return 'source-deleted';
  return conflict.target === undefined ? 'target-deleted' : 'both-created';
}

/** 记录在界面上用哪一侧的内容：分支、主干、共同起点里第一个存在的。 */
function rowFor(conflict: Conflict, records: ThreeWay): DataRow | undefined {
  if (conflict.field === null) return asRow(conflict.source) ?? asRow(conflict.target) ?? asRow(conflict.base);
  const id = conflict.recordId;
  return rowAt(records.source, id) ?? rowAt(records.target, id) ?? rowAt(records.base, id);
}

/**
 * 面板上的各处冲突：分类、实体与记录名称，按实体在清单里的顺序、记录名称、标识排序，同一条记录里整条记录的冲突在前、字段按清单顺序。
 *
 * @param conflicts - `mergeRecords()` 交出的冲突
 * @param records - 冲突涉及的记录在三方的内容（字段冲突从这里找记录名称）
 */
export function conflictItems(
  schema: SchemaManifest,
  conflicts: readonly Conflict[],
  records: ThreeWay
): ConflictItem[] {
  const model = schemaModel(schema);
  const order = (entity: string) => model.entities.findIndex(item => item.entity === entity);
  const items = conflicts.map(conflict => {
    const row = rowFor(conflict, records);
    const entity = row?.entity ?? '';
    const entityModel = model.entity(entity);
    return {
      conflict,
      kind: conflictKind(conflict),
      entity,
      model: entityModel,
      field: conflict.field === null ? undefined : entityModel?.field(conflict.field),
      title: row ? titleOf(entityModel, conflict.recordId, row) : ''
    } satisfies ConflictItem;
  });
  const fieldIndex = (item: ConflictItem) =>
    item.field === undefined || !item.model ? -1 : item.model.fields.indexOf(item.field);
  return items.sort(
    (a, b) =>
      order(a.entity) - order(b.entity) ||
      collator.compare(a.title, b.title) ||
      a.conflict.recordId.localeCompare(b.conflict.recordId) ||
      fieldIndex(a) - fieldIndex(b)
  );
}

/** 一处字段冲突手动填写要用到的字段、实体与三方取值；整条记录的冲突（或字段不在清单里）为 null。 */
export function customTarget(item: ConflictItem): CustomTarget | null {
  if (!item.field || !item.model) return null;
  const { base, source, target } = item.conflict;
  return { field: item.field, entity: item.model, sides: [base, source, target].map(asValue) };
}

/** 一处冲突三方取值的规范化文本。 */
export const sidesOf = (conflict: Conflict): Sides => [
  canonical(conflict.base),
  canonical(conflict.source),
  canonical(conflict.target)
];
const sameSides = (a: Sides, b: Sides) => a.every((value, index) => value === b[index]);

/** 把当前的选择记成草稿：只记有选择的那几处，连同三方取值的规范化文本与三方版本签名。 */
export function draftOf(
  items: readonly ConflictItem[],
  selections: ReadonlyMap<string, Selection>,
  versions: string
): ConflictDraft {
  const entries: [string, DraftItem][] = [];
  for (const { conflict } of items) {
    const selection = selections.get(conflict.key);
    if (selection) entries.push([conflict.key, { values: sidesOf(conflict), selection }]);
  }
  return { versions, items: Object.fromEntries(entries) };
}

/**
 * 重开面板、或三方内容变化时把草稿带回到当前的冲突上（ADMIN-US-255 AC#6）：逐项比对三个值，都相同就带出——三方版本变过的标待重新确认；
 * 有不同就丢弃这一处；已不再冲突的自然不带出。
 *
 * @param versions - 此刻的三方版本签名
 */
export function reconcile(draft: ConflictDraft | null, conflicts: readonly Conflict[], versions: string): Reconciled {
  const selections = new Map<string, Selection>();
  if (!draft) return { selections, changed: false };
  const moved = draft.versions !== versions;
  for (const conflict of conflicts) {
    const item = Object.hasOwn(draft.items, conflict.key) ? draft.items[conflict.key] : undefined;
    if (!item || !sameSides(item.values, sidesOf(conflict))) continue;
    selections.set(conflict.key, moved ? { ...item.selection, recheck: true } : item.selection);
  }
  return { selections, changed: moved && Object.keys(draft.items).length > 0 };
}

/**
 * 当前合并预览里已有的选择，按位置配对成面板的选择（没有草稿的那几处、以及只读呈现用它）：手动填写的值换回控件原文。
 *
 * @param current - 这些选择是否针对同一组三方版本；不是时带出但标待重新确认
 */
export function fromResolutions(
  items: readonly ConflictItem[],
  resolutions: readonly Resolution[],
  current: boolean
): Map<string, Selection> {
  const selections = new Map<string, Selection>();
  for (const item of items) {
    const found = resolutions.find(resolution => resolution.key === item.conflict.key);
    if (!found) continue;
    const custom = found.choice === 'custom' && item.field ? rawOf(item.field, asValue(found.value) ?? null) : {};
    const selection: Selection = { choice: found.choice, ...custom };
    selections.set(item.conflict.key, current ? selection : { ...selection, recheck: true });
  }
  return selections;
}

/** 还没有选择的处数：两个批量按钮上写的就是它。 */
export function restCount(items: readonly ConflictItem[], selections: ReadonlyMap<string, Selection>): number {
  return items.filter(item => !selections.has(item.conflict.key)).length;
}

/**
 * 「其余全部用我的」「其余全部用主干的」（ADMIN-US-255 AC#4）：只给还没有选择的那几处填上，整条记录的冲突也在其列；已有的选择
 * （含待重新确认与手动填写）不覆盖。交回新的选择表，不改入参。
 */
export function fillRest(
  items: readonly ConflictItem[],
  selections: ReadonlyMap<string, Selection>,
  choice: 'source' | 'target'
): Map<string, Selection> {
  const next = new Map(selections);
  for (const item of items) if (!next.has(item.conflict.key)) next.set(item.conflict.key, { choice });
  return next;
}

/** 各处手动填写的校验原因（只列不通过的）。 */
export function errorsOf(
  items: readonly ConflictItem[],
  selections: ReadonlyMap<string, Selection>
): Map<string, string> {
  const errors = new Map<string, string>();
  for (const item of items) {
    const selection = selections.get(item.conflict.key);
    const target = customTarget(item);
    if (selection?.choice !== 'custom' || !target) continue;
    const state = { raw: selection.raw ?? '', cleared: selection.cleared === true };
    const error = customError(target.field, target.entity, state, target.sides);
    if (error !== null) errors.set(item.conflict.key, error);
  }
  return errors;
}

/** 一处冲突的状态：没有选择或手动填写有误是未处理，标了待重新确认的是待重新确认，其余已处理。 */
export function itemState(selection: Selection | undefined, error: string | undefined): ItemState {
  if (!selection || error !== undefined) return 'open';
  return selection.recheck ? 'recheck' : 'resolved';
}

/** 已处理与总数（AC#3「显示已处理与总数」）。 */
export function progressOf(
  items: readonly ConflictItem[],
  selections: ReadonlyMap<string, Selection>,
  errors: ReadonlyMap<string, string>
): Progress {
  const resolved = items.filter(
    item => itemState(selections.get(item.conflict.key), errors.get(item.conflict.key)) === 'resolved'
  ).length;
  return { total: items.length, resolved };
}

/**
 * 确认为什么还不能用（AC#3、AC#6）：先看手动填写有误的（指向第一处），再看未处理与待重新确认的（指向第一处，写明各几处）；
 * 全部处理后为 null。
 */
export function confirmBlocker(
  items: readonly ConflictItem[],
  selections: ReadonlyMap<string, Selection>,
  errors: ReadonlyMap<string, string>
): ConfirmBlocker | null {
  const invalid = items.find(item => errors.has(item.conflict.key));
  if (invalid) return { reason: 'invalid', key: invalid.conflict.key, message: errors.get(invalid.conflict.key)! };
  const states = items.map(item => itemState(selections.get(item.conflict.key), undefined));
  const first = states.findIndex(state => state !== 'resolved');
  if (first < 0) return null;
  const count = (state: ItemState) => states.filter(value => value === state).length;
  return { reason: 'pending', key: items[first].conflict.key, open: count('open'), recheck: count('recheck') };
}

/** 确认交出的选择（按面板的顺序）：只交已处理的那几处，手动填写写落库形态（`readResolution()`）。 */
export function resolutionsOf(
  items: readonly ConflictItem[],
  selections: ReadonlyMap<string, Selection>
): Resolution[] {
  return items.flatMap(item => {
    const selection = selections.get(item.conflict.key);
    if (selection?.recheck) return [];
    const resolution = readResolution(item.conflict.key, selection, customTarget(item));
    return resolution ? [resolution] : [];
  });
}

/**
 * 删除一条记录会影响到的记录（ADMIN-US-255 AC#5）：分支与主干里单值关联指向它的记录（同一标识两侧都有时取分支的），列至多 5 条与总数。
 */
export function relationImpact(schema: SchemaManifest, records: ThreeWay, recordId: string): Impact {
  const model = schemaModel(schema);
  const merged: Records = { ...records.target, ...records.source };
  const title = (id: string, row: DataRow) => titleOf(model.entity(row.entity), id, row);
  const rows = Object.keys(merged)
    .filter(id => id !== recordId)
    .map(id => [id, merged[id]] as const)
    .filter(([, row]) =>
      (model.entity(row.entity)?.fields ?? []).some(
        field => field.target !== undefined && row.fields[field.name] === recordId
      )
    )
    .sort(
      ([a, rowA], [b, rowB]) =>
        collator.compare(title(a, rowA), title(b, rowB)) ||
        (a < b ? -1
        : a > b ? 1
        : 0)
    );
  return { total: rows.length, rows: rows.slice(0, 5) };
}

/**
 * 两版记录之间改了的业务字段（按清单顺序）：整条记录的冲突写明哪一方改了哪些字段时用；系统字段不算。
 */
export function changedFields(
  schema: SchemaManifest,
  before: DataRow | undefined,
  after: DataRow | undefined
): string[] {
  const entity = schemaModel(schema).entity((after ?? before)?.entity ?? '');
  return (entity?.fields ?? [])
    .map(field => field.name)
    .filter(name => canonical(before?.fields[name]) !== canonical(after?.fields[name]));
}

/** 草稿读写用到的会话存储（浏览器里是 `sessionStorage`）。 */
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** 草稿的场景：哪个用户、在哪个工作台、哪个变更请求或分支。 */
export interface DraftScope {
  readonly userId: string;
  readonly teamId: string;
  readonly appId: string;
  /** 变更请求（`pr:<标识>`）或分支（`branch:<标识>`）。 */
  readonly scenario: string;
}

/** 草稿键的前缀：与表单草稿同一前缀，「此设备上的数据」全部移除时一并清掉。 */
const draftPrefix = 'admin-collaboration-form:conflicts:';

/**
 * 选择草稿的存储键（ADMIN-US-255 技术笔记「选择草稿」）：用户 × 工作台 × 场景。另一个账号在同一浏览器里读不到。
 */
export function draftKey(scope: DraftScope): string {
  return `${draftPrefix}${JSON.stringify([scope.userId, scope.teamId, scope.appId, scope.scenario])}`;
}

const choices: readonly string[] = ['source', 'target', 'custom'];
const optional = (value: unknown, type: 'string' | 'boolean') => value === undefined || typeof value === type;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
function isSelection(value: unknown): value is Selection {
  if (!isRecord(value) || typeof value['choice'] !== 'string' || !choices.includes(value['choice'])) return false;
  return (
    optional(value['raw'], 'string') && optional(value['cleared'], 'boolean') && optional(value['recheck'], 'boolean')
  );
}
function isDraftItem(value: unknown): value is DraftItem {
  if (!isRecord(value) || !Array.isArray(value['values']) || value['values'].length !== 3) return false;
  return value['values'].every(side => typeof side === 'string') && isSelection(value['selection']);
}
function isDraft(value: unknown): value is ConflictDraft {
  if (!isRecord(value) || typeof value['versions'] !== 'string' || !isRecord(value['items'])) return false;
  return Object.values(value['items']).every(isDraftItem);
}

/**
 * 读出一个场景的草稿。值不可信（同一上下文的多个标签页共用这个键，旧版本可能写下别的形状）：不是 JSON 或形状不对时清掉坏值，按没有草稿处理。
 */
export function readDraft(storage: DraftStorage, key: string): ConflictDraft | null {
  const saved = storage.getItem(key);
  if (saved === null) return null;
  try {
    const value: unknown = JSON.parse(saved);
    if (isDraft(value)) return value;
  } catch {
    // 不是 JSON：与形状不对一样清掉
  }
  storage.removeItem(key);
  return null;
}

/** 写下一个场景的草稿；没有任何选择时删除这个键（确认成功、或这个场景已没有冲突时也是删除）。 */
export function writeDraft(storage: DraftStorage, key: string, draft: ConflictDraft): void {
  if (!Object.keys(draft.items).length) {
    storage.removeItem(key);
    return;
  }
  try {
    storage.setItem(key, JSON.stringify(draft));
  } catch {
    // 存储被禁用或已满：草稿只留在面板的内存里，只是不跨刷新（同表单草稿）
  }
}

/** 退出账号时删除该用户在这个浏览器会话里的全部冲突选择草稿。 */
export function clearConflictDrafts(storage: DraftStorage, userId: string): void {
  const prefix = `${draftPrefix}${JSON.stringify([userId]).slice(0, -1)},`;
  const keys: string[] = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (key?.startsWith(prefix)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
}

/**
 * 差异表（ADMIN-US-255 步骤一）：变更请求、历史页与「我的修改」页共用的一份呈现。按实体分组（清单顺序，组标题是实体显示名与
 * 条数），一条记录一组、标明新增、修改或删除，字段用字段标签、只列有变化的业务字段（系统字段不算修改），顶部写明三种变更各几条，
 * 超过 500 条记录时分页。取值写法与冲突面板相同（`records-view.ts` 的 {@link cellText}）。
 *
 * @remarks
 * 表内不出现记录标识、字段的内部名与 JSON：标识只在每条记录默认折叠的技术详情里，展开时才写进页面。`data-record-id` 与
 * `data-field` 留给用例与检查定位。变更请求页另给它三样东西（ADMIN-US-263）：行上的评论入口与紧跟其后的评论框、就地标出的检查结果，
 * 以及按表的键限定的行锚点。
 */
import type { ChangeSet, Records, SchemaManifest, Value } from '../model.js';
import { canonical, rowAt } from '../records.js';
import { schemaModel, type EntityModel, type SchemaModel } from '../schema.js';
import { badge, button, element, userElement, type BadgeTone } from './elements.js';
import { entityText, fieldText } from './labels.js';
import { cellText, titleOf, type RecordLookup } from './records-view.js';
import { tx } from './translate.js';

type Fields = Record<string, Value>;
type Kind = 'insert' | 'delete' | 'update';
/** 差异表里一条记录的标记：三种变更，加上检查定位到、本身没有改动的记录（`unchanged`，不计入条数）。 */
type Shown = Kind | 'unchanged';

const kinds: Record<Shown, { label: string; tone: BadgeTone }> = {
  insert: { label: '新增', tone: 'success' },
  delete: { label: '删除', tone: 'error' },
  update: { label: '修改', tone: 'warning' },
  unchanged: { label: '未改动', tone: 'ghost' }
};

/** 两侧的整份记录：改前一列的关联在改前的记录里找，改后一列在改后的记录里找。 */
interface Sides {
  readonly before: Records;
  readonly after: Records;
}

/** 每页的记录数：分页只是渲染层的切片，条数按全部计。 */
export const diffPageSize = 500;

/** 差异表上就地标出的一条检查结果（{@link DiffOptions.issues}）。 */
export interface DiffIssue {
  /** 落在哪个字段；`null` 为整条记录 */
  readonly field: string | null;
  /** 检查说明（已是界面文字） */
  readonly text: string;
}

/** 差异表上的一处行级标注（{@link DiffOptions.flags}）。 */
export interface DiffFlag {
  /** 类别：覆盖了主干的更新、更新时新增、取值与更新前不同 */
  readonly flag: 'overrides-main' | 'added-on-update' | 'changed-on-update';
  /** 标注文字（已是界面文字，含被覆盖的主干值或更新前的值） */
  readonly text: string;
}

/** 差异表的选项。 */
export interface DiffOptions {
  /** 分页状态的键（如变更请求标识）：同一处差异表重绘时停在同一页；不传则每次从第一页起 */
  readonly key?: string;
  /** 关联的对方不在两份内容里时再找一次的函数（变更请求读主干内容，更新分支读本机库） */
  readonly lookup?: RecordLookup;
  /**
   * 行级标注（ADMIN-US-257 步骤三）：按记录与字段（`null` 为整条记录）返回这一处的标注，没有时返回空列表。字段的写在那个字段行的改后一列，
   * 整条记录的写在记录首行（`diff-flag`，`data-flag` 取标注类别）；标注带文字，不只靠颜色区分
   */
  readonly flags?: (recordId: string, field: string | null) => readonly DiffFlag[];
  /** 只看带标注的（ADMIN-US-257 `diff-flag-filter`）：只列有标注的记录，记录里只列有标注的字段（整条记录带标注时列全部字段） */
  readonly onlyFlagged?: boolean;
  /** 检查定位：高亮这条记录的这个字段（`field` 为 null 时高亮整条记录），所在的页随之翻到 */
  readonly highlight?: { readonly recordId: string; readonly field: string | null };
  /** 取值两列的表头，默认「合并前」「合并后」 */
  readonly columns?: readonly [before: string, after: string];
  /**
   * 就地标出的检查结果（ADMIN-US-263 AC#1）：按记录返回这条记录的全部检查结果，没有时返回空列表。落在成行的字段上的写在那个字段行里，
   * 整条记录的与落在不成行的字段（没有变化、两侧都没有）上的写在记录首行，后者前面带字段标签（`diff-check-issue`）
   */
  readonly issues?: (recordId: string) => readonly DiffIssue[];
  /** 行上的评论入口（ADMIN-US-263 AC#8）：按记录与字段（`null` 为整条记录）返回入口，写在记录首行与字段行里；没有入口时返回 undefined */
  readonly comment?: (recordId: string, field: string | null) => HTMLElement | undefined;
  /** 打开着的评论框（ADMIN-US-263 AC#8）：按记录与字段返回要紧跟在那一行之后整行显示的内容；不在这一行时返回 undefined */
  readonly composer?: (recordId: string, field: string | null) => HTMLElement | undefined;
}

/** 差异表里的一条记录：标识、实体、变更类型、显示的标题与改前、改后的字段（某一侧没有这条记录时为 null）。 */
interface DiffRecord {
  readonly id: string;
  readonly entity: string;
  readonly kind: Shown;
  readonly title: string;
  readonly before: Fields | null;
  readonly after: Fields | null;
  /** 有变化的业务字段，按清单顺序 */
  readonly fields: readonly string[];
}

/** 各个差异表停在第几页（从 0 起），按 {@link DiffOptions.key}。 */
const pages = new Map<string, number>();

const collator = new Intl.Collator('zh', { numeric: true });

/** 有变化的业务字段：系统字段不算，按清单顺序，不在清单里的字段排在最后。 */
function changedFields(entity: EntityModel | undefined, before: Fields, after: Fields): string[] {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  const declared = entity?.fields.map(field => field.name) ?? [];
  const ordered = [
    ...declared.filter(name => names.has(name)),
    ...[...names].filter(name => !declared.includes(name)).sort()
  ];
  return ordered.filter(
    name => !entity?.system.includes(name) && canonical(before[name] ?? null) !== canonical(after[name] ?? null)
  );
}

/** 按清单的实体顺序、组内按标题（数字按大小）排序；同一实体里标题相同的几条按标识排序加序号。 */
function ordered(
  model: SchemaModel,
  records: readonly Omit<DiffRecord, 'title'>[],
  titles: Map<string, string>
): DiffRecord[] {
  const known = model.entities.map(entity => entity.entity);
  const rank = (entity: string) => (known.includes(entity) ? known.indexOf(entity) : known.length);
  const sorted = [...records].sort(
    (a, b) =>
      rank(a.entity) - rank(b.entity) ||
      a.entity.localeCompare(b.entity) ||
      collator.compare(titles.get(a.id)!, titles.get(b.id)!) ||
      (a.id < b.id ? -1 : 1)
  );
  const keyOf = (record: Omit<DiffRecord, 'title'>) => `${record.entity}\u0000${titles.get(record.id)}`;
  const total = new Map<string, number>();
  for (const record of sorted) total.set(keyOf(record), (total.get(keyOf(record)) ?? 0) + 1);
  const seen = new Map<string, number>();
  return sorted.map(record => {
    const title = titles.get(record.id)!;
    const key = keyOf(record);
    if (total.get(key)! < 2) return { ...record, title };
    const index = (seen.get(key) ?? 0) + 1;
    seen.set(key, index);
    return { ...record, title: tx('{v0}（{v1}）', { v0: title, v1: index }) };
  });
}

/** 行锚点（ADMIN-US-263）：按表的键限定，同一页上别的差异表不撞名；不传键的表没有锚点。 */
function anchor(row: HTMLTableRowElement, options: DiffOptions, ...parts: string[]): void {
  if (options.key !== undefined) row.id = ['diff', options.key, ...parts].join(':');
}

/** 就地标出的检查结果（{@link DiffOptions.issues}）：每条一行，`diff-check-issue`。 */
function issueNotes(texts: readonly string[]): HTMLElement[] {
  return texts.map(text => {
    const note = element('span', text, 'mt-1 block text-xs font-medium text-error', true);
    note.dataset['testid'] = 'diff-check-issue';
    return note;
  });
}

/**
 * 写在记录首行的检查结果：整条记录的，与落在这条记录不成行的字段（没有变化、两侧都没有，比如新增时留空的必填字段）上的——后者前面写
 * 字段标签，否则这条检查在改动里无处可标。
 */
function headIssues(schema: SchemaManifest, record: DiffRecord, issues: readonly DiffIssue[]): string[] {
  return issues
    .filter(issue => issue.field === null || !record.fields.includes(issue.field))
    .map(issue =>
      issue.field === null ?
        issue.text
      : tx('{v0}：{v1}', { v0: tx(fieldText(schema, record.entity, issue.field)), v1: issue.text })
    );
}

/** 紧跟在一行之后的评论框（{@link DiffOptions.composer}）：整行，没有打开时为空。 */
function composerRows(options: DiffOptions, recordId: string, field: string | null): HTMLTableRowElement[] {
  const content = options.composer?.(recordId, field);
  if (content === undefined) return [];
  const row = element('tr');
  const cell = element('td', '', 'bg-base-200/40');
  cell.colSpan = 3;
  cell.append(content);
  row.append(cell);
  return [row];
}

/** 一条记录的首行：变更类型、记录标题、整条记录的检查（{@link headIssues}）与评论入口，以及默认折叠的技术详情（展开时才写进记录标识）。 */
function recordHead(record: DiffRecord, options: DiffOptions, issues: readonly string[]): HTMLTableRowElement {
  const row = element('tr', '', 'bg-base-200/50');
  anchor(row, options, record.id);
  const cell = element('td', '', '');
  cell.colSpan = 3;
  const line = element('div', '', 'flex flex-wrap items-center gap-2');
  const title = userElement('span', record.title, 'font-medium');
  title.dataset['testid'] = 'diff-record-title';
  const details = element('details', '', 'ms-auto text-xs text-base-content/60');
  details.append(element('summary', '技术详情', 'cursor-pointer'));
  details.addEventListener('toggle', () => {
    if (!details.open || details.children.length > 1) return;
    details.append(element('p', tx('记录标识：{v0}', { v0: record.id }), 'mt-1 font-mono', true));
  });
  const entry = options.comment?.(record.id, null);
  line.append(badge(kinds[record.kind].label, kinds[record.kind].tone), title, ...(entry ? [entry] : []), details);
  cell.append(line, ...flagNotes(options.flags?.(record.id, null) ?? []), ...issueNotes(issues));
  row.append(cell);
  return row;
}

/** 行级标注（{@link DiffOptions.flags}）：每处一块，`diff-flag` 带 `data-flag`。 */
function flagNotes(flags: readonly DiffFlag[]): HTMLElement[] {
  return flags.map(item => {
    const note = element(
      'span',
      item.text,
      'mt-1 block w-fit badge badge-sm h-auto badge-warning badge-soft text-start',
      true
    );
    note.dataset['testid'] = 'diff-flag';
    note.dataset['flag'] = item.flag;
    return note;
  });
}

/** 只看带标注的（{@link DiffOptions.onlyFlagged}）：去掉没有标注的记录与字段。 */
function flaggedOnly(all: readonly DiffRecord[], options: DiffOptions): DiffRecord[] {
  const flags = options.flags;
  if (!options.onlyFlagged || !flags) return [...all];
  return all.flatMap(record => {
    if (flags(record.id, null).length) return [record];
    const fields = record.fields.filter(field => flags(record.id, field).length);
    return fields.length ? [{ ...record, fields }] : [];
  });
}

/** 一个字段的差异行：字段标签、改前与改后（以浅红、浅绿底色区分），可带行级标注与落在这个字段上的检查结果。 */
function fieldRow(
  schema: SchemaManifest,
  sides: Sides,
  record: DiffRecord,
  field: string,
  options: DiffOptions,
  issues: readonly DiffIssue[]
): HTMLTableRowElement {
  const shown = (fields: Fields | null, records: Records) =>
    fields === null ? tx('（不存在）') : cellText(schema, records, record.entity, field, fields[field], options.lookup);
  const row = element('tr');
  row.dataset['testid'] = 'diff-field';
  row.dataset['field'] = field;
  anchor(row, options, record.id, field);
  const highlighted =
    options.highlight?.recordId === record.id &&
    (options.highlight.field === null || options.highlight.field === field);
  if (highlighted) {
    row.dataset['highlighted'] = 'true';
    row.className = 'outline outline-2 -outline-offset-2 outline-warning';
  }
  const after = userElement('td', shown(record.after, sides.after), 'bg-success/10');
  after.append(...flagNotes(options.flags?.(record.id, field) ?? []));
  after.append(...issueNotes(issues.filter(issue => issue.field === field).map(issue => issue.text)));
  const label = element('td', tx(fieldText(schema, record.entity, field)), 'text-base-content/80');
  const entry = options.comment?.(record.id, field);
  if (entry) label.append(entry);
  row.append(label, userElement('td', shown(record.before, sides.before), 'bg-error/10'), after);
  return row;
}

/** 一个实体的分组：组标题（实体显示名与全部条数）与这一页里该实体的记录。 */
function entityGroup(
  schema: SchemaManifest,
  sides: Sides,
  entity: string,
  count: number,
  shown: readonly DiffRecord[],
  options: DiffOptions
): HTMLElement {
  const group = element('section', '', 'space-y-2');
  group.dataset['testid'] = 'diff-entity';
  group.dataset['entity'] = entity;
  const heading = element('h3', '', 'flex items-center gap-2 text-sm font-semibold');
  heading.append(element('span', entityText(entity)), badge(String(count), 'ghost', true));
  const frame = element('div', '', 'overflow-x-auto rounded-box border border-base-300');
  const table = element('table', '', 'table table-sm');
  const head = element('thead');
  const labels = element('tr');
  const [before, after] = options.columns ?? ['合并前', '合并后'];
  ['字段', before, after].forEach(label => labels.append(element('th', label)));
  head.append(labels);
  table.append(head);
  for (const record of shown) {
    const body = element('tbody');
    body.dataset['testid'] = 'diff-record';
    body.dataset['recordId'] = record.id;
    body.dataset['changeKind'] = record.kind;
    const issues = options.issues?.(record.id) ?? [];
    body.append(
      recordHead(record, options, headIssues(schema, record, issues)),
      ...composerRows(options, record.id, null),
      ...record.fields.flatMap(field => [
        fieldRow(schema, sides, record, field, options, issues),
        ...composerRows(options, record.id, field)
      ])
    );
    table.append(body);
  }
  frame.append(table);
  group.append(heading, frame);
  return group;
}

/** 顶部的条数：新增、修改、删除各几条（按全部记录计）。 */
function summaryLine(all: readonly DiffRecord[]): HTMLElement {
  const count = (kind: Kind) => all.filter(record => record.kind === kind).length;
  const line = element(
    'p',
    tx('新增 {v0} 条 · 修改 {v1} 条 · 删除 {v2} 条', { v0: count('insert'), v1: count('update'), v2: count('delete') }),
    'text-sm text-base-content/70',
    true
  );
  line.dataset['testid'] = 'diff-summary';
  line.dataset['inserts'] = String(count('insert'));
  line.dataset['updates'] = String(count('update'));
  line.dataset['deletes'] = String(count('delete'));
  return line;
}

/** 翻页条：写明当前范围与总数，上一页、下一页。 */
function pager(page: number, total: number, go: (page: number) => void): HTMLElement {
  const last = Math.ceil(total / diffPageSize) - 1;
  const nav = element('nav', '', 'flex flex-wrap items-center gap-2 text-sm');
  nav.dataset['testid'] = 'diff-page';
  nav.setAttribute('aria-label', tx('差异分页'));
  const from = page * diffPageSize + 1;
  const to = Math.min(total, (page + 1) * diffPageSize);
  nav.append(
    element('span', tx('第 {v0}–{v1} 条，共 {v2} 条', { v0: from, v1: to, v2: total }), 'text-base-content/70', true),
    button('上一页', () => go(page - 1), page === 0, { size: 'xs' }),
    button('下一页', () => go(page + 1), page >= last, { size: 'xs' })
  );
  return nav;
}

/** 起始页：检查定位到的记录所在的页，否则这处差异表上次停的页，都没有时第一页。 */
function firstPage(all: readonly DiffRecord[], options: DiffOptions): number {
  const last = Math.max(0, Math.ceil(all.length / diffPageSize) - 1);
  const located = options.highlight ? all.findIndex(record => record.id === options.highlight!.recordId) : -1;
  if (located >= 0) return Math.floor(located / diffPageSize);
  return Math.min(last, options.key === undefined ? 0 : (pages.get(options.key) ?? 0));
}

/** 整张差异表：顶部条数、这一页的分组与翻页条，翻页时原地重绘；没有任何业务字段变化时写明没有数据变化。 */
function diffView(schema: SchemaManifest, sides: Sides, listed: DiffRecord[], options: DiffOptions): HTMLElement {
  const all = flaggedOnly(listed, options);
  if (!all.length) return noChanges();
  const frame = element('div', '', 'space-y-4');
  frame.dataset['testid'] = 'diff-table';
  const counts = new Map<string, number>();
  for (const record of all)
    counts.set(record.entity, (counts.get(record.entity) ?? 0) + (record.kind === 'unchanged' ? 0 : 1));
  const show = (page: number) => {
    if (options.key !== undefined) pages.set(options.key, page);
    const shown = all.slice(page * diffPageSize, (page + 1) * diffPageSize);
    const entities = [...new Set(shown.map(record => record.entity))];
    frame.replaceChildren(
      summaryLine(all),
      ...entities.map(entity =>
        entityGroup(
          schema,
          sides,
          entity,
          counts.get(entity)!,
          shown.filter(record => record.entity === entity),
          options
        )
      )
    );
    if (all.length > diffPageSize) frame.append(pager(page, all.length, show));
  };
  show(firstPage(all, options));
  return frame;
}

/**
 * 检查定位到一条本身没有改动的记录（如关联的对方已被删除的维护记录）：照样列出它被定位的字段（`field` 为 null 时列全部业务字段），
 * 标「未改动」、不计入条数；已在差异里或两侧都没有这条记录时为 undefined。
 */
function located(
  model: SchemaModel,
  before: Records,
  after: Records,
  listed: readonly Omit<DiffRecord, 'title'>[],
  options: DiffOptions
): (Omit<DiffRecord, 'title'> & { title: string }) | undefined {
  const target = options.highlight;
  if (!target || listed.some(record => record.id === target.recordId)) return undefined;
  const row = rowAt(after, target.recordId) ?? rowAt(before, target.recordId);
  if (!row) return undefined;
  const entity = model.entity(row.entity);
  const fields = target.field === null ? (entity?.fields.map(field => field.name) ?? []) : [target.field];
  return {
    id: target.recordId,
    entity: row.entity,
    kind: 'unchanged',
    title: titleOf(entity, target.recordId, row),
    before: rowAt(before, target.recordId)?.fields ?? null,
    after: rowAt(after, target.recordId)?.fields ?? null,
    fields
  };
}

/** 从两份快照派生排序后的记录差异，供历史列表和差异表使用。 */
export function listRecordDiffs(
  before: Records,
  after: Records,
  schema: SchemaManifest,
  options: DiffOptions = {}
): DiffRecord[] {
  const model = schemaModel(schema);
  const titles = new Map<string, string>();
  const records: Omit<DiffRecord, 'title'>[] = [];
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const old = rowAt(before, id);
    const next = rowAt(after, id);
    // 标识取自两边的自有键，至少一边有这条记录
    const row = (next ?? old)!;
    const entity = model.entity(row.entity);
    const fields = changedFields(entity, old?.fields ?? {}, next?.fields ?? {});
    if (!fields.length) continue;
    const kind: Kind =
      !old ? 'insert'
      : !next ? 'delete'
      : 'update';
    titles.set(id, titleOf(entity, id, row));
    records.push({ id, entity: row.entity, kind, before: old?.fields ?? null, after: next?.fields ?? null, fields });
  }
  const context = located(model, before, after, records, options);
  if (context) {
    titles.set(context.id, context.title);
    records.push(context);
  }
  return ordered(model, records, titles);
}

/**
 * 两份记录的差异表（变更请求的改动、合并预览相对主干）：新增、删除与修改各自标出，只列有变化的业务字段。
 * 记录按自有属性取（{@link rowAt}）：`toString` 之类的记录标识不会取到原型上的成员。
 *
 * @param before - 改前的整份记录
 * @param after - 改后的整份记录
 * @param schema - 数据模式清单
 * @param options - 分页键、关联查找、行级标注、检查定位与表头
 * @returns 差异表，或「没有数据变化」
 */
export function diffTable(
  before: Records,
  after: Records,
  schema: SchemaManifest,
  options: DiffOptions = {}
): HTMLElement {
  return diffView(schema, { before, after }, listRecordDiffs(before, after, schema, options), options);
}

/** 一条记录在一个版本里的全部单元合成一组：改前取第一次出现的前像，改后取最后的补丁；先插入后删除的不列。 */
function mergedChanges(changes: readonly ChangeSet[]) {
  const merged = new Map<string, { entity: string; first: Kind; last: Kind; before: Fields; after: Fields }>();
  for (const change of changes) {
    const entry = merged.get(change.entityId) ?? {
      entity: change.entity,
      first: change.operation,
      last: change.operation,
      before: {},
      after: {}
    };
    for (const [field, value] of Object.entries(change.inversePatch ?? {}))
      if (!Object.hasOwn(entry.before, field)) entry.before[field] = value;
    Object.assign(entry.after, change.patch ?? {});
    entry.last = change.operation;
    merged.set(change.entityId, entry);
  }
  return [...merged].filter(([, entry]) => !(entry.first === 'insert' && entry.last === 'delete'));
}

/**
 * 一个版本自身的变更表（历史页、「我的修改」页）：与 {@link diffTable} 同一种呈现，改前取单元的 `inversePatch`，
 * 改后取 `patch`。版本内容不可变，表格直接由服务端返回的单元生成，不需要再读父版本。
 *
 * @param changes - 版本的单元
 * @param schema - 数据模式清单
 * @param records - 用来显示记录名称与关联对方名称的记录（通常是该版本时刻的整份记录）
 * @param options - 分页键、关联查找、行级标注、检查定位与表头
 * @returns 变更表，或「没有数据变化」
 */
export function changeTable(
  changes: readonly ChangeSet[],
  schema: SchemaManifest,
  records: Records = {},
  options: DiffOptions = {}
): HTMLElement {
  const model = schemaModel(schema);
  const titles = new Map<string, string>();
  const rows: Omit<DiffRecord, 'title'>[] = [];
  for (const [id, entry] of mergedChanges(changes)) {
    const entity = model.entity(entry.entity);
    const kind: Kind =
      entry.first === 'insert' ? 'insert'
      : entry.last === 'delete' ? 'delete'
      : 'update';
    const before = kind === 'insert' ? null : entry.before;
    const after = kind === 'delete' ? null : entry.after;
    const fields = changedFields(entity, before ?? {}, kind === 'delete' ? {} : { ...entry.before, ...entry.after });
    const shownFields = kind === 'update' ? fields.filter(field => Object.hasOwn(entry.after, field)) : fields;
    if (!shownFields.length) continue;
    const row = rowAt(records, id) ?? { entity: entry.entity, fields: { ...entry.before, ...entry.after } };
    titles.set(id, titleOf(entity, id, row));
    rows.push({ id, entity: entry.entity, kind, before, after, fields: shownFields });
  }
  return diffView(schema, { before: records, after: records }, ordered(model, rows, titles), options);
}

/** 没有任何字段变化时的说明。 */
function noChanges(): HTMLElement {
  const empty = element(
    'p',
    '没有数据变化',
    'rounded-box bg-base-200 px-4 py-6 text-center text-sm text-base-content/70'
  );
  empty.dataset['empty'] = 'true';
  return empty;
}

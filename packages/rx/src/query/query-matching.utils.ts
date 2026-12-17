import { get, isEqual } from '@aiao/utils';
import { AiaoRxError } from '../AiaoRxError.js';
import { OrderBy } from '../repository/query-options.interface.js';
import { RuleGroup } from '../repository/query.interface.js';
import { RefreshMatchRules } from '../repository/QueryManager.interface.js';
import { deterministicStringify } from '../rx-utils.js';

/**
 * 计算结果
 */
export interface NeedRefreshResult {
  /**
   * 是否需要 sql 刷新
   */
  refresh: boolean;
  /**
   * 是否可以 JS 重新计算
   */
  recalculate: boolean;
}

interface RuntimeRule {
  field: string;
  operator: string;
  value?: unknown;
  where?: RuntimeRuleGroup;
}

interface RuntimeRuleGroup {
  combinator: 'and' | 'or';
  rules: Array<RuntimeRuleGroup | RuntimeRule>;
}

const isObject = (value: unknown): value is object => typeof value === 'object' && value !== null;

/**
 * 判断是否是 RuleGroup
 *
 * @param value - 要检查的值
 * @returns 如果是 RuleGroup 则返回 true，否则返回 false
 *
 * @remarks
 * **浅层**判断：只校验本层的 `combinator` 与 `rules`，不递归进 `rules` 的元素。
 * 这一层必须校验完整——谓词断言的 `RuntimeRuleGroup` 要求 `combinator` 只取
 * `'and' | 'or'`、`rules` 是数组，谓词比断言宽的话，下游就会拿着一个类型系统
 * 说「已经验过」的值去访问不存在的成员（`whereUsesRelations` 的
 * `for (const rule of rg.rules)` 会直接抛 `TypeError`）。
 *
 * 需要连 `rules` 的每个元素一起校验的场景（`where` 来自调用方传进来的任意值，
 * 没有别处替它把关），用 `QueryTask` 里的深校验版，它以本函数为第一步。
 */
export const isRuleGroup = (value: unknown): value is RuntimeRuleGroup => {
  if (!isObject(value)) return false;
  const combinator = Reflect.get(value, 'combinator');
  return (combinator === 'and' || combinator === 'or') && Array.isArray(Reflect.get(value, 'rules'));
};

/**
 * 判断是否是 Rule
 *
 * @param value - 要检查的值
 * @returns 如果是 Rule 则返回 true，否则返回 false
 *
 * @remarks
 * 同 {@link isRuleGroup}：`RuntimeRule` 的 `field` / `operator` 都声明成 `string`，
 * 谓词就得照着校验。只看 `field` 真不真会放行 `{ field: 1 }`，
 * 而下游 `field.includes('.')`、`switch (operator)` 都按 `string` 用它。
 */
export const isRule = (value: unknown): value is RuntimeRule =>
  isObject(value) &&
  typeof Reflect.get(value, 'field') === 'string' &&
  typeof Reflect.get(value, 'operator') === 'string';

/**
 * 判断是否是 EXISTS/NOT EXISTS 规则
 * @param rule - 要检查的规则
 * @returns 如果是 EXISTS/NOT EXISTS 规则则返回 true，否则返回 false
 */
export const isExistsRule = (
  rule: RuntimeRule
): rule is RuntimeRule & { operator: 'exists' | 'notExists'; where?: RuntimeRuleGroup } =>
  rule.operator === 'exists' || rule.operator === 'notExists';

/**
 * 把一个值归一成毫秒时间戳。
 *
 * @param field - 规则字段名，只用于报错时定位
 * @param value - 待归一的值
 * @returns 毫秒时间戳
 * @throws AiaoRxError 值无法解释成一个时间点时
 *
 * @remarks
 * 日期在这套系统里有**三种在途形态**，它们会在同一次比较的两端相遇：
 *
 * - `Date`：规则值（`DateRules` 强制如此）与走过实体反序列化的缓存实体；
 * - ISO 字符串：sqlite-core 触发器用 `json_object(NEW.col)` 产出的 patch，
 *   `handle_rx_change` 原样透传，没有经过实体解码；
 * - 毫秒数：部分适配器与外部数据源直接存时间戳。
 *
 * 不归一就用 JS 原生比较的话，`Date > '2024-01-01T00:00:00Z'` 会因关系比较把两边
 * 一起 `ToNumber`（字符串得 `NaN`）而**恒为 false** —— 带日期区间 `where` 的活查询
 * 对新行既不重算也不刷新，且不留任何日志。
 *
 * 解析不出来时**抛错而不是返回 false**：那是真正的类型错配（拿布尔/对象/非日期字符串
 * 去比日期），静默返回 false 就是把 bug 变成「查不到数据」。抛出的错误由
 * `QueryManager` 按任务兜住并退回一次整查，不会波及同批其他查询。
 */
const toEpochMs = (field: string, value: unknown): number => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) return parsed;
  }
  throw new AiaoRxError(`'${field}' 的日期比较拿到无法解析成时间点的值: ${String(value)} (${typeof value})`);
};

/** 两侧任一为 `Date` 即按时间点比较（另一侧可能是 ISO 字符串或毫秒数，见 {@link toEpochMs}）。 */
const isDateComparison = (left: unknown, right: unknown): boolean => left instanceof Date || right instanceof Date;

/**
 * `in` / `notIn` 的单个候选是否与实体值相同。
 *
 * @remarks
 * 与 `=` 的日期分支同口径：两侧都非空且任一为 `Date` 时按时间点比——实体水合出来的 `Date`
 * 与规则里的 `Date` 永远不是同一个对象，引用相等会让 SQL 已命中的行在增量合并里被判出局。
 * 其余标量保持 `Array.includes` 的 SameValueZero 语义。
 */
const isSameMember = (field: string, candidate: unknown, entityValue: unknown): boolean =>
  candidate !== null && candidate !== undefined && isDateComparison(candidate, entityValue) ?
    toEpochMs(field, candidate) === toEpochMs(field, entityValue)
  : [candidate].includes(entityValue);

const compareOrderValues = (left: unknown, right: unknown): number => {
  if (left == null && right == null) return 0;
  if (left == null) return -1;
  if (right == null) return 1;
  // 排序同样要归一：两端形态不同时字符串比较会把同一时刻的两条记录排成任意顺序。
  const [a, b] =
    isDateComparison(left, right) ?
      ([toEpochMs('orderBy', left), toEpochMs('orderBy', right)] as const)
    : ([left, right] as const);
  if ((a as string) < (b as string)) return -1;
  if ((a as string) > (b as string)) return 1;
  return 0;
};

const compareRuleValues = (
  field: string,
  left: unknown,
  right: unknown,
  operator: '>' | '>=' | '<' | '<='
): boolean => {
  // 规则侧为空：SQL 三值逻辑下比较结果是 UNKNOWN，WHERE 不保留该行。
  // （实体侧为空已由 NULL_EXCLUDED_OPERATORS 提前短路，理由见那里。）
  if (right === null || right === undefined) return false;
  const pair =
    isDateComparison(left, right) ?
      ([toEpochMs(field, left), toEpochMs(field, right)] as const)
    : ([left, right] as const);
  const [a, b] = pair as readonly [string, string];
  switch (operator) {
    case '>':
      return a > b;
    case '>=':
      return a >= b;
    case '<':
      return a < b;
    case '<=':
      return a <= b;
  }
};

/**
 * SQL 三值逻辑——NULL 参与比较的结果是 UNKNOWN，WHERE 只保留结果为 TRUE 的行，
 * UNKNOWN（不管外面是否套了 NOT）一律被排除。sqlite-core/pglite/supabase 三个适配器的
 * WHERE 构造器都只发出普通的取反操作符，没有为这些算子补 `OR col IS NULL`，字段缺失时
 * SQL 侧会排除该行；但 JS 侧此前是各算子零散的 fallback 行为（Array.includes(null) 恰好
 * false、null 被模板字符串转成 "null" 字符串、null 被 Number() 强转成 0 参与比较……）
 * 意外凑出和 SQL 不一致的结果，需要统一在这里短路。
 *
 * 不包含在这个集合里的操作符：
 * - `=`：规则值为 null 时就是 IS NULL，实体侧为空恰恰应该匹配（见 `get_entity_match_rule` 的 `=` 分支）。
 * - `null`/`notNull`：本来就是判空操作符。
 * - `exists`/`notExists`：判的是关系基数而非 SQL NULL 比较，关系未加载时 notExists 必须为 true。
 */
const NULL_EXCLUDED_OPERATORS = new Set([
  '!=',
  'in',
  'notIn',
  'between',
  'notBetween',
  'contains',
  'notContains',
  'startsWith',
  'notStartsWith',
  'endsWith',
  'notEndsWith',
  '>',
  '>=',
  '<',
  '<='
]);

/**
 * 判断实体数据是否匹配规则
 * @param rule - 规则
 * @param entity - 实体数据
 * @returns 如果匹配则返回 true，否则返回 false
 */
const get_entity_match_rule = (rule: RuntimeRule, entity: object): boolean => {
  // rule.field 可能是关系穿透路径（如 'branch.activated'，见 SchemaManager.getFieldRelations），
  // 与 isEntityEffectOrderBy 的深路径取值保持一致，用 get() 而非 Reflect.get 的字面量键查找。
  const entityValue = get(entity, rule.field) as unknown;
  const { operator } = rule;

  // 空 in/notIn 集合是两种 SQL 后端都已归一化成的恒假/恒真常量（sqlite-core `build_rule`、
  // pglite `build_rule_pg` 的空数组分支），且不区分列是否为 NULL——必须在下面「非空集合下
  // 的 NULL 短路」之前判定，否则 NULL 行会被短路成 false，与两个 SQL 后端的 '1=1' 反了（RV-029）。
  if ((operator === 'in' || operator === 'notIn') && Array.isArray(rule.value) && rule.value.length === 0) {
    return operator === 'notIn';
  }

  if ((entityValue === null || entityValue === undefined) && NULL_EXCLUDED_OPERATORS.has(operator)) {
    return false;
  }

  switch (operator) {
    case 'in':
    case 'notIn': {
      // 类型守卫：这些操作符的规则一定有 value 属性，且上面已经排除了空集合
      const value = rule.value as readonly unknown[];
      const isMember = (item: unknown) => value.some(candidate => isSameMember(rule.field, candidate, item));
      // entityValue 本身是数组时（stringArray/numberArray 属性），SQL 侧用 json_each 做逐元素
      // IN 匹配（数组与候选列表有交集即命中）；不能把整个数组当一个候选值做 includes——
      // 那是拿数组引用去跟候选值做严格相等比较，结构相同的数组几乎不可能命中。
      const matches = Array.isArray(entityValue) ? entityValue.some(isMember) : isMember(entityValue);
      return operator === 'in' ? matches : !matches;
    }
    case 'between':
    case 'notBetween': {
      const value = rule.value as readonly [unknown, unknown];
      const inRange =
        compareRuleValues(rule.field, entityValue, value[0], '>=') &&
        compareRuleValues(rule.field, entityValue, value[1], '<=');
      return operator === 'between' ? inRange : !inRange;
    }
    case 'contains':
    case 'notContains': {
      const { value } = rule;
      // keyValue 列：SQL 侧把对象规则值逐键展开成 json_extract(...)/->>  做子串比较（contains 是
      // OR、notContains 是 AND，见 sqlite-core `handle_flatmap_contains`、pglite
      // `build_keyvalue_contains_pg`）。非对象值仍走通用子串路径。
      if (isObject(entityValue) && isObject(value) && !Array.isArray(entityValue) && !Array.isArray(value)) {
        // 缺失键在 SQL 侧是 json_extract/->> 取出的 NULL，三值逻辑下是 UNKNOWN——
        // 不能字符串化成字面 "undefined" 参与比较，否则 contains 会误判命中、notContains
        // 会把"不确定"当成"确定不包含"而误判匹配（RV-028）。undefined 代表 UNKNOWN：
        // 既不计入 contains 的 OR 命中，也不能满足 notContains 的 AND。
        const perKey = Object.entries(value as Record<string, unknown>)
          .filter(([, v]) => v != null)
          .map(([key, v]): boolean | undefined => {
            const entry = (entityValue as Record<string, unknown>)[key];
            return entry === null || entry === undefined ? undefined : `${entry}`.includes(`${v}`);
          });
        return operator === 'contains' ? perKey.some(r => r === true) : perKey.every(r => r === false);
      }
      const contains = `${entityValue}`.includes(`${value}`);
      return operator === 'contains' ? contains : !contains;
    }
    case 'startsWith':
    case 'notStartsWith': {
      const { value } = rule;
      const startsWith = `${entityValue}`.startsWith(`${value}`);
      return operator === 'startsWith' ? startsWith : !startsWith;
    }
    case 'endsWith':
    case 'notEndsWith': {
      const { value } = rule;
      const endsWith = `${entityValue}`.endsWith(`${value}`);
      return operator === 'endsWith' ? endsWith : !endsWith;
    }
    case '=':
    case '!=': {
      const { value } = rule;
      // 规则值为 null 时 SQL 侧发的是 IS NULL / IS NOT NULL，而 json_extract / ->> 对缺失的
      // JSON 键取出的同样是 NULL：实体侧 undefined 与 null 一并算空，与 null / notNull 操作符同口径。
      // （`!=` 的实体侧为空已由 NULL_EXCLUDED_OPERATORS 短路。）
      if (value === null) {
        const isNull = entityValue === null || entityValue === undefined;
        return operator === '=' ? isNull : !isNull;
      }
      // 两侧都非空且任一为 Date 时按时间点比：`isEqual(Date, '2024-01-01T00:00:00Z')` 恒为 false，
      // 触发器透传的 ISO 字符串 patch 会因此永远匹配不上日期等值规则。
      // 有一侧为空时保留 isEqual：空值转不成时间点，SQL 里与它比较也恒不成立。
      const comparable =
        value !== undefined &&
        entityValue !== null &&
        entityValue !== undefined &&
        isDateComparison(value, entityValue);
      const equal =
        comparable ? toEpochMs(rule.field, value) === toEpochMs(rule.field, entityValue) : isEqual(value, entityValue);
      return operator === '=' ? equal : !equal;
    }
    case '>':
    case '>=':
    case '<':
    case '<=': {
      return compareRuleValues(rule.field, entityValue, rule.value, operator);
    }
    case 'exists':
    case 'notExists': {
      // EXISTS/NOT EXISTS 需要访问关系数据
      // 在 JS 增量计算中，如果关系数据已加载到 entityValue 中
      // 则可以检查是否存在匹配的关联实体

      // 获取子查询的 where 条件
      const subWhere = isExistsRule(rule) ? rule.where : undefined;

      if (Array.isArray(entityValue)) {
        // ONE_TO_MANY 或 MANY_TO_MANY: entityValue 是数组
        let matchingEntities = entityValue;

        // 如果有 where 条件，过滤关联实体
        if (subWhere) {
          matchingEntities = entityValue.filter(
            relatedEntity => isObject(relatedEntity) && is_entity_match_rule_group_or_rule(subWhere, relatedEntity)
          );
        }

        const hasMatch = matchingEntities.length > 0;
        return operator === 'exists' ? hasMatch : !hasMatch;
      } else if (entityValue !== null && entityValue !== undefined) {
        // MANY_TO_ONE 或 ONE_TO_ONE: entityValue 是单个对象

        // 如果有 where 条件，检查关联实体是否匹配
        if (subWhere) {
          const matches = is_entity_match_rule_group_or_rule(subWhere, entityValue as object);
          return operator === 'exists' ? matches : !matches;
        }

        return operator === 'exists';
      } else {
        // 关系未加载或为 null
        return operator === 'notExists';
      }
    }
    case 'null':
    case 'notNull': {
      // null/notNull 是 RuleOperatorNullable 的合法操作符（query.interface.ts），
      // 与 EXISTS 分支一致地把 null 与 undefined 都视作"空"
      const isNull = entityValue === null || entityValue === undefined;
      return operator === 'null' ? isNull : !isNull;
    }
    default:
      throw new AiaoRxError(`Unknown operator: ${operator}`);
  }
};

/**
 * 判断实体数据是否匹配规则
 *
 * @throws AiaoRxError 走到既不是规则也不是规则组的条件时
 */
const is_entity_match_rule_group_or_rule = (ruleOrRuleGroup: unknown, entity: object): boolean => {
  if (isRuleGroup(ruleOrRuleGroup)) {
    const { combinator, rules } = ruleOrRuleGroup;
    if (combinator === 'and') {
      return rules.every(rule => is_entity_match_rule_group_or_rule(rule, entity));
    } else {
      // sqlite-core/pglite/supabase 三个 SQL 适配器对空 rules 数组一律当"无过滤条件"
      // 处理（省略 WHERE 子句，匹配全部行），不区分 and/or。JS 侧空 and 组用 Array.every 的
      // 空数组语义恰好也是 true，与 SQL 一致；但空 or 组用 Array.some 的空数组语义是 false
      // （不匹配任何实体），和 SQL 的"匹配全部"正好相反，必须显式对齐。
      if (rules.length === 0) return true;
      return rules.some(rule => is_entity_match_rule_group_or_rule(rule, entity));
    }
  }
  if (isRule(ruleOrRuleGroup)) return get_entity_match_rule(ruleOrRuleGroup, entity);
  // 大写的 'AND' / 'OR' 能过 sqlite-core / PGlite 的 SQL 翻译，这里只认类型声明的小写。
  // 不拦就落到 get() 的路径解析，抛一个指不到条件的 TypeError
  throw new AiaoRxError(
    `where 里有认不出的条件（规则要有字符串 field 与 operator，规则组的 combinator 只认 'and' / 'or'）: ${deterministicStringify(ruleOrRuleGroup)}`
  );
};

/**
 * 判断实体是否匹配规则组
 *
 * @remarks
 * 与 SQL 侧 `WHERE` 求值同一套语义（空 `and` 组匹配全部、空 `or` 组同样匹配全部），
 * 因此可以用它在内存里复算适配器本应下推给 SQL 的过滤条件。
 *
 * @param entity - 待判定的实体；`null` / `undefined`（INSERT 的 inversePatch、DELETE 的 patch）一律不匹配
 * @param ruleGroup - 规则组
 * @returns 命中返回 `true`
 * @throws AiaoRxError 求值走到认不出的条件时（如大写组合子），错误里带该条件的原文；短路跳过的不报
 */
export const isEntityMatchWhere = <T>(entity: object | null | undefined, ruleGroup: RuleGroup<T>): boolean => {
  // INSERT 的 inversePatch 和 DELETE 的 patch 都是 null
  // null 不匹配任何 where 条件（因为实体不存在）
  if (entity === null || entity === undefined) {
    return false;
  }
  return is_entity_match_rule_group_or_rule(ruleGroup, entity);
};

/**
 * 判断实体是否有可能在排序后的结果中
 * @param entities 排序后的结果
 * @param entity 需要判断的实体
 * @param orderBy 排序
 * @returns
 */
const _is_entity_effect_order_by = <T>(entity: T, result: T[], orderBy: OrderBy<string>): undefined | boolean => {
  const { field, sort } = orderBy;
  const entityValue = get(entity, field);
  const direction = sort === 'asc' ? 1 : -1;
  let everyStrictlyBeyond = true;
  for (const item of result) {
    const comparison = compareOrderValues(entityValue, get(item, field)) * direction;
    if (comparison < 0) return true;
    if (comparison === 0) everyStrictlyBeyond = false;
  }
  return everyStrictlyBeyond ? false : undefined;
};

/**
 * 判断 entity 是否影响排序后的结果中
 * @param entities 排序后的结果
 * @param entity 需要判断的实体
 * @param orderByArray 排序数组
 * @returns 是否影响；判定不出来时返回 `true`（宁可多刷一次，不可漏刷）
 *
 * @remarks
 * 逐个排序键收敛：某个键判不出来（与结果集中的行并列）就把结果集裁到并列的那些行，
 * 再看下一个键。所有键都并列时位置无法确定 —— 新实体可能落在结果集中间任意位置，
 * 必须按「影响」处理。这里返回 `undefined` 会被调用方的 `.some(...)` 当成 `false`，
 * 查询不刷新，新建实体永远不出现在结果里。
 */
export const isEntityEffectOrderBy = <T extends object>(
  entity: object | null | undefined,
  result: T[],
  orderByArray: OrderBy<string>[]
): boolean => {
  if (!orderByArray || orderByArray.length === 0 || result.length === 0 || !entity) return true;
  for (let i = 0; i < orderByArray.length; i++) {
    const order_by = orderByArray[i];
    const is_effect = _is_entity_effect_order_by(entity, result, order_by);
    if (is_effect === undefined) {
      // 如果无法判断则继续看下面一个排序是否有影响。
      // 收窄并列集必须用与并列判定同一个**按值**的 comparator：用 `===` 是对象引用比较，
      // 两个表示同一时刻的不同 Date 对象会被判成不并列，并列集被清空，
      // 第二排序键从此不再参与判定（`createdAt asc, id asc` 下同时刻更小 id 的新行
      // 会被判成「无影响」，当前页不刷新）
      const { field } = order_by;
      const entityValue = get(entity, field);
      result = result.filter(e => compareOrderValues(get(e, field), entityValue) === 0);
    } else {
      return is_effect;
    }
  }
  return true;
};

/**
 * 判断一次更新是否真的改动了排序键。
 *
 * @param before - 更新前的完整实体
 * @param after - 更新后的完整实体
 * @param orderByArray - 排序字段与方向
 * @returns 任一排序键的值发生变化时返回 `true`；任一侧缺失时返回 `true`（宁可多刷一次，不可漏刷）
 *
 * @remarks
 * 与 {@link isEntityEffectOrderBy} 配对使用：后者只回答「这个位置会不会落进当前页」，
 * 分不清「本来就在那个位置」和「刚挪过去」。增量合并只有在排序键**真的变了**时才需要
 * 重新取页，否则一次无关字段的更新会把整页 SQL 白跑一遍。
 *
 * 取值走 lodash 路径语义（与 {@link calculateOrderBy} 一致），比较复用排序同一套归一化
 * 比较器，因此表示同一时刻的 `Date` 与 ISO 字符串不会被判成「变了」。
 */
export const isOrderByValueChanged = (
  before: object | null | undefined,
  after: object | null | undefined,
  orderByArray: OrderBy<string>[]
): boolean => {
  if (!before || !after) return true;
  return orderByArray.some(({ field }) => compareOrderValues(get(before, field), get(after, field)) !== 0);
};

/**
 * 按 `orderBy` 给一批结果排序。
 *
 * @param result - 待排序的结果，**不就地修改**，返回新数组
 * @param orderBy - 排序字段与方向，按数组顺序逐级比较
 * @returns 排好序的新数组
 *
 * @remarks
 * 与 {@link isEntityMatchWhere} 成对：前者判「这一行算不算命中」，本函数判「命中的这批怎么排」。
 * 增量合并（`query/merge_*.ts`）用它把新到的行插到正确位置，插件侧模拟仓库时也必须用它，
 * 否则模拟出来的顺序与真实查询不一致，测试就守不住真正的行为。
 *
 * 字段取值走 lodash 的路径语义，因此 `'author.name'` 这样的嵌套字段可直接作为排序键。
 */
export const calculateOrderBy = <T>(result: T[], orderBy: OrderBy<string>[]) =>
  result.slice().sort((a, b) => {
    for (const { field, sort } of orderBy) {
      const direction = sort === 'asc' ? 1 : -1;
      const comparison = compareOrderValues(get(a, field), get(b, field)) * direction;
      if (comparison !== 0) return comparison;
    }
    return 0;
  });

export const runMatches = (
  matches: { [key: string]: () => boolean },
  refresh_rules: RefreshMatchRules,
  recalculate_rules: RefreshMatchRules
): NeedRefreshResult => {
  // 判断是否需要 JS 重新计算
  const need_recalculate = run_matches(matches, recalculate_rules);
  // 判断是否需要 sql 刷新
  const need_refresh = need_recalculate === false && run_matches(matches, refresh_rules);

  return {
    refresh: need_refresh,
    recalculate: need_recalculate
  };
};

const run_matches = (matches: { [key: string]: () => boolean }, rules: RefreshMatchRules) =>
  rules.some(r => r.every(rule => matches[rule]()));

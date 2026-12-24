import { Button } from '@ui-sdk/react/button';
import { useModelI18n } from '../../i18n.js';
/**
 * @fileoverview Query Builder 主组件（Angular `QueryBuilderComponent` 的 React 移植）。
 *
 * 语义与 Angular 侧一致：提供可视化的查询条件构建界面（字段选择 / 操作符 / 值输入、
 * AND/OR 组合、拖拽重排、最大 5 层嵌套、实时验证），`fields` 优先于 `schema`，
 * `initialQuery` 仅在引用变化时加载（用户修改不覆盖），Escape 在有规则时清空。
 * 查询状态与动作来自 headless 的 `QueryBuilderController`（与自定义展示同一个控制器）：挂载创建、卸载释放
 * （对应 Angular constructor + ngOnDestroy）；`<Activity>` 隐藏再显示、StrictMode 双挂载断开 effect 后重连时，
 * 新控制器从当前查询快照起步。
 *
 * @module query-builder/query-builder
 */
import {
  createQueryBuilderController,
  defaultQueryRule,
  structuralEqual,
  type FieldMetadata,
  type QueryBuilderController,
  type QueryBuilderControllerOptions,
  type QueryBuilderRuleGroup,
  type RuleGroup,
  type SchemaInfo,
  type UIRule,
  type ValidationResult
} from '@aiao/rx-model';
import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { QueryDragDropHandler, QueryGroup, type UIRuleGroup } from '../query-group/query-group';

/** 未传 fields / schema 时的空字段列表：引用稳定，不随每次渲染换新、反复触发字段同步 */
const EMPTY_FIELDS: FieldMetadata[] = [];

/**
 * AiaoRx 查询输出格式。
 */
export interface AiaoRxQueryOutput<T> {
  combinator: 'and' | 'or';
  rules: Array<AiaoRxQueryOutput<T> | { field: keyof T & string; operator: string; value: unknown }>;
}

/** {@link QueryBuilder} 的 props。 */
export interface QueryBuilderProps<T extends object = Record<string, unknown>> {
  /** Schema 信息，包含字段定义。 */
  schema?: SchemaInfo;
  /** 字段列表（直接传入，优先于 schema）。 */
  fields?: FieldMetadata[];
  /** 初始查询条件（可选）。 */
  initialQuery?: AiaoRxQueryOutput<T>;
  /** 最大嵌套层级，缺省 `5`。 */
  maxDepth?: number;
  /** 内容区域最大高度（超出后滚动），支持任意 CSS 长度值，如 `'400px'`、`'50vh'`，缺省 `'80vh'`。 */
  height?: string;
  /** 是否开启拖拽排序功能，缺省 `true`。 */
  enableDrag?: boolean;
  /** 是否开启分组展开/收起功能，缺省 `true`。 */
  enableCollapse?: boolean;
  /**
   * 平铺条件：只用「且」连接、不分组；载入的条件带「或」或分组、同一字段的同一操作符重复时校验不通过，缺省 `false`。
   * 用于服务端以具名参数接收条件的场合，保证给出的条件都表达得出来。
   */
  flat?: boolean;
  /** 查询条件变更事件。 */
  onQueryChange?: (query: AiaoRxQueryOutput<T>) => void;
  /** 验证状态变更事件。 */
  onValidationChange?: (result: ValidationResult) => void;
}

/**
 * 新控制器的查询起点：宿主新给的 initialQuery 优先；否则沿用上一个控制器留下的查询快照（保留规则 id，界面不重建）；
 * 都没有时为空查询。
 */
function controllerStartingPoint<T>(
  replacedQuery: AiaoRxQueryOutput<T> | undefined,
  snapshot: QueryBuilderRuleGroup<T> | undefined
): Pick<QueryBuilderControllerOptions<T>, 'initialQuery' | 'initialState'> {
  if (replacedQuery !== undefined) return { initialQuery: replacedQuery as unknown as RuleGroup<T> };
  return snapshot ? { initialState: { rootGroup: snapshot } } : {};
}

/**
 * Query Builder 主组件。
 */
/** 分组里的条件数（含子分组）。 */
function countRules(group: UIRuleGroup): number {
  return group.rules.reduce((total, item) => total + ('rules' in item ? countRules(item as UIRuleGroup) : 1), 0);
}

export function QueryBuilder<T extends object = Record<string, unknown>>({
  schema,
  fields = EMPTY_FIELDS,
  initialQuery,
  maxDepth = 5,
  height = '80vh',
  enableDrag = true,
  enableCollapse = true,
  flat = false,
  onQueryChange,
  onValidationChange
}: QueryBuilderProps<T>): JSX.Element {
  const { t, runtime: modelI18n } = useModelI18n();

  const controllerRef = useRef<QueryBuilderController<T> | null>(null);
  /** 最近一次载入控制器的 initialQuery 引用：引用没换即宿主没有主动替换，用户的编辑不被它覆盖 */
  const lastAppliedInitialQueryRef = useRef<unknown>(undefined);
  /**
   * 当前查询快照（控制器最近一次发布的根规则组）。Activity 隐藏 / StrictMode 模拟卸载会断开 effect、释放控制器，
   * 组件 state 与 ref 却保留；重连时新控制器从这份快照起步，用户尚未回写给宿主的编辑才不会丢
   */
  const rootGroupRef = useRef<QueryBuilderRuleGroup<T> | undefined>(undefined);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const onQueryChangeRef = useRef(onQueryChange);
  const onValidationChangeRef = useRef(onValidationChange);
  const [rootGroup, setRootGroup] = useState<UIRuleGroup | undefined>(undefined);
  const [validation, setValidation] = useState<ValidationResult | undefined>(undefined);
  // 拖拽状态管理器：挂载期创建一次（moveItem 实现由控制器就绪后的 effect 绑定）
  const [dragDropHandler] = useState(() => new QueryDragDropHandler());

  useEffect(() => {
    onQueryChangeRef.current = onQueryChange;
  }, [onQueryChange]);

  useEffect(() => {
    onValidationChangeRef.current = onValidationChange;
  }, [onValidationChange]);

  // 计算后的字段列表（fields 优先于 schema）
  const fieldsComputed = useMemo(
    () => (fields.length > 0 ? fields : (schema?.fields ?? EMPTY_FIELDS)),
    [fields, schema]
  );

  // 控制器生命周期（挂载创建 / 卸载释放，对应 Angular constructor + ngOnDestroy）。
  // Activity 隐藏再显示、StrictMode 双挂载会断开后重连：宿主换了 initialQuery（引用变化，含首次挂载）就从它起步，
  // 否则从查询快照起步；从快照起步时控制器的初始状态就是界面与宿主已持有的那份查询，不再通知，重连不对外发临时空查询
  useEffect(() => {
    const replacesQuery = initialQuery !== undefined && initialQuery !== lastAppliedInitialQueryRef.current;
    if (replacesQuery) lastAppliedInitialQueryRef.current = initialQuery;
    const controller = createQueryBuilderController<T>({
      i18n: modelI18n,
      config: { maxNestingLevel: maxDepth },
      fields: fieldsComputed,
      ...controllerStartingPoint(replacesQuery ? initialQuery : undefined, rootGroupRef.current)
    });
    controllerRef.current = controller;
    controller.setFlat(flat);

    // 拖拽 moveItem 实现绑定到控制器（控制器实例 effect 期才就绪）
    dragDropHandler.setMoveItemFn((itemId, targetGroupId, targetIndex) => {
      controller.moveItem(itemId, targetGroupId, targetIndex);
    });

    const applyGroup = (group: QueryBuilderRuleGroup<T>): void => {
      rootGroupRef.current = group;
      setRootGroup(group as unknown as UIRuleGroup);
      onQueryChangeRef.current?.(controller.toAiaoRxQuery() as unknown as AiaoRxQueryOutput<T>);
    };
    const applyValidation = (result: ValidationResult): void => {
      setValidation(result);
      onValidationChangeRef.current?.(result);
    };
    // 订阅不回放当前状态，先按快照应用一次；快照里的根规则组与上次持有的相同（从快照起步）时不再通知
    const initial = controller.snapshot;
    if (!structuralEqual(initial.state.rootGroup, rootGroupRef.current)) applyGroup(initial.state.rootGroup);
    applyValidation(initial.validation);
    const unsubscribe = controller.subscribe((snapshot, event) => {
      if (event.type === 'stateChanged') applyGroup(snapshot.state.rootGroup);
      else if (event.type === 'validationChanged') applyValidation(snapshot.validation);
    });

    return () => {
      unsubscribe();
      controller.dispose();
      controllerRef.current = null;
      // 不复位 lastAppliedInitialQueryRef：重连时据它区分「宿主替换了 initialQuery」与「沿用快照里的用户编辑」
    };
    // 控制器只在挂载 / 重连时创建：maxDepth、initialQuery、字段、flat 在创建时读取（Angular 侧 constructor 同语义），
    // 之后的 initialQuery / 字段 / flat 变化由下方 effect 同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dragDropHandler, modelI18n]);

  // 字段变化同步到控制器（Angular 侧 effect 同语义）：空列表同样同步——字段被撤下后，
  // 既有规则要立即按「字段不存在」校验，不能让控制器留着界面上已经选不到的旧字段
  useEffect(() => {
    controllerRef.current?.setFields(fieldsComputed);
  }, [fieldsComputed]);

  useEffect(() => {
    controllerRef.current?.setFlat(flat);
  }, [flat]);

  // 初始查询加载（引用变化时重新加载；用户修改不改变 initialQuery 引用故不会覆盖）
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (initialQuery !== undefined && initialQuery !== lastAppliedInitialQueryRef.current) {
      lastAppliedInitialQueryRef.current = initialQuery;
      controller.fromAiaoRxQuery(initialQuery as unknown as RuleGroup<T>);
    }
  }, [initialQuery]);

  const hasRules = !!rootGroup && rootGroup.rules.length > 0;
  /** 条件数（含子分组里的条件），显示在标题栏。 */
  const ruleCount = rootGroup ? countRules(rootGroup) : 0;

  /** 新增的条件 / 分组：滚到可见处并聚焦它的第一个选择器（加在子分组里时不一定在底部）。 */
  const revealItem = (id: string | undefined): void => {
    if (!id) return;
    setTimeout(() => {
      const item = scrollContainerRef.current?.querySelector<HTMLElement>(`[data-rx-query-item="${id}"]`);
      if (!item) return;
      item.scrollIntoView?.({ block: 'nearest' });
      (item.querySelector<HTMLElement>('[data-rx-query-picker]') ?? item.querySelector<HTMLElement>('button'))?.focus();
    }, 0);
  };

  /** 添加第一个规则。 */
  const addFirstRule = (): void => {
    const firstField = fieldsComputed[0];
    if (firstField) revealItem(controllerRef.current?.addRule(undefined, defaultQueryRule(firstField)));
  };

  /** 清空所有规则。 */
  const clearAll = (): void => {
    controllerRef.current?.clear();
  };

  const onAddRule = (event: { parentId: string; rule: Omit<UIRule, 'id'> }): void => {
    revealItem(controllerRef.current?.addRule(event.parentId, event.rule));
  };

  const onAddGroup = (parentId: string): void => {
    revealItem(controllerRef.current?.addGroup(parentId));
  };

  const onRemoveItem = (id: string): void => {
    controllerRef.current?.remove(id);
  };

  const onUpdateRule = (event: { id: string; updates: Partial<UIRule> }): void => {
    controllerRef.current?.updateRule(event.id, event.updates);
  };

  const onUpdateCombinator = (event: { id: string; combinator: 'and' | 'or' }): void => {
    controllerRef.current?.updateGroupCombinator(event.id, event.combinator);
  };

  return (
    <div
      className='rx-query-builder bg-base-100 flex min-h-0 flex-1 flex-col'
      aria-label={t('text.56a9f5c541')}
      role='search'
      style={{ maxHeight: height }}
      tabIndex={0}
    >
      {/* 标题栏不随条件滚动：标题、条件数与「清空」始终在顶部 */}
      <div className='mb-2 flex shrink-0 items-center justify-between gap-2' data-rx-query-header>
        <h3 className='flex items-center gap-2 text-base' id='query-builder-title'>
          {t('text.648fdced03')}
          {hasRules && (
            <span
              className='badge badge-ghost badge-sm'
              aria-label={t('filter.ruleCount', { count: ruleCount })}
              data-rx-rule-count
            >
              {ruleCount}
            </span>
          )}
        </h3>
        <div className='flex gap-2' aria-label={t('text.7ed37bf1ef')} role='toolbar'>
          {hasRules && (
            <Button
              className='btn btn-ghost btn-sm'
              onClick={clearAll}
              onKeyDown={event => {
                if (event.key === 'Enter') clearAll();
              }}
              aria-label={t('text.d5766fc7e7')}
              title={t('text.aa3624ed89')}
              type='button'
            >
              {t('text.1ef3de06b3')}
            </Button>
          )}
        </div>
      </div>

      {/* 只滚条件区 */}
      <div className='min-h-0 flex-1 overflow-y-auto overscroll-contain' ref={scrollContainerRef} data-rx-query-scroll>
        {!hasRules ?
          <div className='text-base-content/60 min-w-md py-8 text-center' aria-live='polite' role='status'>
            <div className='mb-2 flex justify-center' aria-hidden='true'>
              <svg
                className='size-12 opacity-40'
                fill='none'
                stroke='currentColor'
                strokeLinecap='round'
                strokeLinejoin='round'
                strokeWidth='2'
                viewBox='0 0 24 24'
              >
                <circle cx='11' cy='11' r='8' />
                <path d='m21 21-4.3-4.3' />
              </svg>
            </div>
            <p className='mb-4'>{t('text.d9f64a68c4')}</p>
            <Button className='btn btn-sm' onClick={addFirstRule} aria-label={t('text.25ed2ab519')} type='button'>
              {t('text.25ed2ab519')}
            </Button>
          </div>
        : <QueryGroup
            allowCollapse={enableCollapse && !flat}
            depth={0}
            dragDropHandler={enableDrag && !flat ? dragDropHandler : undefined}
            errors={validation?.errors ?? []}
            fields={fieldsComputed}
            flat={flat}
            group={rootGroup!}
            maxDepth={maxDepth}
            onAddGroup={onAddGroup}
            onAddRule={onAddRule}
            onRemoveItem={onRemoveItem}
            onUpdateCombinator={onUpdateCombinator}
            onUpdateRule={onUpdateRule}
          />
        }
      </div>
    </div>
  );
}

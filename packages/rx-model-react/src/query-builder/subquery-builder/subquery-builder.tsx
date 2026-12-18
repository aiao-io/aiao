import { Button } from '@ui-sdk/react/button';
import { useModelI18n } from '../../i18n.js';
/**
 * @fileoverview 子查询构建器组件（Angular `SubqueryBuilderComponent` 的 React 移植）。
 *
 * 用于 EXISTS / NOT EXISTS 操作符的嵌套查询条件：添加子条件、嵌套规则组、清空子条件。
 * `initialQuery` 只应用一次（用户修改后不被重置）；没有规则时输出 `undefined`
 * （Angular 侧 queryChange 同语义）。挂载时 queryChange、validationChange 各只发一次，
 * 值是载入 `initialQuery` 之后的查询与校验结果（Angular / Vue 同口径）。
 *
 * @module query-builder/subquery-builder
 */
import {
  createQueryBuilderController,
  defaultQueryRule,
  type FieldMetadata,
  type QueryBuilderController,
  type QueryBuilderRuleGroup,
  type RuleGroup,
  type UIRule,
  type ValidationResult
} from '@aiao/rx-model';
import { useEffect, useRef, useState, type JSX } from 'react';
import { QueryGroup, type UIRuleGroup } from '../query-group/query-group';
import './subquery-builder.css';

/** {@link SubqueryBuilder} 的 props。 */
export interface SubqueryBuilderProps {
  /** 字段列表。 */
  fields: FieldMetadata[];
  /** 初始查询（只应用一次）。 */
  initialQuery?: QueryBuilderRuleGroup<Record<string, unknown>>;
  /** 最大嵌套层级，缺省 `3`。 */
  maxDepth?: number;
  /** 查询变更事件（无规则时输出 undefined）。 */
  onQueryChange?: (query: { combinator: 'and' | 'or'; rules: unknown[] } | undefined) => void;
  /** 验证状态变更事件。 */
  onValidationChange?: (result: ValidationResult) => void;
}

/**
 * 子查询构建器组件：EXISTS / NOT EXISTS 的嵌套查询条件。
 */
export function SubqueryBuilder({
  fields,
  initialQuery,
  maxDepth = 3,
  onQueryChange,
  onValidationChange
}: SubqueryBuilderProps): JSX.Element {
  const { t, runtime: modelI18n } = useModelI18n();

  const controllerRef = useRef<QueryBuilderController<Record<string, unknown>> | null>(null);
  const initialQueryAppliedRef = useRef(false);
  const onQueryChangeRef = useRef(onQueryChange);
  const onValidationChangeRef = useRef(onValidationChange);
  const [rootGroup, setRootGroup] = useState<UIRuleGroup | undefined>(undefined);
  const [validation, setValidation] = useState<ValidationResult | undefined>(undefined);

  useEffect(() => {
    onQueryChangeRef.current = onQueryChange;
  }, [onQueryChange]);

  useEffect(() => {
    onValidationChangeRef.current = onValidationChange;
  }, [onValidationChange]);

  // 控制器生命周期（挂载创建 / 卸载释放，对应 Angular constructor + ngOnDestroy）。
  // 字段与 initialQuery 在创建时就交给控制器（QueryBuilder 同做法）：创建后的快照就是载入之后的查询与校验结果，
  // 挂载只发一次最终值，不先发临时的空查询（undefined）与临时合法。StrictMode 双挂载 / Activity 重显
  // 重建控制器时同样在创建时载入
  useEffect(() => {
    const controller = createQueryBuilderController<Record<string, unknown>>({
      i18n: modelI18n,
      config: { maxNestingLevel: maxDepth },
      fields,
      initialQuery: initialQuery as unknown as RuleGroup<Record<string, unknown>> | undefined
    });
    controllerRef.current = controller;
    // 「只应用一次」针对这个控制器：创建时已载入，下方 effect 不再重复应用
    initialQueryAppliedRef.current = initialQuery !== undefined;

    const applyGroup = (group: QueryBuilderRuleGroup<Record<string, unknown>>): void => {
      setRootGroup(group as unknown as UIRuleGroup);
      const query = controller.toAiaoRxQuery();
      // 没有规则时返回 undefined 而不是空的 RuleGroup
      onQueryChangeRef.current?.(!query.rules || query.rules.length === 0 ? undefined : query);
    };
    const applyValidation = (result: ValidationResult): void => {
      setValidation(result);
      onValidationChangeRef.current?.(result);
    };
    // 订阅不回放当前状态，先按快照应用一次
    const initial = controller.snapshot;
    applyGroup(initial.state.rootGroup);
    applyValidation(initial.validation);
    const unsubscribe = controller.subscribe((snapshot, event) => {
      if (event.type === 'stateChanged') applyGroup(snapshot.state.rootGroup);
      else if (event.type === 'validationChanged') applyValidation(snapshot.validation);
    });

    return () => {
      unsubscribe();
      controller.dispose();
      controllerRef.current = null;
    };
    // 控制器只在挂载 / 重连时创建：maxDepth、字段、initialQuery 在创建时读取（Angular 侧 constructor 同语义），
    // 之后的变化由下方 effect 同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelI18n]);

  // 字段变化同步到控制器（Angular 侧 effect 同语义）：空列表同样同步，字段被撤下后既有子规则立即按「字段不存在」校验
  useEffect(() => {
    controllerRef.current?.setFields(fields);
  }, [fields]);

  // 初始查询只应用一次（Angular 侧 effect 同语义）
  useEffect(() => {
    const controller = controllerRef.current;
    if (controller && !initialQueryAppliedRef.current && initialQuery) {
      initialQueryAppliedRef.current = true;
      controller.fromAiaoRxQuery(initialQuery);
    }
  }, [initialQuery]);

  // maxDepth 同步到控制器（Angular 侧 effect 同语义）
  useEffect(() => {
    controllerRef.current?.setMaxNestingLevel(maxDepth);
  }, [maxDepth]);

  const hasRules = !!rootGroup && rootGroup.rules.length > 0;

  /** 添加第一条规则。 */
  const handleAddFirstRule = (): void => {
    const firstField = fields[0];
    if (firstField) controllerRef.current?.addRule(undefined, defaultQueryRule(firstField));
  };

  /** 清空所有规则。 */
  const handleClear = (): void => {
    controllerRef.current?.clear();
  };

  const onAddRule = (event: { parentId: string; rule: Omit<UIRule, 'id'> }): void => {
    controllerRef.current?.addRule(event.parentId, event.rule);
  };

  const onAddGroup = (parentId: string): void => {
    controllerRef.current?.addGroup(parentId);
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
    <div className='rx-subquery-builder subquery-builder border-base-300 bg-base-200/50 border-l-2 p-2'>
      {!hasRules ?
        <div className='text-base-content/60 flex items-center gap-2'>
          <Button className='btn btn-ghost btn-xs' onClick={handleAddFirstRule} type='button'>
            {t('text.cb29450db8')}
          </Button>
          <span className='text-xs opacity-50'>{t('text.3d5c3c3dba')}</span>
        </div>
      : <>
          <QueryGroup
            depth={0}
            fields={fields}
            group={rootGroup!}
            maxDepth={maxDepth}
            errors={validation?.errors ?? []}
            onAddGroup={onAddGroup}
            onAddRule={onAddRule}
            onRemoveItem={onRemoveItem}
            onUpdateCombinator={onUpdateCombinator}
            onUpdateRule={onUpdateRule}
          />
          <div className='mt-2 flex justify-end'>
            <Button className='btn btn-ghost btn-xs text-error' onClick={handleClear} type='button'>
              {t('text.1ef3de06b3')}
            </Button>
          </div>
        </>
      }
    </div>
  );
}

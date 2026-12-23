import { EntityList } from '@aiao/rx-model-react';
import { useAiaoRx } from '@aiao/rx-react';
import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { parseEntityListMode } from './entity-list-mode';
import { findGrantDemoTarget } from './grant-demo';
import { GrantDemoPanel } from './grant-demo-panel';

/** 列表固定查询的结构（与 `EntityList` 的 `fixedQuery` 输入一致） */
type FixedQuery = { combinator: 'and' | 'or'; rules: unknown[] };

/**
 * rx-model 实体列表页（`/entities/:namespace/:name` 子路由）：按 namespace + name 定位实体元数据，
 * 提供无限滚动、行内编辑、撤销/重做与筛选。
 *
 * 「查看」行 → 组件内置打开 edit 详情对话框（关系 Tab 内同理可无限下钻，editChain 防环）；
 * `/entities/:namespace/:name/:entityId` 路由是深链编辑入口。
 *
 * 可选查询参数 `fixedQuery`（`FixedQuery` 的 JSON）作为列表的固定查询，例如钉住分组排序实体的一组后
 * 才能拖拽排序（US-028 阶段 B，三端 e2e 经它进入）。
 *
 * 可选查询参数 `mode=select` 让列表进入选择模式，确认后在列表上方列出所选实体的 id
 * （US-403 AC#14，三端 e2e 经它核对勾选跨筛选保留）。
 *
 * 演示实体 `TenantNote`（声明了 `access.scope`）的列表上方出授权快照演示面板（US-029）。
 */
export default function EntityListPage(): React.JSX.Element {
  // 注入 AiaoRx 以初始化本地数据库（首次查询经适配器 ready() 自动 connect）
  const rx = useAiaoRx();

  const { namespace = '', name = '' } = useParams();
  const [searchParams] = useSearchParams();
  const rawFixedQuery = searchParams.get('fixedQuery');
  const fixedQuery = useMemo(
    () => (rawFixedQuery === null ? undefined : (JSON.parse(rawFixedQuery) as FixedQuery)),
    [rawFixedQuery]
  );
  const mode = parseEntityListMode(searchParams.get('mode'));
  /** 选择模式下最近一次确认的实体 id（逗号分隔），未确认时为 `null` */
  const [selectionResult, setSelectionResult] = useState<string | null>(null);
  const grantDemo = useMemo(() => findGrantDemoTarget(rx.config.entities, namespace, name), [rx, namespace, name]);

  return (
    <div className='page-host bg-base-100 flex h-full flex-col'>
      {grantDemo && <GrantDemoPanel target={grantDemo} />}
      {selectionResult !== null && (
        <output className='px-4 py-2 text-sm' data-testid='entity-selection-result'>
          {selectionResult}
        </output>
      )}
      <div className='min-h-0 flex-1'>
        <EntityList
          fixedQuery={fixedQuery}
          mode={mode}
          name={name}
          namespace={namespace}
          onSelectionConfirmed={entities => setSelectionResult(entities.map(entity => entity.id).join(', '))}
        />
      </div>
    </div>
  );
}

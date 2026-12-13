import type { EntityType } from '@aiao/rxdb';
import { useI18n } from '@aiao/rxdb-i18n-react';
import type { RelationFieldActionContext } from '@aiao/rxdb-model';
import { EntityList } from '@aiao/rxdb-model-react';
import { useCount, useRxDB } from '@aiao/rxdb-react';
import {
  locationGrants,
  recordFilterParam,
  recordListOf,
  reportSpaceUnsaved,
  roleLabel,
  shellLocation,
  showAllSearch,
  spaceEmptyState,
  spaceFeatureState,
  type ShellLocation
} from '@rxdb-admin-template/collaboration/auth';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { findWorkbenchEntity } from '../entities/entity-registry';
import { AssetCategoryCreate } from './asset-category-create';

const renderAssetCategoryAction = ({ field, select }: RelationFieldActionContext) =>
  field.field === 'categoryId' ? <AssetCategoryCreate select={select} /> : null;

/** 位置信号的订阅：模块级固定引用，`useSyncExternalStore` 才不会在每次渲染之后退订再重订。 */
const subscribeShellLocation = (listener: () => void): (() => void) => shellLocation.subscribe(listener);

/** 不带条件的计数：因筛选而没有结果时不算空。 */
const ALL_RECORDS = { where: { combinator: 'and' as const, rules: [] } };

/** 只读成员看到可由谁添加记录，编辑者使用列表内的空态。 */
function ReadonlyEmptyState({ entity, here }: { readonly entity: EntityType; readonly here: ShellLocation }) {
  const { t } = useI18n();
  const count = useCount(entity, ALL_RECORDS);
  const empty = spaceEmptyState(here, count.hasValue ? count.value : null);
  if (!empty || empty.canAdd) return null;
  return (
    <div
      className='alert alert-soft mx-4 mt-2 flex flex-wrap items-center text-sm'
      role='status'
      data-testid='space-empty-state'
    >
      <span className='font-medium'>{t('space.emptyTitle')}</span>
      <span>{t('space.emptyReadonly')}</span>
    </div>
  );
}

/**
 * 实体列表页：路由参数命名的实体经 rxdb-model 的 `EntityList` 渲染，
 * 未注册或不可见的实体给出失败态（US-526 AC 的「失败态」落点）。
 *
 * @remarks
 * 页面读写工作台库（ADMIN-US-238；本机工作台库已下线，ADMIN-US-267）：列表按实体重建；`EntityList` 的未保存状态报给协作界面
 * （拦下推送、切换与离开空间，离开页面前提示），根元素带 `data-unsaved-input`；授权已知且没有编辑权时，列表上方常驻一句只读说明。
 * 地址的 `filter` 参数原样作为初始筛选（用户可以清除）；`records` 参数是暂存的记录清单的键，只列出清单里的记录、写明并给出「显示全部」，
 * 清单已失效（刷新过）时列出全部并提示。只读成员（缺编辑权）且该实体一条记录都没有时列表上方有产品空态（ADMIN-US-240），
 * 编辑者的空态由列表内置引导承担。
 */
export default function EntityListPage() {
  const { t } = useI18n();
  const rxdb = useRxDB();
  const location = useLocation();
  const navigate = useNavigate();
  const { namespace = '', name = '' } = useParams();
  const found = findWorkbenchEntity(rxdb.config.entities, namespace, name);
  // 未保存状态报给协作界面，只读说明按工作台的授权快照
  const here = useSyncExternalStore(subscribeShellLocation, () => shellLocation.value);
  const [dirty, setDirty] = useState(false);
  const initialFilter = new URLSearchParams(location.search).get(recordFilterParam) ?? undefined;
  // 同一个查询串读出同一份清单：交给列表的固定条件不随重绘变化
  const records = useMemo(() => recordListOf(location.search), [location.search]);
  useEffect(() => {
    reportSpaceUnsaved(dirty);
  }, [dirty]);
  // 离开这个页面：未保存的输入随页面一起作废
  useEffect(() => () => reportSpaceUnsaved(false), []);

  if (found === null) {
    return (
      <div className='page-host items-center justify-center gap-2 p-8' data-testid='entity-load-failed' role='alert'>
        <span className='text-error font-semibold'>{t('entity.loadFailed')}</span>
        <span>{t('entity.notFound', { namespace, name })}</span>
      </div>
    );
  }

  const space = here.kind === 'space' ? here : null;
  // 「写数据」行判为缺权限（ADMIN-US-242：查功能权限表）：常驻只读说明，写明角色；授权未知时由 EntityList 的「还没取到授权」提示条负责
  const write = space ? spaceFeatureState('write', locationGrants(space)) : null;
  const readonly = write?.state !== 'available' && write?.reason === 'missing-permission' ? space?.role : null;
  return (
    <div className='page-host' data-unsaved-input={dirty ? 'true' : undefined}>
      {records.kind === 'list' && (
        <p
          className='alert alert-info alert-soft text-base-content mx-4 mt-2 text-sm'
          role='status'
          data-testid='space-entity-record-list'
        >
          <span>{t('space.recordList', { count: records.ids.length })}</span>
          <button
            type='button'
            className='btn btn-ghost btn-xs'
            data-testid='space-entity-show-all'
            onClick={() => void navigate(`${location.pathname}${showAllSearch(location.search)}`)}
          >
            {t('space.showAll')}
          </button>
        </p>
      )}
      {records.kind === 'expired' && (
        <p
          className='alert alert-warning alert-soft text-base-content mx-4 mt-2 text-sm'
          role='status'
          data-testid='space-entity-record-list-expired'
        >
          {t('space.recordListExpired')}
        </p>
      )}
      {readonly && (
        <p
          className='alert alert-info alert-soft text-base-content mx-4 mt-2 text-sm'
          role='status'
          data-testid='space-entity-readonly'
        >
          {t('space.entityReadonly', { role: t(`collaboration.${roleLabel(readonly)}`) })}
        </p>
      )}
      {space && readonly && <ReadonlyEmptyState entity={found} here={space} />}
      <EntityList
        key={`${namespace}/${name}?${initialFilter ?? ''}`}
        namespace={namespace}
        name={name}
        initialFilter={initialFilter}
        fixedQuery={records.kind === 'list' ? records.filter : undefined}
        onDirtyChange={setDirty}
        relationFieldAction={namespace === 'assets' && name === 'Asset' ? renderAssetCategoryAction : undefined}
      />
    </div>
  );
}

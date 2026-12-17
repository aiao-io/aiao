import { getEntityMetadata, type EntityType } from '@aiao/rx';
import { useI18n } from '@aiao/rx-i18n-react';
import { useAiaoRx, useCount } from '@aiao/rx-react';
import { useEffect, useMemo } from 'react';
import { NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';

/** 左侧目录里的实体条目。 */
interface EntityOption {
  namespace: string;
  name: string;
  /** `${namespace}:${name}` */
  key: string;
  displayName: string;
  cls: EntityType;
}

/** 非 public namespace 的实体分组。 */
interface EntityGroup {
  namespace: string;
  entities: EntityOption[];
}

/** 每个实体一个计数徽章组件：hook 不能进循环 / map 回调，用子组件隔离调用点。 */
function EntityCountBadge({ cls }: { cls: EntityType }): React.JSX.Element {
  const count = useCount(cls, { where: { combinator: 'and', rules: [] } });
  return <span className='badge badge-ghost badge-xs'>{count.value ?? 0}</span>;
}

function EntityCatalogLink({ entity }: { entity: EntityOption }): React.JSX.Element {
  return (
    <NavLink
      to={`/entities/${entity.namespace}/${entity.name}`}
      className={({ isActive }) => (isActive ? 'menu-active' : '')}
    >
      <span className='truncate'>{entity.displayName}</span>
      <EntityCountBadge cls={entity.cls} />
    </NavLink>
  );
}

/**
 * rx-model 实体浏览壳页（/entities，dashboard 同款两栏布局）：
 * 左侧为按 namespace 分组的实体目录（含计数），点击切换右侧列表；
 * 无子路由时自动重定向到首个实体。右侧由 `:namespace/:name` 子路由渲染实体列表。
 */
export default function EntityShell(): React.JSX.Element {
  const rx = useAiaoRx();
  const { t } = useI18n();
  const navigate = useNavigate();
  const location = useLocation();
  const childMatch = useMatch('/entities/:namespace/:name');

  const entityList: EntityOption[] = useMemo(
    () =>
      rx.config.entities.map(cls => {
        const meta = getEntityMetadata(cls);
        return {
          namespace: meta.namespace,
          name: meta.name,
          key: `${meta.namespace}:${meta.name}`,
          displayName: meta.displayName ?? meta.name,
          cls
        };
      }),
    [rx]
  );

  const publicEntities = useMemo(() => entityList.filter(e => e.namespace === 'public'), [entityList]);

  const entityGroups = useMemo<EntityGroup[]>(() => {
    const map = new Map<string, EntityOption[]>();
    for (const e of entityList) {
      if (e.namespace === 'public') continue;
      const arr = map.get(e.namespace) ?? [];
      arr.push(e);
      map.set(e.namespace, arr);
    }
    return [...map.entries()].map(([namespace, entities]) => ({ namespace, entities }));
  }, [entityList]);

  // 无子路由时自动重定向到首个实体（Angular 壳页 NavigationEnd 订阅的 React 对应物；
  // childMatch 为 null 说明 :namespace/:name 子路由没吃到，右栏 Outlet 空着）
  useEffect(() => {
    if (!entityList.length || childMatch !== null) return;
    const first = entityList[0];
    void navigate(`${first.namespace}/${first.name}`);
  }, [entityList, childMatch, navigate, location.pathname]);

  return (
    <div className='page-host bg-base-100 flex h-full flex-col md:flex-row' data-testid='entity-shell'>
      {/* 左侧：实体目录（public 平铺，其余按 namespace 分组）；移动端整行置顶，列表限高内滚 */}
      <div
        className='border-base-300 bg-base-100 flex w-full shrink-0 flex-col border-r max-md:h-auto md:h-full md:w-56'
        data-testid='entity-catalog'
      >
        <div className='border-base-300 text-base-content/70 flex h-10 min-h-10 items-center border-b px-3 text-xs font-medium'>
          {t('page.entity.types')}
        </div>
        <div className='flex-1 overflow-y-auto max-md:max-h-40'>
          <ul className='menu menu-sm w-full'>
            {publicEntities.map(entity => (
              <li key={entity.key}>
                <EntityCatalogLink entity={entity} />
              </li>
            ))}
            {entityGroups.map(group => (
              <li key={group.namespace}>
                <details open>
                  <summary className='text-base-content/50 text-xs font-semibold tracking-wide uppercase'>
                    {group.namespace}
                  </summary>
                  <ul>
                    {group.entities.map(entity => (
                      <li key={entity.key}>
                        <EntityCatalogLink entity={entity} />
                      </li>
                    ))}
                  </ul>
                </details>
              </li>
            ))}
          </ul>
        </div>
        <div className='border-base-300 text-base-content/40 flex items-center border-t px-3 py-1.5 text-xs'>
          <span>{t('page.entity.total', { count: entityList.length })}</span>
        </div>
      </div>

      {/* 右侧：所选实体的列表（relative 把表格的加载/空态遮罩限制在面板内，不遮左侧目录） */}
      <div className='relative flex min-h-0 flex-1 flex-col overflow-hidden'>
        <Outlet />
      </div>
    </div>
  );
}

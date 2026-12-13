import type { EntityType } from '@aiao/rxdb';
import { useCount, type RxDBResource } from '@aiao/rxdb-angular';
import { useI18n } from '@aiao/rxdb-i18n-angular';
import {
  Component,
  computed,
  inject,
  Injector,
  input,
  runInInjectionContext,
  signal,
  type OnInit
} from '@angular/core';
import { locationGrants, spaceEmptyState, type ShellLocation } from '@rxdb-admin-template/collaboration/auth';

/** 不带条件的计数：因筛选而没有结果时不算空。 */
const ALL_RECORDS = { where: { combinator: 'and' as const, rules: [] } };

/**
 * 工作台实体页的空态（ADMIN-US-240 AC#2）：只在只读成员（缺编辑权）时渲染，该实体一条记录都没有时在列表上方写明还没有记录、
 * 有编辑权的成员可以添加（「从本机数据导入…」随 D-28 移除）。编辑者的空态由列表内置引导承担。
 * 页面按只读门控挂载，授权未知时不渲染（组件里再防一层）；换实体时由页面重建（计数随实体建立）。判定见 `spaceEmptyState()`。
 */
@Component({
  selector: 'app-space-empty-state',
  host: { style: 'display: contents' },
  template: `@if (empty()) {
    <div
      class="alert alert-soft mx-4 mt-2 flex flex-wrap items-center text-sm"
      data-testid="space-empty-state"
      role="status"
    >
      <span class="font-medium">{{ t('space.emptyTitle') }}</span>
      <span>{{ t('space.emptyReadonly') }}</span>
    </div>
  }`
})
export class SpaceEmptyStateComponent implements OnInit {
  private readonly injector = inject(Injector);
  private readonly count = signal<RxDBResource<number> | null>(null);
  /** 当前实体 */
  readonly entity = input.required<EntityType>();
  /** 外壳的位置信号（工作台） */
  readonly here = input.required<ShellLocation>();
  readonly t = useI18n().t;
  /** 空态的内容；不是只读成员、授权还没取到、还没数完或有记录时为 null。 */
  readonly empty = computed(() => {
    const here = this.here();
    // 授权还没取到时不下结论：功能权限表会把「写数据」判为不可用，不能当成只读成员展示
    if (locationGrants(here).status !== 'known') return null;
    const count = this.count();
    const state = spaceEmptyState(here, count?.hasValue() ? count.value() : null);
    return state && !state.canAdd ? state : null;
  });
  ngOnInit(): void {
    this.count.set(runInInjectionContext(this.injector, () => useCount(this.entity(), ALL_RECORDS)));
  }
}

import { useAiaoRx } from '@aiao/rx-angular';
import { useI18n } from '@aiao/rx-i18n-angular';
import { EntityListComponent } from '@aiao/rx-model-angular';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import {
  locationGrants,
  recordFilterParam,
  recordListOf,
  recordListParam,
  reportSpaceUnsaved,
  roleLabel,
  shellLocation,
  spaceFeatureState
} from '@rx-admin-template/collaboration/auth';
import { findWorkbenchEntity } from '../entities/entity-registry';
import { AssetCategoryCreateComponent } from './asset-category-create';
import { SpaceEmptyStateComponent } from './space-empty-state';

/**
 * 实体列表页：路由参数命名的实体经 rx-model 的实体列表渲染，未注册或不可见的实体给出失败态。
 *
 * @remarks
 * 页面读写工作台库（ADMIN-US-238；本机工作台库已下线，ADMIN-US-267）：列表按实体重建；未保存状态报给协作界面（拦下推送、切换与离开工作台，
 * 离开页面前提示），根元素带 `data-unsaved-input`；授权已知且没有编辑权时，列表上方常驻一句只读说明。
 * 地址的 `filter` 参数原样作为初始筛选（用户可以清除）；`records` 参数是暂存的记录清单的键，只列出清单里的记录、写明并给出「显示全部」，
 * 清单已失效（刷新过）时列出全部并提示。只读成员（缺编辑权）且该实体一条记录都没有时列表上方有产品空态（ADMIN-US-240），
 * 编辑者的空态由列表内置引导承担。
 */
@Component({
  selector: 'app-entity-list-page',
  host: { style: 'display: contents' },
  imports: [AssetCategoryCreateComponent, EntityListComponent, SpaceEmptyStateComponent],
  template: ` @if (found()) {
      <div class="page-host" [attr.data-unsaved-input]="dirty() ? 'true' : null">
        @switch (records().kind) {
          @case ('list') {
            <p
              class="alert alert-info alert-soft text-base-content mx-4 mt-2 text-sm"
              data-testid="space-entity-record-list"
              role="status"
            >
              <span>{{ t('space.recordList', { count: recordCount() }) }}</span>
              <button
                class="btn btn-ghost btn-xs"
                (click)="showAll()"
                data-testid="space-entity-show-all"
                type="button"
              >
                {{ t('space.showAll') }}
              </button>
            </p>
          }
          @case ('expired') {
            <p
              class="alert alert-warning alert-soft text-base-content mx-4 mt-2 text-sm"
              data-testid="space-entity-record-list-expired"
              role="status"
            >
              {{ t('space.recordListExpired') }}
            </p>
          }
        }
        <ng-template #categoryAction let-field="field" let-select="select">
          @if (field.field === 'categoryId') {
            <app-asset-category-create [select]="select" />
          }
        </ng-template>
        @let relationFieldAction = namespace() === 'assets' && name() === 'Asset' ? categoryAction : undefined;
        @for (entity of [entityKey()]; track entity) {
          @if (space(); as here) {
            @if (readonly()) {
              <app-space-empty-state [entity]="found()!" [here]="here" />
            }
          }
        }
        @for (entity of [key()]; track entity) {
          <rx-entity-list
            [fixedQuery]="fixedQuery()"
            [initialFilter]="initialFilter()"
            [name]="name()"
            [namespace]="namespace()"
            [readOnly]="readonly() !== null"
            [readOnlyReason]="readonlyReason()"
            [relationFieldAction]="relationFieldAction"
            (dirtyChange)="report($event)"
          />
        }
      </div>
    } @else {
      <div class="page-host items-center justify-center gap-2 p-8" data-testid="entity-load-failed" role="alert">
        <span class="text-error font-semibold">{{ t('entity.loadFailed') }}</span>
        <span>{{ t('entity.notFound', { namespace: namespace(), name: name() }) }}</span>
      </div>
    }`
})
export default class EntityListPage {
  private readonly db = useAiaoRx();
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, { requireSync: true });
  private readonly query = toSignal(this.route.queryParamMap, { requireSync: true });
  private readonly router = inject(Router);
  private readonly here = signal(shellLocation.value);
  readonly namespace = computed(() => this.params().get('namespace') ?? '');
  readonly name = computed(() => this.params().get('name') ?? '');
  /** 换实体或换初始筛选（「查看本次更新」停在同一页时只改 `filter` 参数）时重建列表。 */
  readonly key = computed(() => `${this.namespace()}/${this.name()}?${this.initialFilter() ?? ''}`);
  /** 换实体时重建空态组件（计数随实体建立）；不含初始筛选，改筛选不重建、不多跑一次计数。 */
  readonly entityKey = computed(() => `${this.namespace()}/${this.name()}`);
  readonly found = computed(() => findWorkbenchEntity(this.db.config.entities, this.namespace(), this.name()));
  readonly dirty = signal(false);
  /** 地址的 `filter` 参数：列表的初始筛选。 */
  readonly initialFilter = computed(() => this.query().get(recordFilterParam) ?? undefined);
  /** 地址里暂存的记录清单（同一个查询读出同一份，交给列表的固定条件不随变更检测变化）。 */
  readonly records = computed(() => recordListOf(this.query()));
  readonly recordCount = computed(() => {
    const records = this.records();
    return records.kind === 'list' ? records.ids.length : 0;
  });
  readonly fixedQuery = computed(() => {
    const records = this.records();
    return records.kind === 'list' ? records.filter : undefined;
  });
  readonly t = useI18n().t;
  readonly roleLabel = roleLabel;
  /** 工作台里的位置（ADMIN-US-240 的空态按它判定有没有编辑权）；不在工作台时为 null。 */
  readonly space = computed(() => {
    const here = this.here();
    return here.kind === 'space' ? here : null;
  });
  /**
   * 「写数据」行判为缺权限时的角色（ADMIN-US-242：查功能权限表）：常驻只读说明；授权未知时由实体列表的「还没取到授权」提示条负责。
   */
  readonly readonly = computed(() => {
    const here = this.here();
    if (here.kind !== 'space') return null;
    const write = spaceFeatureState('write', locationGrants(here));
    return write.state !== 'available' && write.reason === 'missing-permission' ? here.role : null;
  });
  /** 交给实体列表的只读说明（根 US-542：外部只读由平台列表显示原因、关掉写入口），写明角色 */
  readonly readonlyReason = computed(() => {
    const role = this.readonly();
    return role === null ? undefined : (
        this.t('space.entityReadonly', { role: this.t('collaboration.' + roleLabel(role)) })
      );
  });
  constructor() {
    const destroy = inject(DestroyRef);
    destroy.onDestroy(shellLocation.subscribe(() => this.here.set(shellLocation.value)));
    // 离开这个页面：未保存的输入随页面一起作废
    destroy.onDestroy(() => reportSpaceUnsaved(false));
  }
  /** 「显示全部」：去掉地址里记录清单的键，其余参数保留。 */
  showAll(): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [recordListParam]: null },
      queryParamsHandling: 'merge'
    });
  }
  /** 实体列表报来的未保存状态：标在根元素上并交给协作界面。 */
  report(dirty: boolean): void {
    this.dirty.set(dirty);
    reportSpaceUnsaved(dirty);
  }
}

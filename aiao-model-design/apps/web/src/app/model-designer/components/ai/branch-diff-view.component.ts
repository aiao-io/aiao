import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../i18n/translations';
import type { BranchDiff, DiffItem } from '../../services/ai-branch.service';

type DiffKind = 'added' | 'modified' | 'deleted';

interface EntityDiffGroup {
  name: string;
  /** 实体本身的变更（新增、修改或删除实体），标在组名旁 */
  entityKind?: DiffKind;
  /** 实体下属性、关系、索引的变更 */
  items: (DiffItem & { diffKind: DiffKind })[];
}

const KIND_SIGN: Record<DiffKind, string> = { added: '+', modified: '~', deleted: '−' };
const KIND_TEXT: Record<DiffKind, string> = { added: 'text-success', modified: 'text-warning', deleted: 'text-error' };
const KIND_BADGE: Record<DiffKind, string> = {
  added: 'badge-success',
  modified: 'badge-warning',
  deleted: 'badge-error'
};

/**
 * AI 分支的变更列表
 *
 * 按实体分组：实体本身的新增、修改或删除标在组名旁，属性、关系与索引的变更逐条列出，类型用翻译表里的名称。
 */
@Component({
  selector: 'lib-branch-diff-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (groups().length) {
      <ul class="flex flex-col gap-2.5">
        @for (group of groups(); track group.name) {
          <li [attr.data-entity]="group.name">
            <div class="flex items-center gap-2 text-xs">
              <span class="font-mono font-semibold">{{ group.name }}</span>
              @if (group.entityKind; as kind) {
                <span class="badge badge-soft badge-xs" [class]="badge(kind)" data-entity-kind>{{ t().ai[kind] }}</span>
              }
            </div>
            @if (group.items.length) {
              <ul class="mt-1 flex flex-col gap-0.5 pl-1">
                @for (item of group.items; track $index) {
                  <li class="flex min-w-0 items-baseline gap-1.5 text-xs" [attr.data-kind]="item.diffKind">
                    <span class="w-3 shrink-0 text-center font-mono font-semibold" [class]="color(item.diffKind)">{{
                      sign(item.diffKind)
                    }}</span>
                    <span class="text-base-content/50 shrink-0">{{ typeLabel(item.type) }}</span>
                    <span class="min-w-0 truncate font-mono">{{ item.name }}</span>
                  </li>
                }
              </ul>
            }
          </li>
        }
      </ul>
    } @else {
      <p class="text-base-content/50 text-xs">{{ t().ai.noChanges }}</p>
    }
  `
})
export class BranchDiffViewComponent {
  protected readonly t = inject(MODEL_DESIGNER_TRANSLATIONS);

  readonly diff = input<BranchDiff>({ added: [], modified: [], deleted: [] });

  readonly groups = computed<EntityDiffGroup[]>(() => {
    const diff = this.diff();
    const map = new Map<string, EntityDiffGroup>();
    const groupOf = (name: string): EntityDiffGroup => {
      const group = map.get(name) ?? { name, items: [] };
      map.set(name, group);
      return group;
    };
    const collect = (items: DiffItem[], kind: DiffKind) => {
      for (const item of items) {
        if (item.type === 'entity') groupOf(item.name).entityKind = kind;
        else groupOf(item.entityId ?? '').items.push({ ...item, diffKind: kind });
      }
    };
    collect(diff.added, 'added');
    collect(diff.modified, 'modified');
    collect(diff.deleted, 'deleted');
    return [...map.values()];
  });

  protected typeLabel(type: string): string {
    return this.t().ai.diffTypes[type] ?? type;
  }

  protected sign(kind: DiffKind): string {
    return KIND_SIGN[kind];
  }

  protected color(kind: DiffKind): string {
    return KIND_TEXT[kind];
  }

  protected badge(kind: DiffKind): string {
    return KIND_BADGE[kind];
  }
}

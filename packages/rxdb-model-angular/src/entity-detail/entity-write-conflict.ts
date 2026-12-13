import type { EntityWriteConflictChoice, EntityWriteConflictView } from '@aiao/rxdb-model';
import { ChangeDetectionStrategy, Component, effect, ElementRef, inject, input, output } from '@angular/core';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/angular/radio';

let nextConflictId = 0;

/** 选定一个冲突字段的事件 */
export interface EntityWriteConflictChoiceEvent {
  /** 字段名 */
  readonly field: string;
  /** 保留当前值或使用我的修改 */
  readonly choice: EntityWriteConflictChoice;
}

/**
 * 实体表单的写入冲突区（US-547）：按字段并排给出原值、当前值与我的修改，逐项选定。
 *
 * @remarks
 * 判定与文案在 `@aiao/rxdb-model` 的 `EntityWriteGuard.view()`，这里只渲染；结构、文案与 testid 与 React / Vue 一致。
 * 出现时焦点移到第一个待选字段；每个字段是一组带显示名的单选。
 */
@Component({
  selector: 'rxdb-entity-write-conflict',
  imports: [Radio, RadioGroup, RadioIndicator],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let conflict = view();
    <section
      class="border-base-300 flex shrink-0 flex-col gap-3 border-t px-4 py-3 text-sm"
      [attr.aria-labelledby]="id + '-title'"
      data-testid="entity-detail-conflict"
    >
      <p class="bg-warning text-warning-content rounded-field px-2 py-1 font-medium" [id]="id + '-title'">
        {{ conflict.title }}
      </p>
      @for (field of conflict.fields; track field.field) {
        <fieldset
          class="fieldset border-base-300 rounded-box border p-3"
          [attr.data-field]="field.field"
          data-testid="entity-detail-conflict-field"
        >
          <legend class="fieldset-legend">{{ field.displayName }}</legend>
          <dl class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt>{{ conflict.labels.original }}</dt>
            <dd data-testid="entity-detail-conflict-original">{{ field.original }}</dd>
            <dt>{{ conflict.labels.current }}</dt>
            <dd data-testid="entity-detail-conflict-current">{{ field.current }}</dd>
            <dt>{{ conflict.labels.mine }}</dt>
            <dd data-testid="entity-detail-conflict-mine">{{ field.mine }}</dd>
          </dl>
          <div
            class="flex flex-wrap gap-4"
            [value]="
              field.choice === 'current' ? 'current'
              : field.choice === 'mine' ? 'mine'
              : null
            "
            (valueChange)="chooseField(field.field, $event)"
            uiRadioGroup
          >
            <label class="label cursor-pointer gap-2">
              <button
                class="radio radio-sm"
                [value]="'current'"
                data-testid="entity-detail-conflict-keep-current"
                style="--size: calc(var(--size-selector, .25rem) * 5)"
                uiRadio
              >
                <span uiRadioIndicator></span>
              </button>
              {{ conflict.labels.keepCurrent }}
            </label>
            <label class="label cursor-pointer gap-2">
              <button
                class="radio radio-sm"
                [value]="'mine'"
                data-testid="entity-detail-conflict-use-mine"
                style="--size: calc(var(--size-selector, .25rem) * 5)"
                uiRadio
              >
                <span uiRadioIndicator></span>
              </button>
              {{ conflict.labels.useMine }}
            </label>
          </div>
        </fieldset>
      }
      @if (conflict.pendingMessage) {
        <p data-testid="entity-detail-conflict-pending" role="status">{{ conflict.pendingMessage }}</p>
      }
    </section>
  `
})
export class EntityWriteConflictComponent {
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  /** 已经移过焦点的那一轮冲突：选定一项之后不该把焦点拽走 */
  #focusedRound: string | null = null;

  protected readonly id = `entity-write-conflict-${nextConflictId++}`;

  /** 冲突区的呈现 */
  readonly view = input.required<EntityWriteConflictView>();
  /** 选定一个字段 */
  readonly choose = output<EntityWriteConflictChoiceEvent>();

  constructor() {
    effect(() => {
      const view = this.view();
      const round = view.fields.map(field => `${field.field}:${field.current}`).join('|');
      if (this.#focusedRound === round || !view.firstPendingField) return;
      this.#focusedRound = round;
      const field = view.firstPendingField;
      queueMicrotask(() =>
        this.#host.nativeElement
          .querySelector<HTMLButtonElement>(
            `[data-field="${field}"] [data-testid="entity-detail-conflict-keep-current"]`
          )
          ?.focus()
      );
    });
  }

  /** 单选组选定一个字段（值只可能是 current / mine，其余忽略） */
  protected chooseField(field: string, choice: string | null): void {
    if (choice === 'current' || choice === 'mine') {
      this.choose.emit({ field, choice });
    }
  }
}

import { findOptionLabel } from '@aiao/rxdb-model';
import { Component, computed, input, output, signal } from '@angular/core';
import { LucideCheck } from '@lucide/angular';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
  type ComboboxOpenChange,
  type ComboboxValueChange
} from '@ui-sdk/angular/combobox';
import { useModelI18n } from '../../i18n';

/** 可搜索的单选弹层。 */
@Component({
  selector: 'rxdb-popover-select',
  imports: [
    Combobox,
    ComboboxContent,
    ComboboxEmpty,
    ComboboxInput,
    ComboboxItem,
    ComboboxItemIndicator,
    ComboboxList,
    ComboboxTrigger,
    LucideCheck
  ],
  template: `
    <ng-container
      [(query)]="query"
      [items]="items()"
      [value]="selected() || null"
      (beforeOpenChange)="onOpenChange($event, trigger)"
      (beforeValueChange)="onValueChange($event)"
      autoHighlight="always"
      loop
      uiCombobox
    >
      <button
        class="select select-sm w-auto max-w-full text-left"
        #trigger
        [style.min-width]="minWidth()"
        data-rxdb-query-picker
        uiComboboxTrigger
      >
        {{ currentLabel() }}
      </button>
      <div
        class="bg-base-100 rounded-box border-base-300 border shadow-xl"
        *uiComboboxContent="{ anchor: trigger }"
        [style.min-width]="minWidth()"
      >
        <div class="mb-1 p-2">
          <input
            class="input input-sm w-full"
            [attr.aria-label]="t('text.c304ad3873')"
            [placeholder]="t('text.c304ad3873')"
            autofocus
            uiComboboxInput
          />
        </div>
        <div class="px-3 py-1.5 text-sm opacity-50" uiComboboxEmpty>{{ t('text.336cba9a92') }}</div>
        <div class="max-h-60 overflow-y-auto px-2 pb-2" uiComboboxList>
          @for (option of options(); track option.value) {
            <div
              class="data-[highlighted]:bg-base-200 data-[selected]:bg-primary/15 flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-sm data-[selected]:font-semibold"
              [attr.data-rxdb-option]="option.value"
              [label]="option.label"
              [value]="option.value"
              uiComboboxItem
            >
              <span class="grow">{{ option.label }}</span>
              <span *uiComboboxItemIndicator
                ><svg class="text-primary size-3 shrink-0" aria-hidden="true" lucideCheck></svg
              ></span>
            </div>
          }
        </div>
      </div>
    </ng-container>
  `
})
export class PopoverSelectComponent {
  readonly #modelBinding = useModelI18n();
  protected readonly query = signal('');
  protected readonly items = computed(() => [...this.options()]);

  readonly options = input.required<ReadonlyArray<{ value: string; label: string }>>();
  readonly selected = input<string>('');
  readonly placeholder = input<string | undefined>(undefined);
  readonly minWidth = input<string>('8rem');

  readonly selectChange = output<string>();

  readonly currentLabel = computed(() =>
    findOptionLabel(this.options(), this.selected(), this.placeholder() ?? this.t('text.da590a8fe3'))
  );

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  protected onOpenChange(change: ComboboxOpenChange, trigger: HTMLButtonElement): void {
    if (change.value) this.query.set('');
    else if (change.reason === 'escape-key' || change.reason === 'item-press') trigger.focus();
  }

  protected onValueChange(change: ComboboxValueChange<string | null>): void {
    if (change.reason !== 'item-press' || change.value === null) return;
    const query = this.query().trim().toLowerCase();
    if (!this.options().some(option => option.value === change.value && option.label.toLowerCase().includes(query))) {
      change.cancel();
      return;
    }
    this.selectChange.emit(change.value);
  }
}

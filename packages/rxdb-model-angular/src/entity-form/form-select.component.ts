import { Component, computed, input, output } from '@angular/core';
import { Select, SelectContent, SelectItem, SelectList, SelectTrigger } from '@ui-sdk/angular/select';

@Component({
  selector: 'rxdb-form-select',
  host: { class: 'block w-full min-w-0 flex-1' },
  imports: [Select, SelectContent, SelectItem, SelectList, SelectTrigger],
  template: `
    <ng-container [value]="value()" (valueChange)="valueChange.emit($event ?? '')" uiSelect>
      <button
        [attr.aria-describedby]="errorId()"
        [attr.aria-invalid]="errorId() ? true : null"
        [attr.aria-label]="label()"
        [attr.data-rxdb-value]="value()"
        [class]="triggerClass()"
        [disabled]="disabled()"
        uiSelectTrigger
      >
        <span class="truncate">{{ display() }}</span>
      </button>
      <div
        class="bg-base-100 rounded-box border-base-300 border shadow-xl"
        *uiSelectContent="{ alignItemWithTrigger: false }"
      >
        <div class="max-h-60 overflow-y-auto p-1" uiSelectList>
          @if (allowEmpty()) {
            <div class="data-[highlighted]:bg-base-200 cursor-pointer rounded px-3 py-1 text-sm" uiSelectItem value="">
              {{ placeholder() }}
            </div>
          }
          @for (option of options(); track option.value) {
            <div
              class="data-[highlighted]:bg-base-200 cursor-pointer rounded px-3 py-1 text-sm data-[disabled]:cursor-default data-[disabled]:opacity-50 data-[selected]:font-semibold"
              [disabled]="option.disabled ?? false"
              [label]="option.label"
              [value]="option.value"
              uiSelectItem
            >
              {{ option.label }}
            </div>
          }
        </div>
      </div>
    </ng-container>
  `
})
export class FormSelectComponent {
  protected readonly display = computed(
    () => this.options().find(option => option.value === this.value())?.label ?? this.placeholder()
  );

  readonly label = input.required<string>();
  readonly placeholder = input.required<string>();
  readonly value = input.required<string>();
  readonly options = input.required<readonly { value: string; label: string; disabled?: boolean }[]>();
  readonly allowEmpty = input(false);
  readonly disabled = input(false);
  readonly triggerClass = input('select w-full min-w-0 text-start');
  readonly errorId = input<string | null>(null);
  readonly valueChange = output<string>();
}

import { ListViewSettingsController, moveListViewItem, type ListViewField, type ListViewState } from '@aiao/rxdb-model';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  output,
  viewChild,
  type ElementRef
} from '@angular/core';
import { Button } from '@ui-sdk/angular/button';
import { Popover, PopoverContent, PopoverTrigger } from '@ui-sdk/angular/popover';
import { Switch, SwitchThumb } from '@ui-sdk/angular/switch';
import { FormSelectComponent } from '../entity-form/form-select.component';
import { useModelI18n } from '../i18n';

/** 实体列表的字段、排序与分组配置面板。 */
@Component({
  selector: 'rxdb-list-view-settings',
  imports: [Button, FormSelectComponent, Popover, PopoverContent, PopoverTrigger, Switch, SwitchThumb],
  templateUrl: './list-view-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ListViewSettingsComponent {
  #controller?: ListViewSettingsController;
  readonly #modelBinding = useModelI18n();

  private readonly fieldsPanel = viewChild<ElementRef<HTMLDivElement>>('fieldsPanel');
  readonly fields = input.required<ListViewField[]>();
  readonly value = input.required<ListViewState>();
  readonly valueChange = output<ListViewState>();
  readonly panel =
    'border-base-300 bg-base-100 m-0 w-80 max-w-[calc(100vw-1rem)] overflow-y-auto overscroll-contain rounded-lg border p-3 shadow-xl';
  readonly visibleCount = computed(
    () => this.fields().filter(field => !this.value().hiddenFields.includes(field.field)).length
  );
  readonly fieldOptions = computed(() =>
    this.fields()
      .filter(field => field.sortable)
      .map(field => ({ value: field.field, label: field.title }))
  );
  readonly available = computed(() =>
    this.fieldOptions().filter(option => !this.value().sorts.some(sort => sort.field === option.value))
  );
  readonly directions = computed(() => [
    { value: 'asc', label: this.t('text.ca715c0d8d') },
    { value: 'desc', label: this.t('text.4b77c35468') }
  ]);

  get t() {
    return this.#modelBinding.t;
  }
  get modelI18n() {
    return this.#modelBinding.runtime;
  }

  constructor() {
    effect(onCleanup => {
      const panel = this.fieldsPanel()?.nativeElement;
      if (!panel) return;
      const controller = new ListViewSettingsController(panel, {
        fields: () => this.fields().map(field => field.field),
        onReorder: fieldOrder => this.change({ fieldOrder }),
        positionPopover: false
      });
      this.#controller = controller;
      onCleanup(() => {
        controller.dispose();
        this.#controller = undefined;
      });
    });
  }

  change(patch: Partial<ListViewState>): void {
    this.valueChange.emit({ ...this.value(), ...patch });
  }
  titleOf(field: string): string {
    return this.fields().find(item => item.field === field)?.title ?? field;
  }
  toggleField(field: string, checked: boolean): void {
    this.change({
      hiddenFields:
        checked ? this.value().hiddenFields.filter(name => name !== field) : [...this.value().hiddenFields, field]
    });
  }
  sortDirection(field: string, direction: string): void {
    this.change({
      sorts: this.value().sorts.map(sort =>
        sort.field === field ? { ...sort, sort: direction as 'asc' | 'desc' } : sort
      )
    });
  }
  moveSort(index: number, direction: -1 | 1): void {
    this.change({ sorts: moveListViewItem(this.value().sorts, index, direction) });
  }
  removeSort(field: string): void {
    this.change({ sorts: this.value().sorts.filter(sort => sort.field !== field) });
  }
  addSort(field: string): void {
    this.change({ sorts: [...this.value().sorts, { field, sort: 'asc' }] });
  }
  group(field: string): void {
    this.change({ groupBy: field || null });
  }
  protected closeFields(open: boolean): void {
    if (!open) this.#controller?.cancelDrag();
  }
}

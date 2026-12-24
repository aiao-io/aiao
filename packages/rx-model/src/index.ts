/**
 * @packageDocumentation
 * AiaoRX 的实体模型工具，供各框架共用。
 *
 * 这里只写 `export *`。多一条具名转出，esbuild 分包时就把本文件当成有内容的模块，
 * 应用首屏只要引用一个文案或校验函数，也会带上整个包与 VTable。不公开的函数放进单独的文件。
 * @module @aiao/rx-model
 */
export * from './entity-date.utils.js';
export * from './entity-field.utils.js';
export * from './entity-value.utils.js';
export * from './number-input.utils.js';
export * from './structural-equal.js';

// 界面能力派生（US-027）
export * from './entity-capabilities.js';

// 类名工具
export * from './cn.js';

// Entity Detail
export * from './entity-detail/detail-tabs.js';
export * from './entity-detail/edit-session.js';
export * from './entity-detail/headless.js';
export * from './entity-detail/interfaces.js';
export * from './entity-detail/save-error.js';
export * from './entity-detail/save-failure.js';
export * from './entity-detail/write-conflict.js';
export * from './entity-dialog/headless.js';
export * from './entity-table/headless.js';

// Entity List（US-028 手动排序；US-315 撤销 / 重做停用说明；US-403 默认列表的活查询）
export * from './entity-list/cursor-watch.js';
export * from './entity-list/data-source.js';
export * from './entity-list/headless.js';
export * from './entity-list/history-barrier.js';
export * from './entity-list/list-view-settings.js';
export * from './entity-list/list-view.js';
export * from './entity-list/manual-order-list.js';
export * from './entity-list/repository-list.js';
export * from './entity-list/row-changes.js';
export * from './entity-list/row-decoration.js';
export * from './entity-list/source-fetch.js';
export * from './entity-list/types.js';

// Entity Form
export * from './entity-form/dirty-tracker.js';
export * from './entity-form/form-data.js';
export * from './entity-form/form-fields.js';
export * from './entity-form/form-focus.js';
export * from './entity-form/form-issues.js';
export * from './entity-form/form-validation.js';
export * from './entity-form/headless.js';
export * from './entity-form/input-echo.js';
export * from './entity-form/interfaces.js';

// Entity Table
export * from './entity-table/columns/build-editable-columns.js';
export * from './entity-table/columns/column-utils.js';
export * from './entity-table/editors/date-editor.js';
export * from './entity-table/editors/enum-editor.js';
export * from './entity-table/editors/global-overlay-editor.js';
export * from './entity-table/editors/icon-list-editor.js';
export * from './entity-table/editors/json-editor.js';
export * from './entity-table/editors/key-value-editor.js';
export * from './entity-table/editors/lucide-svg.js';
export * from './entity-table/editors/multiselect-editor.js';
export * from './entity-table/editors/number-editor.js';
export * from './entity-table/editors/relation-editor.js';
export * from './entity-table/editors/safe-list-editor.js';
export * from './entity-table/editors/tags-editor.js';
export * from './entity-table/interfaces.js';
export * from './entity-table/vtable/row-navigator.js';
export * from './entity-table/vtable/table-clipboard.js';
export * from './entity-table/vtable/table-factory.js';
export * from './entity-table/vtable/table-keyboard.js';
export * from './entity-table/vtable/table-operations.js';
export * from './entity-table/vtable/table-row-move.js';
export * from './entity-table/vtable/table-theme.js';
export * from './entity-table/vtable/table-tooltip.js';
export * from './entity-table/vtable/vtable-compat.js';

// Query Builder
export * from './query-builder/models/index.js';
export * from './query-builder/services/index.js';
export * from './query-builder/utils/index.js';

export * from './i18n.js';
export * from './localized-metadata.js';
export * from './messages.js';

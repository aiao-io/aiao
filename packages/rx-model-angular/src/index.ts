/**
 * AiaoRx Model Angular - Angular 平台的 AiaoRx 实体组件库
 * 提供实体详情、对话框、表单、列表、表格等 Angular 组件
 * @module @aiao/rx-model-angular
 */
// 类名工具（与 React / Vue 端对称）
export { cn } from '@aiao/rx-model';

// Headless 状态与动作绑定
export * from './headless/bindings';

// Entity Detail Angular
export * from './entity-detail/entity-detail';

// Entity Dialog Angular
export * from './entity-dialog/index';

// Entity Form Angular
export * from './entity-form/rx-entity-form-angular';

// Entity List Angular
export { EntityListComponent } from './entity-list/entity-list.component';

// Entity Table Angular
export * from './entity-table/index';

// Query Builder Angular
export * from './query-builder/index';

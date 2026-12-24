# @aiao/rx-model

Framework-independent entity-model utilities for AiaoRX. The package derives form fields, detail layouts, editable table columns, validation, formatting, and query-builder state from `EntityMetadata`.

It has no Angular, React, or Vue runtime dependency. Use the framework bindings in `@aiao/rx-model-angular`, `@aiao/rx-model-react`, or `@aiao/rx-model-vue` when you need ready-made components.

## Run the workspace example

The model on this branch uses the workspace i18n package. From the repository root, install the locked dependencies and start a demo to see the generated entity UI.

```sh
pnpm install
pnpm nx serve dev-rx-react
```

For Angular or Vue, use `dev-rx-angular` or `dev-rx-vue`. For an application using a published release, follow the dependencies declared by that release of `@aiao/rx-model`.

The default table entry also uses `@visactor/vtable` and `@visactor/vtable-editors`. Use `@aiao/rx-model/headless` when you only need state and actions without VTable.

## Build UI state from metadata

```ts
import { buildDetailTabs, buildEditableColumns, buildFormFields } from '@aiao/rx-model';

const fields = buildFormFields(metadata, 'create');
const columns = buildEditableColumns(metadata);
const tabs = buildDetailTabs(metadata);
```

The headless entry exposes controllers such as `createEntityFormController`, query-builder services, list state, detail state, and QueryTable state. The controller snapshot and actions can be rendered by any UI layer.

```ts
import { createQueryBuilderService, createSchemaFromEntity } from '@aiao/rx-model';

const queryBuilder = createQueryBuilderService({ fields: createSchemaFromEntity(metadata) });
queryBuilder.addRule(null, { field: 'title', operator: 'contains', value: 'draft' });
const query = queryBuilder.toAiaoRxQuery();
```

## Internationalization

Register the bundled catalogs with `@aiao/rx-i18n` when the model UI should follow the application locale.

```ts
import { I18n } from '@aiao/rx-i18n';
import { modelEnMessages, modelMessages } from '@aiao/rx-model';

const i18n = new I18n({
  defaultLocale: 'zh-Hans',
  deviceLocale: navigator.language,
  catalogs: [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }]
});
```

`buildFormFields`, `buildDetailTabs`, and table helpers accept the runtime where their formatting or message behavior needs to track the current locale.

## Framework parity

Angular, React, and Vue bindings share the same metadata, query, validation, and mutation semantics. Framework-specific code is limited to rendering and reactive subscription lifecycles.

Run package tests with:

```bash
pnpm nx test rx-model --run
```

Read the [English entity model guide](https://docs.aiao.io/en/docs/entity-model/) and the [Chinese mirror](https://github.com/aiao-io/aiao/blob/main/packages/rx-model/README.zh-CN.md) for the full API examples.

## Independent list data sources

Angular, React and Vue `EntityList` accept an optional `dataSource` of type `EntityListDataSource`. An application can keep the current AiaoRX provider and publish a separate, complete in-memory projection for one list. Use `loading: true` with empty `records` to show the toolbar and column headers while the first snapshot loads. Replace the snapshot when its records, permissions or history change. Keep `fields`, `filterFields`, `formatters`, `align`, `editable`, `update`, `remove`, `canDelete` and `view` as the same references from one snapshot to the next. The list compares them by reference, so a new array or function in every snapshot makes the table rebuild its columns for every page. Omit `dataSource` to use the existing repository and its history.

The standard toolbar, query builder, grouping, keyboard navigation and table work with both sources. `fields` defines the visible schema. `editable`, `canEdit` and `update` must all allow an edit. `canDelete` and `remove` control deletion. `view` and `create` open the host's business workflows. Enforce permissions again when handling a command. A source without `history` has no undo or redo actions.

### Server-side queries and paging

Add `remote` when the server filters and pages the records. `records` then holds the rows fetched so far, and the list shows them as they are.

```typescript
import type { EntityListDataSource, FilterQuery } from '@aiao/rx-model';

/** What the application knows about the pages fetched so far. */
interface UserPages {
  records: EntityListDataSource['records'];
  loading: boolean;
  error?: string;
  hasMore: boolean;
  loadingMore: boolean;
  fetchFirstPage(query: FilterQuery): void;
  fetchNextPage(): void;
}

// Everything the columns and the filter use lives outside the function, so each snapshot reuses the same references.
const fields: EntityListDataSource['fields'] = [
  { name: 'email', displayName: 'Email', type: 'string' },
  {
    name: 'status',
    displayName: 'Status',
    type: 'enum',
    enum: ['active', 'disabled'],
    enumLabels: { active: 'Active', disabled: 'Disabled' }
  }
];
const filterFields: EntityListDataSource['filterFields'] = [
  { name: 'q', displayName: 'Email or name', type: 'string', operators: ['contains'] },
  { name: 'status', displayName: 'Status', type: 'enum', enum: ['active', 'disabled'], operators: ['='] }
];
const openUser = (id: string): void => {
  location.hash = `/users/${id}`;
};

/** Call it again after each change and publish the result as the new snapshot. */
export const userListSource = (pages: UserPages): EntityListDataSource => ({
  displayName: 'Users',
  fields,
  filterFields,
  flatFilter: true,
  view: openUser,
  records: pages.records,
  loading: pages.loading,
  error: pages.error,
  remote: {
    hasMore: pages.hasMore,
    loadingMore: pages.loadingMore,
    load: query => pages.fetchFirstPage(query),
    loadMore: () => pages.fetchNextPage()
  }
});
```

- `load(query)` runs once with the initial filter when the list appears, then again when the filter changes, the user refreshes, or the list switches to another entity, which applies the current `initialFilter` again. Responses can arrive out of order, so keep only the latest one. Publishing a new snapshot does not trigger a fetch, with one exception under `flatFilter` below.
- `loadMore()` runs at the end of the list while `hasMore` is true, and never while `loading` or `loadingMore` is true. After a failed `load` it does not run either, even if the snapshot keeps the earlier rows, until a new `load` succeeds and `error` is cleared. The toolbar shows a loaded count with a **Load more** button until `hasMore` is false, then the total. The button covers pages that do not fill the table, including an empty one. If it has focus when it goes away, focus moves to the current row, or to **Retry** after a failure.
- `fixedQuery` cannot be combined with `remote`, and the list throws when both are given. Apply a fixed scope, such as one organization, inside `load`.
- Sorting and grouping are hidden, because ordering only the fetched rows would look like ordering all of them.

These options also work without `remote`. `error` appears above the table with a retry button, and `refresh` adds a refresh button for a complete projection. With `remote`, refresh repeats `load` with the current filter, and retry repeats the request that was sent last: `loadMore` after a failed next page, otherwise `load`. `filterFields` lists what can be filtered when that differs from the visible columns. An empty list hides the filter button. `flatFilter` limits the query builder to conditions joined by AND, without groups, each field and operator used once, for servers that take named parameters. A single condition fits whichever way it is joined. If `initialFilter` does not fit, or uses a field that cannot be filtered or an operator that field does not allow, a list with `remote` calls neither `load` nor `loadMore`, shows the reason above the table, and loads once the filter is cleared or corrected. If the fields arrive late, the snapshot that first makes the filter fit triggers that `load`. Values are not checked. `operators` on a field limits its operators and sets the first one as the default.

`formatters` changes how a cell is displayed and receives the value and the whole record, so an amount can use the currency of its own row. The cell, filters and sorting keep the raw value. `align` sets the horizontal alignment of a column and its header, for example `{ amount: 'right' }`. When the list is grouped by a formatted field, the group title uses the text that all rows in the group share, or the raw value when they differ, such as equal amounts in two currencies. Define the `formatters` and `align` objects once and pass the same objects in every snapshot, because a new object rebuilds the columns.

Omit `view` when rows have no details. Return a promise from `view` only when it resolves as the details close: the list then moves focus back to that row. A promise that resolves once the details have opened would take focus away from them. Any other return value is ignored.

The host still provides an AiaoRX instance. An instance with no entities and no connection is enough when every list uses a data source.

See the [order projection](../../rx-admin-template/packages/collaboration/src/client/order-list.ts) for a local command queue with an independent history.

## EntityList toolbar slots

`toolbarStart` follows the title and filtered count. `toolbarEnd` follows the view controls and precedes the create button. Both slots are optional. Keep commands in the toolbar and publish contextual status through the host layout's status bar.

- Angular projects elements with the `toolbarStart` or `toolbarEnd` attribute.
- React accepts `ReactNode` props named `toolbarStart` and `toolbarEnd`.
- Vue accepts `#toolbarStart` and `#toolbarEnd` named slots.

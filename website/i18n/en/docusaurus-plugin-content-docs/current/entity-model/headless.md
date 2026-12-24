# Headless entity capabilities

The headless entry points provide state, actions, and events without creating DOM, and without pulling in Tailwind, daisyUI, or VTable. Consumers own field controls, layout, styling, keyboard, and focus semantics. The default component entry points keep working and reuse the same controllers: the default form, query builder, list (in live mode), and detail use the form, query builder, list, and detail controllers respectively.

## Framework-agnostic form state

Import `createEntityFormController` from `@aiao/rx-model/headless`. Use this subpath when you need to isolate display dependencies; the root entry also exports the default table facilities.

```ts
import { createEntityFormController } from '@aiao/rx-model/headless';

const form = createEntityFormController({ fields, data: { title: 'Initial value', count: 0 }, mode: 'edit' });
const stop = form.subscribe((snapshot, event) => {
  render(snapshot);
  log(event);
});

form.setField('title', inputValue);
const result = form.submit();
if (result.valid) await save(result.data, result.changes);
form.cancel();
stop();
form.dispose();
```

`snapshot` provides `fieldStates`, `fields`, `data`, `initialData`, `errors`, `visibleErrors`, `valid`, `dirty`, `mode`, and `readonly`. `fieldStates` contains each field's config, value, display text, errors, and read-only state. The structured form value in the snapshot is isolated from internal state.

`setField` parses strictly first; on failure it keeps the most recent valid value and exposes the field error, which stays until a valid value is entered for that field, `cancel()`, or a host reset — during that time both `validate()` and `submit()` refuse. On failure, the returned `result` and the concurrently emitted `validationErrors` event contain only this input's parse errors (consistent with the default form's `validationErrors` output); read the form's full errors from `snapshot.errors`, and the full result from the `validationChanged` event emitted by `validate()`. After a parse failure a control should keep showing the field snapshot's `rawInput`, so the user can correct it next to the error; the default form does this, and it cannot be submitted until the input is corrected. If a control can only echo the most recent valid value (e.g. a controlled input bound to `snapshot.data`), call `discardInput(field)` to drop this input so submission validates against the most recent valid value. `setData` / `setEntity` set the host input as the new baseline and clear old errors; `cancel` restores the most recent baseline. `view` mode blocks editing and submission. Consumers release the core instance with `dispose()`.

### When to show field errors

Required fields are already in `errors` the moment a create form opens. Show the user `visibleErrors` instead, which contains only the errors that have been revealed:

- Call `touchField(field)` when the user leaves a field; it reveals the field only if it has an error, and does nothing for valid, read-only, or hidden fields.
- `submit()` and `validate()` reveal every failing field when they do not pass; `submit()` also emits `submitRejected`.
- A field leaves the list as soon as it becomes valid; breaking it again waits for the next reveal. `cancel`, `setData`, and `setMode` clear everything. When the same controller is reopened with identical data, call `resetVisibility()` yourself.

Changes to what is revealed emit `visibilityChanged`. `requestFocus(field)` emits `focusRequested`, and the rendering layer scrolls to and focuses the control; read-only and hidden fields emit nothing.

```ts
input.addEventListener('blur', () => form.touchField('title'));
form.subscribe((snapshot, event) => {
  renderErrors(snapshot.visibleErrors);
  if (event.type === 'focusRequested') controls.get(event.field)?.focus();
});
```

## React

```tsx
import { useEntityForm } from '@aiao/rx-model-react/headless';

function Form({ fields, data }: Props): React.JSX.Element {
  const { controller, snapshot } = useEntityForm({ fields, data, mode: 'edit' });
  return (
    <input
      value={String(snapshot.data.title ?? '')}
      onChange={event => controller.setField('title', event.target.value)}
    />
  );
}
```

Each `use*` hook returns `{ controller, snapshot }`; subscriptions are set up and torn down with the effect, and the external snapshot cache keeps the stable references React needs. The controller lives in component state; the hooks do not call `dispose()`: StrictMode replays, `<Activity>` hiding, and Fast Refresh all tear down and rebuild effects while keeping state, indistinguishable from a real unmount. After being shown again, the same controller's drafts and actions keep working; after unmount the controller is collected with the component, in-flight list queries are not aborted, and late results only write into the detached controller. Field, mode, and relation candidate updates to forms and details keep local drafts; only `data` / `entity` with actual content changes reset the inputs.

## Angular

```ts
import { signal } from '@angular/core';
import { injectEntityForm, injectEntityList } from '@aiao/rx-model-angular/headless';

const source = signal({ fields, data, mode: 'edit' as const });
const form = injectEntityForm(source);
const list = injectEntityList(() => ({ query: activeQuery(), load }));
const title = form.snapshot().data['title'];
```

Call `injectEntityForm`, `injectQueryBuilder`, `injectEntityList`, `injectEntityDetail`, `injectEntityDialog`, or `injectQueryTable` in an injection context. The input can be a plain object, a signal, or a getter returning options; pass a signal/getter when it must follow signal updates. The returned `snapshot()` is a read-only signal, cleaned up automatically when the `DestroyRef` is destroyed. Form/detail inputs compare by content; other configuration updates do not overwrite unsubmitted drafts.

## Vue

```ts
import { reactive } from 'vue';
import { useEntityForm } from '@aiao/rx-model-vue/headless';

const options = reactive({ fields, data, mode: 'edit' as const });
const form = useEntityForm(options);
const title = form.snapshot.value.data['title'];
```

Vue's `use*` composables of the same names return `{ controller, snapshot }`, where `snapshot` is a ref. Pass reactive options to follow input changes; subscriptions and the controller are cleaned up on component unmount.

## Three-framework mapping

The three bindings only sync inputs and subscribe; all state transitions live in the core controllers, and `controller` is the core instance, so actions and events are identical across frameworks. Only the framework idioms differ:

| Core factory (`@aiao/rx-model/headless`) | React (`/headless`) | Angular (`/headless`) | Vue (`/headless`) |
| ---------------------------------------- | ------------------- | --------------------- | ----------------- |
| `createEntityFormController`             | `useEntityForm`     | `injectEntityForm`    | `useEntityForm`   |
| `createQueryBuilderController`           | `useQueryBuilder`   | `injectQueryBuilder`  | `useQueryBuilder` |
| `createEntityListController`             | `useEntityList`     | `injectEntityList`    | `useEntityList`   |
| `createEntityDetailController`           | `useEntityDetail`   | `injectEntityDetail`  | `useEntityDetail` |
| `createEntityDialogController`           | `useEntityDialog`   | `injectEntityDialog`  | `useEntityDialog` |
| `createQueryTableController`             | `useQueryTable`     | `injectQueryTable`    | `useQueryTable`   |

| Aspect      | React                                        | Angular                                                    | Vue                                |
| ----------- | -------------------------------------------- | ---------------------------------------------------------- | ---------------------------------- |
| Result type | `Use*Result`                                 | `Inject*Return`                                            | `Use*Result`                       |
| Snapshot    | `snapshot` (a value, updated on re-render)   | `snapshot()` (read-only signal)                            | `snapshot.value` (shallowRef)      |
| Inputs      | Plain object passed on every render          | Plain object, signal, or getter (`AngularHeadlessOptions`) | Plain object or `reactive` / props |
| Release     | No `dispose()`; reclaimed with the component | `dispose()` when `DestroyRef` fires                        | `dispose()` before unmount         |
| Aliases     | `use*Headless`                               | `inject*Headless`                                          | `use*Headless`                     |

The core factories also have `create*Headless` aliases.

## Query, list, and detail actions

`createQueryBuilderController` reuses the existing `QueryBuilderService`'s grouping, rules, validation, and query conversion; the default query builders on all three frameworks use it too. `setFields` updates field metadata and `setMaxNestingLevel` changes the nesting limit for groups added afterwards; rule operations go through `addRule`, `addGroup`, `updateRule`, `updateGroupCombinator`, `moveItem`, `remove`, and `clear`.

The list and QueryTable `load` receives `{ query, sorts, page, pageSize, signal }` and returns `{ records, total? }`. `setQuery`, `setSorts`, and `setPage` invalidate the old query and clear the old page, doing nothing when the values equal the current ones; call `refresh()` to run the current request. Refreshing the same page keeps the existing records; failures surface through `snapshot.error`. Stale results are never written back; data sources should pass `signal` into their own cancellable requests.

The three framework bindings treat `query`, `sorts`, `page`, `pageSize`, `records`, and `capabilities` as inputs the host can update; through `syncInput()` they forward only the items that actually changed since the last input, applying them in the order query, sorts, paging, records, capabilities: new page records passed in the same batch are not wiped by a subsequent page turn, and re-passing equal inputs does not abort in-flight queries. The controller keeps copies of the query, sorts, and capabilities, so hosts that mutate these objects in place are still recognized when syncing. `load` and the write callbacks are read only at creation.

`create`, `update`, and `remove` use the consumer-provided write callbacks and the `capabilities` passed in. Updates to the same entity run in call order; with a data source, a successful write re-queries. Without a data source, `create` on the first page with no query and no sorts matches the default list's newest-first order: the new record goes first and the page size is kept, with the oldest record pushed off this page removed along with its selection; with a query, sorts, or when not on the first page, the current page is cleared and the host refills the data. Starting a write aborts in-flight queries, and the public `loading` returns to false right after; a failed write only reports through a rejected Promise — it does not write into `snapshot.error` and does not auto re-query; consumers call `setError()` or `refresh()` when needed. Batch `remove` can partially succeed: succeeded items are removed from the current records and selection first, failure reasons are thrown as `AggregateError.errors`, and consumers should inform the user from the actual result and decide whether to refresh. Lists and QueryTable can plug into the same undo/redo history and manual ordering as the default list through the `history` and `reorder` options, with the same availability rules.

Detail `save(onSave)` only hands a valid draft to the persistence callback; instance creation and relation assembly are the consumer's job. When `onSave` returns `false`, nothing was written (for example, a write conflict still awaits the user's choice): the save ends, the detail stays open, no error is recorded, and `saveDeclined` is emitted; `saveEntityDetail(controller, onSave)` reports the save's outcome (`saved` / `invalid` / `declined` / `superseded`), and only `saved` should close the dialog or notify the host. Repeated saves are refused; when the data switches, editing continues, or the session is cancelled or closed during a save, a late success does not overwrite the new draft or re-close the new session. A save failure always rejects the Promise; one that still belongs to the current session is also recorded in the snapshot (see below). `cancel()` resets the draft, `close()` closes the state; your own dialogs should wire both actions plus result handling. The dialog's `setData` compares by content and does not emit `dataChanged` when the data is structurally equal to the most recent one: hosts that rebuild equal-content `data` on every render (e.g. inline objects in React) do not cause re-render loops. Functions in the data compare by reference and must keep stable references.

### Save failures and the error summary

Pass `metadata` when saving, and the controller attributes unique, CHECK, and exclusion constraint rejections to fields, with messages that contain no SQL or physical table names:

```ts
await saveEntityDetail(detail, persist, { metadata: getEntityMetadata(Asset) }).catch(report); // the original error is still thrown

const { issues, summaryVisible, saveFailure } = detail.snapshot;
const besideFields = [...detail.snapshot.form.visibleErrors, ...saveIssueFieldErrors(issues)];
```

- `issues` lists what is still unresolved: revealed validation errors and the save failure, in form order. A constraint that involves several fields is still one entry, and its `fields` lists the ones that can be edited in the form. An entry with empty `fields` is a form-level issue (no permission, lost connection, unknown cause, or only hidden or read-only fields involved) and can only go in the summary. `saveIssueFieldErrors(issues)` expands the save issue per field.
- `summaryVisible` says whether to show the summary. It appears only at the moment a submit fails, when there is more than a single one-field issue, and closes once only one such issue, or none, is left. There are two exceptions: if a relation tab is showing when the submit fails, a single one-field issue opens it too; and it also appears later if the fields involved become read-only or hidden, which leaves the save failure with no field to sit beside. So update it with every snapshot instead of reading it once when a submit fails.
- Call `focusIssues()` after `submitRejected` or `saveFailed`, once the UI has rendered. `'field'` means focus on the only failing field has been requested, `'summary'` means you should focus the summary, and `null` means leave focus alone. When an entry in the summary is activated, call `focusField(field)`; it switches back to the form tab first.
- `saveFailure` is the attribution (`kind`, `fields`, the submitted values, and the original error as `cause`); `error` is the original error. If you save without the detail controller, `attributeEntitySaveFailure(error, data, metadata)` returns the same attribution.

A failure attributed to fields is cleared only by changing one of those fields; changing an unrelated field keeps it. A failure with no fields is cleared by changing any field. Submitting again, cancelling, `setData`, `open()`, and `close()` all clear it, while switching languages or changing the field configuration only rebuilds the message. If the draft changed while a save that later fails was in progress, a failure attributed to fields is shown only when those fields still hold the submitted values, and one with no fields is shown as usual; after a session change nothing is shown.

### Live queries and merged writes

When the list must follow the database in real time, use `watch` instead of `load` (only one of the two): `watch` receives `{ query, sorts, page, pageSize, limit }` and returns a subscribable result stream (an RxJS `Observable` works), each push being the complete result for that window. The controller subscribes when the first listener registers and stops when the last one leaves or on `dispose()`; query, sort, and paging changes resubscribe with the new context, and late pushes from the old stream never land in the list. `loading` is true until the first push. `loadMore()` widens the window by one page (`limit` grows by `pageSize`) and resubscribes, keeping the records already shown; it does nothing while loading or when there is known to be no next page. Without a total, `hasNext` tells whether the window is full. Writes do not re-query; `refresh()` just resubscribes and waits for the next push. The default `EntityList` wires its entity cursor query this way (`createRepositoryListController`: fixed and user conditions ANDed, ordering built from the list view), so its data follows the database in real time.

`queueUpdate(id, changes)` merges the changes queued in the same microtask per row and hands them to `onUpdateMany(rows)` in one write (the default list's cell edits and pastes go through it; `applyEntityRowChanges` writes only the fields that really changed and restores them on failure). Queuing counts as an unfinished write, so reordering is closed until the batch settles.

By default, a query, sort, or paging change clears the selection, and record updates keep only the records still on the current page. `retainSelection: true` keeps the selected ids across those changes, while `select` can still only add records on the current page; the default list uses it, so in the relation picker dialog, checking a row and then filtering for the next one keeps the earlier checks, and confirming outputs the checked entities in the current list.

### Relation tabs in the detail

`buildDetailTabs(metadata, i18n)` produces the same tabs as the default detail: the basic form first, then one `type: 'table'` tab per one-to-many or many-to-many relation, carrying `relationName`, `relatedEntityName`, `relationKind`, and the foreign key or mapped property. Show a relation view with a list controller, taking the fixed condition and the create prefill from the same functions the default detail's relation table uses:

```ts
import {
  buildRelationFixedFormData,
  buildRelationFixedQuery,
  createEntityListController
} from '@aiao/rx-model/headless';

const fixedQuery = buildRelationFixedQuery(tab, entity.id); // one-to-many by foreign key, many-to-many by "mappedProperty.id"
const fixedData = buildRelationFixedFormData(tab, entity.id); // one-to-many prefills the foreign key; undefined for many-to-many
const related = createEntityListController({
  load: async ({ query }) => {
    const user = (query as RuleGroup | undefined)?.rules ?? [];
    const where = { combinator: 'and', rules: [...(fixedQuery?.rules ?? []), ...user] };
    return { records: await firstValueFrom(repository.find({ where })) };
  },
  onCreate: async data => {
    const comment = Object.assign(new Comment(), data, fixedData);
    await comment.save();
    return comment;
  }
});
```

Both functions return `undefined` while the entity has no primary key; do not show the relation view then.

## Integrating into a real app

Each of the three demo apps has a sample page `/headless` driven only through the headless entry points (`pages/headless/` under `apps/dev-rx-{angular,react,vue}/`): the DOM, controls, and styles of the form, filter, list, detail, and dialogs all belong to the page; no default components render. `apps/dev-rx-*-e2e/src/headless-entity.spec.ts` is the same test suite on all three sides, run against the production builds.

The demo apps themselves carry a Tailwind / daisyUI pipeline. Minimal examples that use no such pipeline live in the repository under `scripts/examples/headless-ui/`: one entry each for React, Vue, and Angular, sharing one plain CSS file and an in-memory data source, importing only public entry points (`@aiao/rx`, `@aiao/rx-model/headless`, and each framework's `/headless`), and covering create, filter, list, and detail editing. The Vue example uses render functions and needs no SFC compiler; the Angular example runs under JIT and declares component inputs and outputs with decorators. The release consumer gate installs all three into a consumer outside the workspace, builds them, and runs the full scenario in Chromium (see "Dependency and interaction responsibilities" below).

Points to watch when integrating:

### Query builder fields, operators, and input types

Fields, operators, and input types all come from `/headless`; there is no need to import the root entry for them:

```ts
import { createSchemaFromEntity, getDefaultOperatorRegistry, getInputType, modelText } from '@aiao/rx-model/headless';

const fields = createSchemaFromEntity(getEntityMetadata(Article), {
  fieldFilter: field => ['title', 'viewCount'].includes(field.name)
});
const operators = getDefaultOperatorRegistry().getForField(fields[0]);
const kind = getInputType(field.type, rule.operator, field.enum); // 'string' | 'number' | 'enum' | 'none' …
```

A rule's `value` is recorded exactly as the control passes it; for numeric fields convert the input text to a number before writing.

### Query builder linkage, drop targets, and error location

Which operator a new rule starts from, how changing the field or operator resets the value and the subquery, and how a drop position maps to a group and index are the same functions from `/headless` that the default query builders on all three frameworks call. Use them in custom UIs to get the same results as the default builder:

```ts
import {
  defaultQueryRule,
  defaultQuerySubcondition,
  queryRuleFieldChange,
  queryRuleOperatorChange,
  resolveQueryDrop
} from '@aiao/rx-model/headless';

controller.addRule(groupId, defaultQueryRule(fields[0])); // relation fields start at exists, key-value at null, others at =
controller.updateRule(rule.id, queryRuleFieldChange(fields, name)); // reset operator and value, clear the subquery
controller.updateRule(rule.id, queryRuleOperatorChange(operator)); // exists / null operators clear the value; non-exists clear the subquery
const where = defaultQuerySubcondition(field.relationFields ?? []); // starting point for "add subcondition" on a relation rule

// drop: position is 'before' | 'after' | 'into'; undefined when the target is missing, a rule, or the item itself
const to = resolveQueryDrop(controller.snapshot.state.rootGroup, draggedId, targetId, position);
if (to) controller.moveItem(draggedId, to.groupId, to.index);
```

In the field and operator change results, `where: undefined` is an explicit key: `updateRule` merges by spreading, so leaving the key out of an update you build yourself keeps the old subquery.

Every error in `snapshot.validation.errors` carries `ruleId`. When several rules use the same field, use it to show the error on the rule that failed; errors inside a subquery are attributed to the outer relation rule, with the outer field as a prefix (such as `author.name`).
Capability constraints also come from here via `deriveEntityCapabilities(metadata, { readOnly, grants })` (`grants` is `rx.grants.snapshot`; pass it again when the snapshot changes), passed to the list's `capabilities`; for entities declared with rules, whether a given row can be edited or deleted comes from `deriveRowCapabilities()`, see [Per-row UI derivation](../model-definition/permissions.md#per-row-ui-derivation).

### The create form's baseline

The default components create a draft with `entityManager.instantiate(Entity)` first, keeping the defaults from the entity constructor. The controller's default baseline `createDefaultFormData` sets unfilled fields to `null`, and building an entity from the whole `data` would overwrite those defaults; columns that have a default and are NOT NULL (e.g. `Article.viewCount` in the sample) then fail to write. Use an instantiated draft as the baseline when creating:

```ts
const blank = entityToFormData(rx.entityManager.instantiate(Article), fields);
const form = createEntityFormController({ fields, data: blank, mode: 'create' });
```

Alternatively, persist only the `changes` returned by `submit()`: untouched fields are not in it.

### Internationalization

The controllers do not read the app's translation runtime automatically: the form, detail, and query builder `i18n` option defaults to built-in Chinese. Pass the app's runtime in (each framework's `useI18nRuntime()` from `@aiao/rx-i18n-{react,vue,angular}`) so validation copy follows the app language; display text for built-in operators is translated with `modelText(operator.labelKey, undefined, i18n)`. The published catalogs carry only Chinese; to display English, register the English catalog in the app's runtime — both catalogs come from `/headless`:

```ts
import { modelEnMessages, modelMessages } from '@aiao/rx-model/headless';

const catalogs = [...modelMessages, { locale: 'en', namespace: 'rx-model', messages: modelEnMessages }];
```

When the runtime has `changes$` (the app's `I18n` does), the controllers rebuild already-displayed validation copy in the new language after a language or catalog change — no need to trigger it yourself: the form and query builder re-emit `validationChanged` (the detail forwards through `formChanged`), while data, inputs, and query output stay the same; with no errors to refresh, nothing is rebuilt or notified. Revalidation does not touch drafts, so an in-flight detail save is unaffected. Subscriptions hold only weak references to the controller: when the host does not call `dispose()` (like the React binding, collected with the component after unmount), the subscriptions clean up once the controller is collected.

Display names in field config are yours to build (e.g. the system field names of `buildFormFields(metadata, mode, i18n)`); rebuild them with `setFields` after a language change. `setFields` emits a `reset`, but keeps unresolved parse failures on same-type fields; controls that store input text themselves must not unconditionally clear fields that still have parse errors on `reset`.

### When the list fetches

With `load`, the list controller does not fetch by itself: query, sort, and paging changes only clear the old page, after which you call `refresh()` (with `watch`, the controller subscribes by itself, see above). Do not use the whole snapshot as a dependency; trigger with a serialized request key:

```ts
const key = JSON.stringify([snapshot.query, snapshot.sorts, snapshot.page, snapshot.pageSize]);
useEffect(() => {
  void controller.refresh().catch(() => undefined); // Failures are already written into snapshot.error
}, [controller, key]);
```

### Per-framework notes

- **Angular**: signal inputs are only readable after component instantiation, while `injectEntity*` reads its options immediately in the injection context. When options depend on inputs, create with placeholder options first, then write the real options from an effect (the default form components do the same).
- **All three frameworks**: the detail's `tabs` and `activeTab` are read only at creation; bindings do not sync later changes. When tabs must follow the host, call `controller.setTabs(tabs)`; changed content returns to the first tab. When tabs only show or hide by mode, keep `tabs` unchanged and hide unneeded tabs in your own template.
- **Vue**: the `controller` returned by `useEntity*` must not go into `reactive` / `ref` — ES private fields raise `Cannot read private member`. Use the return value directly.
- **Focus in your own dialogs**: `<dialog>.showModal()` provides focus containment, but the browser does not return focus to the opening element when the dialog unmounts; record `document.activeElement` before opening and call `focus()` yourself on close.

## Dependency and interaction responsibilities

The `/headless` entries of the four public packages are independent build entry points; VTable is an optional peer. Rendering the default `EntityTable` / `QueryTable` or using VTable column utilities still requires installing the table peer. `pnpm verify:headless-consumer` checks the built artifact entries and rejects runtime imports of VTable; when any of the four model packages or that script changes, the CI extras job runs it as well. It reuses the workspace's third-party dependencies. Installing outside the repository is verified by the `model-headless` combination of the release consumer gate (`pnpm nx run @aiao/source:release-consumers -- --combo=model-headless`): real tarballs are installed outside the workspace with npm and with pnpm, without VTable; the four headless entries type-check, bundle, and run in Node, and the three examples under `scripts/examples/headless-ui/` type-check on the consumer side, bundle for the browser, and complete create, filter, and detail editing in Chromium, while the gate checks that the page has only the example's own stylesheet and zero axe violations.

The library only exposes readable state: the form snapshot's `visibleErrors`, the field snapshot's `readonly`, `hidden`, and `config.required`, the detail snapshot's `issues` and `summaryVisible`, the error list returned by `submit()`, and the dialog's open state and result; it renders no elements and sets no ARIA attributes. Consumers wire the rest from that: native labels (`<label for>`) or `aria-label` on controls; `aria-invalid` on a control in error, with `aria-describedby` pointing at the error text; `aria-required` for required fields and disabled controls for read-only fields; when a submit fails, moving focus to the first control in error for a standalone form, or following the result of `focusIssues()` for a detail; submit / cancel keyboard behavior; and, for custom dialogs, initial focus, focus containment, and focus restore on close (`<dialog>.showModal()` covers the first two). The `/headless` sample pages follow this wiring, and `headless-entity.a11y.spec.ts` checks it with axe and focus assertions. See [Styling](styling.md) for the default components' style wiring.

## Incremental migration

1. Switch one form to custom controls first and connect its event handling to the shared controller (use the same-framework example under `scripts/examples/headless-ui/` as a reference).
2. Confirm labels, error associations, keyboard, and focus behavior (see the wiring checklist above), then extend to query, list, and detail.
3. Default components and headless consumers can coexist on one page: the default query builder and a custom UI use the same controller and produce the same query output, the default form reuses the form controller and can also take your own form controller through its `controller` input; the default list keeps its state in a list controller in live mode (with a standalone `dataSource`, the host's data source owns it), and the default detail keeps its tabs, form draft, and save session in a detail controller.
4. Once you no longer need the default components, you can drop the Tailwind / daisyUI pipeline; when you only use the `/headless` entries you do not need to install VTable either.

# @aiao/rx-angular

Angular integration for AiaoRX. The package connects AiaoRX repositories and observables to Angular Signals, dependency injection, change detection, async initialization, infinite scrolling, persisted state, and sync state.

## Install

```bash
pnpm add @aiao/rx @aiao/rx-angular rxjs
```

Angular 22 and RxJS 7.8 are the supported baseline. The database core and the adapter remain separate dependencies.

## Provide a database

```ts
import { bootstrapApplication } from '@angular/platform-browser';
import { provideAiaoRx } from '@aiao/rx-angular';

bootstrapApplication(AppComponent, {
  providers: [provideAiaoRx(database)]
});
```

`provideAiaoRx` accepts an `AiaoRx` instance, a Promise, or a factory returning either. The provider owns and destroys instances it creates from a factory or Promise. An instance supplied by the application remains application-owned.

## Consume queries

- `useGet` reads a single ID.
- `useFindOne` and `useFindOneOrFail` read the first match.
- `useFind` and `useFindAll` read matching rows.
- `useFindByCursor` reads a page.
- `useCount` counts matching rows.

Graph queries (`useGraphNeighbors`, `useCountNeighbors`, `useGraphPaths`) are not part of this package; [`@aiao/rx-plugin-graph-angular`](../rx-plugin-graph-angular/README.md) provides them. Tree queries come from [`@aiao/rx-plugin-tree-angular`](../rx-plugin-tree-angular/README.md).

```ts
import { Component } from '@angular/core';
import { useFind, useGet, useCount } from '@aiao/rx-angular';

@Component({
  template: `{{ todos.value().length }} todos`
})
export class TodoPage {
  readonly todos = useFind(Todo, { where: { combinator: 'and', rules: [] } });
  readonly todo = useGet(Todo, '00000000-0000-4000-8000-000000000001');
  readonly count = useCount(Todo, { where: { combinator: 'and', rules: [] } });
}
```

The Angular query APIs mirror the React hooks and Vue composables. `useAction`, `useInfiniteScroll`, `usePersistedState`, `useSyncState`, and `AiaoRxEntityChangeDirective` cover the corresponding interaction and lifecycle cases.

Run package tests with:

```bash
pnpm  nx test rx-angular --run
```

Read the [English Angular guide](https://docs.aiao.io/en/docs/frameworks/angular) and the [Chinese mirror](https://github.com/aiao-io/aiao/blob/main/packages/rx-angular/README.zh-CN.md) for the full API.

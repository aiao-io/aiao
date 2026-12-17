# Angular integration

`@aiao/rx-angular` exposes Angular services, Signals, and directives for AiaoRX.

## Install

```bash npm2yarn
npm install @aiao/rx @aiao/rx-angular
```

## Provide the database

```typescript
import type { ApplicationConfig } from '@angular/core';
import { provideAiaoRx } from '@aiao/rx-angular';

export const appConfig: ApplicationConfig = {
  providers: [provideAiaoRx(rx)]
};
```

`provideAiaoRx` accepts an instance, a Promise, or a factory returning either value. The factory runs in the Angular injection context.

## Read reactive data

Inject `AiaoRx` for imperative operations and use the query helpers for Signals-backed component state.

```typescript
import { Component } from '@angular/core';
import { useFindAll } from '@aiao/rx-angular';

@Component({
  template: `@for (todo of todos.value(); track todo.id) {
    <p>{{ todo.title }}</p>
  }`
})
export class TodoListComponent {
  readonly todos = useFindAll(Todo, {
    where: { combinator: 'and', rules: [] }
  });
}
```

See the [Angular API reference](/api/rx-angular/README.md) for providers, query helpers, and lifecycle behavior.

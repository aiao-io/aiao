---
sidebar_label: 'AngularHeadlessOptions⟨T⟩'
---

# AngularHeadlessOptions`<T>`

```ts
type AngularHeadlessOptions<T> = T | Signal<T> | (() => T);
```

Defined in: [rx-model-angular/src/headless/bindings.ts:38](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model-angular/src/headless/bindings.ts#L38)

Angular 输入可以是普通快照、signal 或返回快照的 getter。

## Type Parameters

| Type Parameter                    |
| --------------------------------- |
| <a id="type-parameter-t"></a> `T` |

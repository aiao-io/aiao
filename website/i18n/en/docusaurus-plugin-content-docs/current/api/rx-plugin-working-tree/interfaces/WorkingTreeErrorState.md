# WorkingTreeErrorState

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:85](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L85)

调用抛错；错误已归一化成 `Error`，原实例原样透传。

## Properties

### error \{#error\}

```ts
readonly error: Error;
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L90)

抛出来的错误；`instanceof` 与 `code` 都保留

---

### phase \{#phase\}

```ts
readonly phase: "error";
```

Defined in: [rx-plugin-working-tree/src/working-tree/async-state.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-working-tree/src/working-tree/async-state.ts#L87)

判别位

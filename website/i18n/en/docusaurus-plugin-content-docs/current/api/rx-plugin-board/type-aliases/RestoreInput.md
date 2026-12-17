# RestoreInput

```ts
type RestoreInput =
  | {
      kind: 'choose_restore';
    }
  | {
      kind: 'archive_selected';
      targetDbName: string;
    }
  | {
      kind: 'cancel';
    }
  | {
      kind: 'restore_succeeded';
    }
  | {
      kind: 'readback_succeeded';
    }
  | {
      kind: 'archive_invalid';
      reason: string;
    }
  | {
      kind: 'restore_failed';
      reason: string;
    }
  | {
      kind: 'readback_failed';
      reason: string;
    };
```

Defined in: [rx-plugin-board/src/restore-machine.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-plugin-board/src/restore-machine.ts#L14)

状态机输入（宿主把用户动作与执行结果翻译成输入）。

## Union Members

### Type Literal

```ts
{
  kind: 'choose_restore';
}
```

---

### Type Literal

```ts
{
  kind: 'archive_selected';
  targetDbName: string;
}
```

已选定归档并生成了本次恢复的目标库名（宿主据此写恢复中标记与目标记录）。

---

### Type Literal

```ts
{
  kind: 'cancel';
}
```

---

### Type Literal

```ts
{
  kind: 'restore_succeeded';
}
```

---

### Type Literal

```ts
{
  kind: 'readback_succeeded';
}
```

---

### Type Literal

```ts
{
  kind: 'archive_invalid';
  reason: string;
}
```

---

### Type Literal

```ts
{
  kind: 'restore_failed';
  reason: string;
}
```

---

### Type Literal

```ts
{
  kind: 'readback_failed';
  reason: string;
}
```

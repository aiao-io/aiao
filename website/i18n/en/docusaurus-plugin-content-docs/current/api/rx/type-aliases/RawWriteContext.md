# RawWriteContext

```ts
type RawWriteContext =
  | {
      capabilityEnabled: false;
    }
  | {
      capabilityEnabled: true;
      gate: RawWriteGate;
    };
```

Defined in: [rx/src/capture/raw-write-gate.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/raw-write-gate.ts#L45)

某个适配器实例当前的 raw 写判定上下文（adapter-contract.md §2）

## Union Members

### Type Literal

```ts
{
  capabilityEnabled: false;
}
```

#### capabilityEnabled

```ts
readonly capabilityEnabled: false;
```

这个数据库没有启用提交能力；raw 写无条件放行

---

### Type Literal

```ts
{
  capabilityEnabled: true;
  gate: RawWriteGate;
}
```

#### capabilityEnabled

```ts
readonly capabilityEnabled: true;
```

这个数据库启用了提交能力

#### gate

```ts
readonly gate: RawWriteGate;
```

判定入口；来自装在这个适配器上的捕获运行时

## Remarks

由 `AiaoRxAdapterLocalBase.workingTreeRawWriteContext` 交出，适配器原样转给 [gateRawWrite](/api/rx/functions/gateRawWrite.md)，
中途不拆开、不补字段。六个适配器需要写对的因此只有「把它转给门」这一句，
「能力位怎么算」「判定去哪找」两个真正容易写歪的问题一次都不会落到它们头上。

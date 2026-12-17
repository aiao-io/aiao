# WorkingTreeCaptureMountPoint

Defined in: [rx/src/capture/capture-mount-points.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-mount-points.ts#L58)

一条必须挂载工作树捕获的写原语。

## Remarks

`method` 窄到 `keyof RawWritePrimitives`：登记一个不存在的原语、或原语改名后忘了改这里，
都是**编译错误**而不是一条静默失配的规则。

## Extends

- [`WorkingTreeWritePrimitiveSignature`](/api/rx/interfaces/WorkingTreeWritePrimitiveSignature.md)

## Properties

### host \{#host\}

```ts
readonly host: string;
```

Defined in: [rx/src/capture/capture-mount-points.ts:39](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-mount-points.ts#L39)

声明该方法的抽象基类名

#### Inherited from

[`WorkingTreeWritePrimitiveSignature`](/api/rx/interfaces/WorkingTreeWritePrimitiveSignature.md).[`host`](/api/rx/interfaces/WorkingTreeWritePrimitiveSignature.md#host)

---

### method \{#method\}

```ts
readonly method: keyof RawWritePrimitives;
```

Defined in: [rx/src/capture/capture-mount-points.ts:63](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-mount-points.ts#L63)

这一行挂的是哪个写原语

#### Overrides

[`WorkingTreeWritePrimitiveSignature`](/api/rx/interfaces/WorkingTreeWritePrimitiveSignature.md).[`method`](/api/rx/interfaces/WorkingTreeWritePrimitiveSignature.md#method)

---

### ordinal \{#ordinal\}

```ts
readonly ordinal: WorkingTreeCaptureMountPointOrdinal;
```

Defined in: [rx/src/capture/capture-mount-points.ts:60](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-mount-points.ts#L60)

对应契约 §1 表格的第几行

---

### parameters \{#parameters\}

```ts
readonly parameters: readonly string[];
```

Defined in: [rx/src/capture/capture-mount-points.ts:45](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-mount-points.ts#L45)

形参名，按声明顺序；可选标记与类型不参与

#### Inherited from

[`WorkingTreeWritePrimitiveSignature`](/api/rx/interfaces/WorkingTreeWritePrimitiveSignature.md).[`parameters`](/api/rx/interfaces/WorkingTreeWritePrimitiveSignature.md#parameters)

---

### why \{#why\}

```ts
readonly why: string;
```

Defined in: [rx/src/capture/capture-mount-points.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/capture/capture-mount-points.ts#L66)

为什么必须挂——注册表本身要能当文档读

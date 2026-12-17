# WorkingTreeCaptureMountPoint

Defined in: packages/rx/dist/capture/capture-mount-points.d.ts:33

一条必须挂载工作树捕获的写原语。

## Remarks

`method` 窄到 `keyof RawWritePrimitives`：登记一个不存在的原语、或原语改名后忘了改这里，
都是**编译错误**而不是一条静默失配的规则。

## Extends

- [`WorkingTreeWritePrimitiveSignature`](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md)

## Properties

### host \{#host\}

```ts
readonly host: string;
```

Defined in: packages/rx/dist/capture/capture-mount-points.d.ts:18

声明该方法的抽象基类名

#### Inherited from

[`WorkingTreeWritePrimitiveSignature`](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md).[`host`](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md#host)

---

### method \{#method\}

```ts
readonly method: keyof RawWritePrimitives;
```

Defined in: packages/rx/dist/capture/capture-mount-points.d.ts:37

这一行挂的是哪个写原语

#### Overrides

[`WorkingTreeWritePrimitiveSignature`](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md).[`method`](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md#method)

---

### ordinal \{#ordinal\}

```ts
readonly ordinal: WorkingTreeCaptureMountPointOrdinal;
```

Defined in: packages/rx/dist/capture/capture-mount-points.d.ts:35

对应契约 §1 表格的第几行

---

### parameters \{#parameters\}

```ts
readonly parameters: readonly string[];
```

Defined in: packages/rx/dist/capture/capture-mount-points.d.ts:22

形参名，按声明顺序；可选标记与类型不参与

#### Inherited from

[`WorkingTreeWritePrimitiveSignature`](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md).[`parameters`](/api/rx-plugin-working-tree/interfaces/WorkingTreeWritePrimitiveSignature.md#parameters)

---

### why \{#why\}

```ts
readonly why: string;
```

Defined in: packages/rx/dist/capture/capture-mount-points.d.ts:39

为什么必须挂——注册表本身要能当文档读

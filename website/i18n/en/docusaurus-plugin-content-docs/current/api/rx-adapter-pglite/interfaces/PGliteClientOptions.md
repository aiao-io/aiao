# PGliteClientOptions

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:55](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L55)

PGlite 客户端配置选项
扩展自 PGlite 原生配置

## Extends

- `PGliteOptions`

## Properties

### database? \{#database\}

```ts
database?: string;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:501

#### Inherited from

`PGliteOptions.database`

---

### dataDir? \{#datadir\}

```ts
dataDir?: string;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:499

#### Inherited from

`PGliteOptions.dataDir`

---

### debug? \{#debug\}

```ts
debug?: DebugLevel;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:503

#### Inherited from

`PGliteOptions.debug`

---

### extensions? \{#extensions\}

```ts
extensions?: Extensions;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:505

#### Inherited from

`PGliteOptions.extensions`

---

### fs? \{#fs\}

```ts
fs?: Filesystem;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:502

#### Inherited from

`PGliteOptions.fs`

---

### fsBundle? \{#fsbundle\}

```ts
fsBundle?: File | Blob;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:511

#### Inherited from

`PGliteOptions.fsBundle`

---

### icuDataDir? \{#icudatadir\}

```ts
icuDataDir?: File | Blob;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:507

#### Inherited from

`PGliteOptions.icuDataDir`

---

### initDbStartParams? \{#initdbstartparams\}

```ts
initDbStartParams?: string[];
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:515

#### Inherited from

`PGliteOptions.initDbStartParams`

---

### initdbWasmModule? \{#initdbwasmmodule\}

```ts
initdbWasmModule?: Module;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:510

#### Inherited from

`PGliteOptions.initdbWasmModule`

---

### initialMemory? \{#initialmemory\}

```ts
initialMemory?: number;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:508

#### Inherited from

`PGliteOptions.initialMemory`

---

### loadDataDir? \{#loaddatadir\}

```ts
loadDataDir?: File | Blob;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:506

#### Inherited from

`PGliteOptions.loadDataDir`

---

### noInitDb? \{#noinitdb\}

```ts
noInitDb?: boolean;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:498

#### Inherited from

`PGliteOptions.noInitDb`

---

### onStderr? \{#onstderr\}

```ts
onStderr?: (text) => boolean;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:518

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `text`    | `string` |

#### Returns

`boolean`

#### Inherited from

`PGliteOptions.onStderr`

---

### onStdout? \{#onstdout\}

```ts
onStdout?: (text) => boolean;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:517

#### Parameters

| Parameter | Type     |
| --------- | -------- |
| `text`    | `string` |

#### Returns

`boolean`

#### Inherited from

`PGliteOptions.onStdout`

---

### parsers? \{#parsers\}

```ts
parsers?: ParserOptions;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:512

#### Inherited from

`PGliteOptions.parsers`

---

### pgliteWasmModule? \{#pglitewasmmodule\}

```ts
pgliteWasmModule?: Module;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:509

#### Inherited from

`PGliteOptions.pgliteWasmModule`

---

### postgresqlconf? \{#postgresqlconf\}

```ts
postgresqlconf?: string | string[];
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:516

#### Inherited from

`PGliteOptions.postgresqlconf`

---

### relaxedDurability? \{#relaxeddurability\}

```ts
relaxedDurability?: boolean;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:504

#### Inherited from

`PGliteOptions.relaxedDurability`

---

### repositories? \{#repositories\}

```ts
repositories?: Record<string, AdapterRepositoryConstructor<AiaoRxAdapterPGlite>>;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:76](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L76)

追加的适配器仓储（插件轴）：`BomRepository` 等自定义仓储名 → 构造器。
与 SQLite 适配器的同名字段同口径（main 双轴注册：门面轴决定公开面、适配器轴执行 SQL）。

---

### restoredDatabase? \{#restoreddatabase\}

```ts
restoredDatabase?: PGliteRestoredDatabase;
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:70](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L70)

领取 [restorePGliteDatabase](/api/rx-adapter-pglite/functions/restorePGliteDatabase.md) 恢复到内存目标得到的数据库，代替新建空库。

#### Remarks

只能配合内存存储使用；句柄只能被领取一次，且只能被恢复时校验过的那个 AiaoRx 实例、以同一组扩展领取。

---

### serializers? \{#serializers\}

```ts
serializers?: SerializerOptions;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:513

#### Inherited from

`PGliteOptions.serializers`

---

### startParams? \{#startparams\}

```ts
startParams?: string[];
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:514

#### Inherited from

`PGliteOptions.startParams`

---

### store? \{#store\}

```ts
store?: "memory" | "idb";
```

Defined in: [rx-adapter-pglite/src/pglite.interface.ts:62](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-pglite/src/pglite.interface.ts#L62)

存储类型

- 'memory': 内存存储
- 'idb': IndexedDB 存储
  显式传入 dataDir 时，优先使用 dataDir

---

### username? \{#username\}

```ts
username?: string;
```

Defined in: node\_modules/.pnpm/@electric-sql+pglite@0.5.12/node\_modules/@electric-sql/pglite/dist/pglite-C1eAkqkG.d.ts:500

#### Inherited from

`PGliteOptions.username`

# EntityWriteGuard

Defined in: [rx-model/src/entity-detail/write-conflict.ts:208](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L208)

一个表单会话的写入守卫

## Remarks

打开表单（建草稿或加载出实例）时造一个，保存一律经 [save](#save)。守卫记住打开时的预期分支与基线，
被拒之后保留冲突现场与已有的选择，直到保存成功。

## Example

```ts
const guard = new EntityWriteGuard(rx, instance, 'edit');
const outcome = await guard.save();
if (outcome.kind === 'conflict') render(guard.view(fields, i18n));
```

## Constructors

### Constructor

```ts
new EntityWriteGuard(
   rx,
   entity,
   mode
): EntityWriteGuard;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:234](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L234)

#### Parameters

| Parameter | Type                                  | Description                              |
| --------- | ------------------------------------- | ---------------------------------------- |
| `rx`      | [`AiaoRx`](/api/rx/classes/AiaoRx.md) | 实体所在的库                             |
| `entity`  | `object`                              | 表单编辑的实体（草稿或已加载的实例）     |
| `mode`    | `"create"` \| `"edit"`                | `edit` 拍下基线；`create` 只核对预期分支 |

#### Returns

`EntityWriteGuard`

## Accessors

### canSave \{#cansave\}

#### Get Signature

```ts
get canSave(): boolean;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:225](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L225)

冲突字段都已选定（没有冲突时为 `true`）

##### Returns

`boolean`

---

### hasConflict \{#hasconflict\}

#### Get Signature

```ts
get hasConflict(): boolean;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:220](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L220)

有待处理的冲突

##### Returns

`boolean`

## Methods

### choose() \{#choose\}

```ts
choose(field, choice): void;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:272](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L272)

选定一个冲突字段

#### Parameters

| Parameter | Type                                                                                   | Description              |
| --------- | -------------------------------------------------------------------------------------- | ------------------------ |
| `field`   | `string`                                                                               | 字段名                   |
| `choice`  | [`EntityWriteConflictChoice`](/api/rx-model/type-aliases/EntityWriteConflictChoice.md) | 保留当前值或使用我的修改 |

#### Returns

`void`

#### Remarks

选择只记下，保存时才落到实体上：选错了可以改，取消表单时实体不会被半截改动污染。

---

### renewExpectedBranch() \{#renewexpectedbranch\}

```ts
renewExpectedBranch(position, anyBranch?): Promise<void>;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:256](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L256)

库回到这张表单打开时的那条分支之后，按此刻的激活次数重新记下预期分支（[renewEntityWriteExpectations](/api/rx-model/functions/renewEntityWriteExpectations.md) 调用）

#### Parameters

| Parameter    | Type                                                                           | Default value | Description                                              |
| ------------ | ------------------------------------------------------------------------------ | ------------- | -------------------------------------------------------- |
| `position`   | [`WorkingTreeExpectedBranch`](/api/rx/interfaces/WorkingTreeExpectedBranch.md) | `undefined`   | 库此刻的位置                                             |
| `anyBranch?` | `boolean`                                                                      | `false`       | 宿主确认这张表单是为此刻的分支填的：不看打开时记下的分支 |

#### Returns

`Promise`&lt;`void`&gt;

#### Remarks

默认打开时记下的分支与此刻的不是同一条时不动：表单不是为这条分支填的。

---

### save() \{#save\}

```ts
save(): Promise<EntityWriteOutcome>;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:327](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L327)

带前置条件保存

#### Returns

`Promise`&lt;[`EntityWriteOutcome`](/api/rx-model/type-aliases/EntityWriteOutcome.md)&gt;

见 [EntityWriteOutcome](/api/rx-model/type-aliases/EntityWriteOutcome.md)；冲突还没全部选定时直接回 `conflict`，不发写

#### Remarks

有冲突时先把选择落到实体上：「保留当前值」把字段改回拒绝时读到的值，「使用我的修改」不动；
基线换成拒绝时读到的整条记录。两种都还走同一条前置条件，所以选定之后记录又被改了会再次被拒，不会静默覆盖。

---

### view() \{#view\}

```ts
view(formFields, i18n?):
  | EntityWriteConflictView
  | null;
```

Defined in: [rx-model/src/entity-detail/write-conflict.ts:283](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-model/src/entity-detail/write-conflict.ts#L283)

冲突区的呈现

#### Parameters

| Parameter    | Type                                                                        | Description                          |
| ------------ | --------------------------------------------------------------------------- | ------------------------------------ |
| `formFields` | readonly [`FormFieldConfig`](/api/rx-model/interfaces/FormFieldConfig.md)[] | 表单字段配置（取显示名、类型与格式） |
| `i18n?`      | [`ModelI18n`](/api/rx-model/interfaces/ModelI18n.md)                        | 文案运行时                           |

#### Returns

\| [`EntityWriteConflictView`](/api/rx-model/interfaces/EntityWriteConflictView.md)
\| `null`

没有冲突时为 `null`

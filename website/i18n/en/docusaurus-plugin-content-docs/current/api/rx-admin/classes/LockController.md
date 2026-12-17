# LockController

Defined in: [rx-admin/src/widgets/lock.ts:72](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L72)

锁屏：遮住界面，密码解锁。

## Remarks

这是「防偷看」而不是安全边界：密码哈希与锁定状态都在本机存储里，数据本身并未加密。
锁定状态持久化并跨标签同步，刷新页面或新开标签不能绕过。

## Constructors

### Constructor

```ts
new LockController(options): LockController;
```

Defined in: [rx-admin/src/widgets/lock.ts:87](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L87)

创建控制器并读取已保存的锁定状态。

#### Parameters

| Parameter | Type                                                                         | Description          |
| --------- | ---------------------------------------------------------------------------- | -------------------- |
| `options` | [`LockControllerOptions`](/api/rx-admin/interfaces/LockControllerOptions.md) | 存储、哈希器与宿主。 |

#### Returns

`LockController`

## Accessors

### locked \{#locked\}

#### Get Signature

```ts
get locked(): ReadableStore<boolean>;
```

Defined in: [rx-admin/src/widgets/lock.ts:79](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L79)

是否处于锁定状态。

##### Returns

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;`boolean`&gt;

## Methods

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-admin/src/widgets/lock.ts:146](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L146)

停止跨标签监听。

#### Returns

`void`

---

### hasPassword() \{#haspassword\}

```ts
hasPassword(): boolean;
```

Defined in: [rx-admin/src/widgets/lock.ts:96](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L96)

是否已设置锁屏密码；未设置时锁屏界面要求先设置。

#### Returns

`boolean`

---

### lock() \{#lock\}

```ts
lock(): void;
```

Defined in: [rx-admin/src/widgets/lock.ts:101](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L101)

锁定界面。

#### Returns

`void`

---

### resetPassword() \{#resetpassword\}

```ts
resetPassword(): void;
```

Defined in: [rx-admin/src/widgets/lock.ts:140](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L140)

忘记密码：清除密码并解锁。数据不受影响。

#### Returns

`void`

---

### setPassword() \{#setpassword\}

```ts
setPassword(password): Promise<void>;
```

Defined in: [rx-admin/src/widgets/lock.ts:111](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L111)

设置（或更换）锁屏密码并解锁。

#### Parameters

| Parameter  | Type     | Description |
| ---------- | -------- | ----------- |
| `password` | `string` | 明文密码。  |

#### Returns

`Promise`&lt;`void`&gt;

#### Throws

密码为空，或环境缺少 Web Crypto 时抛错。

---

### unlock() \{#unlock\}

```ts
unlock(): void;
```

Defined in: [rx-admin/src/widgets/lock.ts:134](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L134)

直接解锁（不校验）。

#### Returns

`void`

---

### unlockWith() \{#unlockwith\}

```ts
unlockWith(password): Promise<boolean>;
```

Defined in: [rx-admin/src/widgets/lock.ts:124](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/lock.ts#L124)

校验密码并解锁。

#### Parameters

| Parameter  | Type     | Description |
| ---------- | -------- | ----------- |
| `password` | `string` | 明文密码。  |

#### Returns

`Promise`&lt;`boolean`&gt;

正确并已解锁为 `true`；未设置密码或错误为 `false`。

# FullscreenController

Defined in: [rx-admin/src/widgets/fullscreen.ts:46](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/fullscreen.ts#L46)

浏览器全屏控制，状态随 `fullscreenchange` 同步（Esc 退出也能感知）。

## Remarks

浏览器可能在无用户手势、iframe 权限不足或宿主视图不支持时拒绝全屏请求（Promise
拒绝甚至永不响应）。控制器把这些情况收敛为 `unsupported` 状态而不是抛出未处理
错误，按钮据此禁用并提示用户当前环境不可用。

## Constructors

### Constructor

```ts
new FullscreenController(document): FullscreenController;
```

Defined in: [rx-admin/src/widgets/fullscreen.ts:66](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/fullscreen.ts#L66)

创建控制器。

#### Parameters

| Parameter  | Type                                                                                  | Description                                            |
| ---------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `document` | [`FullscreenDocument`](/api/rx-admin/interfaces/FullscreenDocument.md) \| `undefined` | 文档；缺省（SSR / 测试）时切换为空操作并标记为不支持。 |

#### Returns

`FullscreenController`

## Accessors

### isFullscreen \{#isfullscreen\}

#### Get Signature

```ts
get isFullscreen(): ReadableStore<boolean>;
```

Defined in: [rx-admin/src/widgets/fullscreen.ts:53](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/fullscreen.ts#L53)

是否处于全屏。

##### Returns

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;`boolean`&gt;

---

### unsupported \{#unsupported\}

#### Get Signature

```ts
get unsupported(): ReadableStore<boolean>;
```

Defined in: [rx-admin/src/widgets/fullscreen.ts:58](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/fullscreen.ts#L58)

环境当前是否无法使用全屏：能力缺失，或最近一次切换被拒绝 / 无响应。

##### Returns

[`ReadableStore`](/api/rx-admin/interfaces/ReadableStore.md)&lt;`boolean`&gt;

## Methods

### destroy() \{#destroy\}

```ts
destroy(): void;
```

Defined in: [rx-admin/src/widgets/fullscreen.ts:90](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/fullscreen.ts#L90)

停止监听。

#### Returns

`void`

---

### toggle() \{#toggle\}

```ts
toggle(): Promise<void>;
```

Defined in: [rx-admin/src/widgets/fullscreen.ts:75](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/widgets/fullscreen.ts#L75)

进入或退出全屏。

#### Returns

`Promise`&lt;`void`&gt;

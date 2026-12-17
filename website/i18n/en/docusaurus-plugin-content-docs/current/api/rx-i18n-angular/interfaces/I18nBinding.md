# I18nBinding

Defined in: [rx-i18n-angular/src/use-i18n.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n-angular/src/use-i18n.ts#L9)

Angular 原生响应式国际化绑定。

## Extends

- `Pick`&lt;[`I18n`](/api/rx-i18n/classes/I18n.md),
  \| `"t"`
  \| `"resolve"`
  \| `"setLocale"`
  \| `"formatNumber"`
  \| `"formatDate"`
  \| `"formatRelativeTime"`&gt;

## Properties

### availableLocales \{#availablelocales\}

```ts
readonly availableLocales: Signal<string[]>;
```

Defined in: [rx-i18n-angular/src/use-i18n.ts:16](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n-angular/src/use-i18n.ts#L16)

已注册目录的语言集合。

---

### formatDate \{#formatdate\}

```ts
formatDate: (value, options?) => string;
```

Defined in: packages/rx-i18n/dist/i18n.d.ts:129

用当前语言格式化日期。

#### Parameters

| Parameter  | Type                    | Description                     |
| ---------- | ----------------------- | ------------------------------- |
| `value`    | `Date`                  | 要显示的日期。                  |
| `options?` | `DateTimeFormatOptions` | 平台 Intl.DateTimeFormat 选项。 |

#### Returns

`string`

本地化日期。

#### Inherited from

`Pick.formatDate`

---

### formatNumber \{#formatnumber\}

```ts
formatNumber: (value, options?) => string;
```

Defined in: packages/rx-i18n/dist/i18n.d.ts:122

用当前语言格式化数字。

#### Parameters

| Parameter  | Type                  | Description                   |
| ---------- | --------------------- | ----------------------------- |
| `value`    | `number`              | 要显示的数字。                |
| `options?` | `NumberFormatOptions` | 平台 Intl.NumberFormat 选项。 |

#### Returns

`string`

本地化数字。

#### Inherited from

`Pick.formatNumber`

---

### formatRelativeTime \{#formatrelativetime\}

```ts
formatRelativeTime: (value, unit, options?) => string;
```

Defined in: packages/rx-i18n/dist/i18n.d.ts:137

用当前语言格式化相对时间。

#### Parameters

| Parameter  | Type                        | Description                         |
| ---------- | --------------------------- | ----------------------------------- |
| `value`    | `number`                    | 相对于当前时间的数量。              |
| `unit`     | `RelativeTimeFormatUnit`    | 时间单位。                          |
| `options?` | `RelativeTimeFormatOptions` | 平台 Intl.RelativeTimeFormat 选项。 |

#### Returns

`string`

本地化相对时间。

#### Inherited from

`Pick.formatRelativeTime`

---

### locale \{#locale\}

```ts
readonly locale: Signal<string>;
```

Defined in: [rx-i18n-angular/src/use-i18n.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-i18n-angular/src/use-i18n.ts#L14)

当前生效语言。

---

### resolve \{#resolve\}

```ts
resolve: (key, namespace?) => ResolvedMessage;
```

Defined in: packages/rx-i18n/dist/i18n.d.ts:106

根据共享回退链解析源文案与来源。

#### Parameters

| Parameter    | Type     | Description                      |
| ------------ | -------- | -------------------------------- |
| `key`        | `string` | 消息 key。                       |
| `namespace?` | `string` | 消息命名空间，缺省使用构造选项。 |

#### Returns

[`ResolvedMessage`](/api/rx-i18n/interfaces/ResolvedMessage.md)

首个命中的源文案；未命中时 value 为 undefined。

#### Inherited from

`Pick.resolve`

---

### setLocale \{#setlocale\}

```ts
setLocale: locale => Promise<void>;
```

Defined in: packages/rx-i18n/dist/i18n.d.ts:71

将用户语言偏好写入一次本地事务；无库模式立即更新内存状态。

#### Parameters

| Parameter | Type     | Description              |
| --------- | -------- | ------------------------ |
| `locale`  | `string` | 有效的 BCP 47 语言标签。 |

#### Returns

`Promise`&lt;`void`&gt;

当前运行时刷新完成后完成，其他运行时经响应式查询异步跟随。

#### Inherited from

`Pick.setLocale`

---

### t \{#t\}

```ts
t: (key, params?, namespace?) => string;
```

Defined in: packages/rx-i18n/dist/i18n.d.ts:115

格式化 ICU 消息，全链缺失时返回 key 并记录本地诊断。

#### Parameters

| Parameter    | Type                                | Description                      |
| ------------ | ----------------------------------- | -------------------------------- |
| `key`        | `string`                            | 消息 key。                       |
| `params?`    | `Record`&lt;`string`, `unknown`&gt; | ICU 插值、复数或 select 参数。   |
| `namespace?` | `string`                            | 消息命名空间，缺省使用构造选项。 |

#### Returns

`string`

纯文本格式化结果。

#### Throws

ICU 参数缺失或不支持参数值类型时抛错。

#### Inherited from

`Pick.t`

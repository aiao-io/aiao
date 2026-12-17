# parseEntityRecordValues()

```ts
function parseEntityRecordValues(metadata, raw): Record<string, unknown>;
```

Defined in: [rx/src/entity/entity-value.utils.ts:186](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/entity-value.utils.ts#L186)

按实体元数据把一整条原始记录解码成实体侧的运行时值。

## Parameters

| Parameter  | Type                                                       | Description                                 |
| ---------- | ---------------------------------------------------------- | ------------------------------------------- |
| `metadata` | [`EntityMetadata`](/api/rx/type-aliases/EntityMetadata.md) | 实体元数据；决定每个键按哪种类型解码        |
| `raw`      | `Readonly`&lt;`Record`&lt;`string`, `unknown`&gt;&gt;      | 原始记录，典型来源是远端 REST 响应这类 JSON |

## Returns

`Record`&lt;`string`, `unknown`&gt;

新对象；**只含 `raw` 里出现过的键**

## Throws

当某个已声明属性的类型不是 [EntityFieldTypeName](/api/rx/type-aliases/EntityFieldTypeName.md) 的成员时，
由 [parseEntityFieldValue](/api/rx/functions/parseEntityFieldValue.md) 抛出

## Remarks

服务于「远端 JSON 直接盖到实体实例上」这一类边界。JSON 没有 `Date`，日期在线上是 ISO 串；
原样 `Object.assign` 过去，`entity.updatedAt` 就从 `Date` 变成了 `string`，而
`PropertyType.date` 的运行时契约是 `Date`（见 [parseEntityFieldValue](/api/rx/functions/parseEntityFieldValue.md) 的 date 分支）。
下游按契约直接调 `.toISOString()` 就地抛错 —— 在模板渲染里这一抛会提交抛之前的绑定、
跳过之后的，留下半行更新过的 DOM。

三条刻意的边界：

- **不补键**。只映射 `raw` 自身的可枚举键，缺席的字段一个都不添。`parseEntityFieldValue`
  把 `undefined` 归一化成 `null`，补键等于拿 `null` 覆盖实体上本来好好的值。
- **元数据以外的键原样透传**。`__etag` 这类随响应捎带的东西不属于任何已声明属性，
  本函数无从解释它，替调用方猜一个类型比留着不动更糟。
- **唯独 `__proto__` 不透传**。JSON 里它是合法的自有键，但结果的用途就是 `Object.assign`
  到实体实例上：赋值形式会命中原型 setter、把结果对象的原型换成远端给的对象（远端数据借继承冒充字段）；
  作为自有键交出去，`Object.assign` 又会走 [[Set]] 把实例的原型换掉、实例方法全部消失。
  它不可能是已声明属性（注册期 `reservedName` 规则拒绝），丢掉它不丢任何实体数据。
  结果用 `Object.fromEntries()` 构造，其余键（含 `constructor` / `toString`）一律是自有数据键。

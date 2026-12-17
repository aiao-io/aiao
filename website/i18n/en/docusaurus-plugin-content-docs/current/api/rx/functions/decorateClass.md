# __decorateClass()

## Call Signature

```ts
function __decorateClass<TTarget>(decorators, target, key?, kind?): TTarget;
```

Defined in: [rx/src/rx-utils.ts:157](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-utils.ts#L157)

按装饰器语义依次（从后往前）应用装饰器，返回最终结果。

### Type Parameters

| Type Parameter                                                   |
| ---------------------------------------------------------------- |
| <a id="type-parameter-ttarget"></a> `TTarget` _extends_ `object` |

### Parameters

| Parameter    | Type                           | Description                                      |
| ------------ | ------------------------------ | ------------------------------------------------ |
| `decorators` | readonly `DecoratorFunction`[] | 装饰器列表；某个装饰器返回假值时沿用上一步的结果 |
| `target`     | `TTarget`                      | 被装饰的类（类装饰器）或成员所在的对象           |
| `key?`       | `PropertyKey`                  | 成员名；类装饰器分支不用                         |
| `kind?`      | `0`                            | 省略或 0：类装饰器，返回装饰后的类               |

### Returns

`TTarget`

装饰后的类

### Remarks

返回类型按 `kind` 分支，与运行时一致；客户端生成器产出的实体代码只用类装饰器分支。

### Example

```typescript
let Todo = class extends EntityBase {};
Todo = __decorateClass([Entity({ name: 'Todo', properties: [] })], Todo);
```

## Call Signature

```ts
function __decorateClass(decorators, target, key, kind): PropertyDescriptor | undefined;
```

Defined in: [rx/src/rx-utils.ts:172](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-utils.ts#L172)

成员装饰器分支：初值是 `target` 上 `key` 的自有属性描述符。

### Parameters

| Parameter    | Type                           | Description    |
| ------------ | ------------------------------ | -------------- |
| `decorators` | readonly `DecoratorFunction`[] | 装饰器列表     |
| `target`     | `object`                       | 成员所在的对象 |
| `key`        | `PropertyKey`                  | 成员名         |
| `kind`       | `1`                            | 1              |

### Returns

`PropertyDescriptor` \| `undefined`

装饰后的属性描述符；`target` 上没有该成员、且装饰器都没给出新值时为 `undefined`

## Call Signature

```ts
function __decorateClass(decorators, target, key, kind): unknown;
```

Defined in: [rx/src/rx-utils.ts:187](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/rx-utils.ts#L187)

字段装饰器分支（`kind` 大于 1）：没有初值。

### Parameters

| Parameter    | Type                           | Description         |
| ------------ | ------------------------------ | ------------------- |
| `decorators` | readonly `DecoratorFunction`[] | 装饰器列表          |
| `target`     | `object`                       | 字段所在的对象      |
| `key`        | `PropertyKey`                  | 字段名              |
| `kind`       | `number`                       | 大于 1 的装饰器种类 |

### Returns

`unknown`

最后一个给出值的装饰器的返回值；装饰器都没给出值时为 `undefined`

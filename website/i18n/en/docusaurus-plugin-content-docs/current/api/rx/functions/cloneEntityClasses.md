# cloneEntityClasses()

```ts
function cloneEntityClasses(entities, options?): EntityType[];
```

Defined in: [rx/src/entity/clone-entity-classes.ts:175](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/clone-entity-classes.ts#L175)

克隆一组实体类，隔离跨实例 / 跨套件的注册副作用

## Parameters

| Parameter  | Type                                                                           | Description                                                                     |
| ---------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `entities` | [`EntityType`](/api/rx/type-aliases/EntityType.md)[]                           | 待克隆的实体类，顺序保留                                                        |
| `options?` | [`CloneEntityClassesOptions`](/api/rx/interfaces/CloneEntityClassesOptions.md) | 见 [CloneEntityClassesOptions](/api/rx/interfaces/CloneEntityClassesOptions.md) |

## Returns

[`EntityType`](/api/rx/type-aliases/EntityType.md)[]

与入参一一对应的克隆体；每个克隆体 `extends` 它的源类

## Remarks

克隆体的元数据是一个**以源元数据为原型**的新对象，不是同一个引用：读取照常沿原型链走，
而克隆体这一侧的写入停在自己身上，不会回流到源类或另一个实例的克隆体。关系表单独一份
（见 cloneMetadata），否则多对多中间表会被后初始化的实例改写。

克隆体的类名是 `<源类名>Clone`：与源类区分得开（两个实例的错误消息里不会是同一个名字），
又看得出它从哪个实体类来。

## Example

```ts
const [IsolatedUser] = cloneEntityClasses([User]);
const rx = new AiaoRx({ entities: [IsolatedUser], ... });
```

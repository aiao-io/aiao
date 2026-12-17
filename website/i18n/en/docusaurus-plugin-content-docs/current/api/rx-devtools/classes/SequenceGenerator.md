# SequenceGenerator

Defined in: [rx-devtools/src/sequence.ts:5](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/sequence.ts#L5)

序列号生成器类
生成单调递增的序列号，用于事件排序

## Constructors

### Constructor

```ts
new SequenceGenerator(): SequenceGenerator;
```

#### Returns

`SequenceGenerator`

## Accessors

### current \{#current\}

#### Get Signature

```ts
get current(): number;
```

Defined in: [rx-devtools/src/sequence.ts:9](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/sequence.ts#L9)

获取当前序列号（不递增）

##### Returns

`number`

## Methods

### next() \{#next\}

```ts
next(): number;
```

Defined in: [rx-devtools/src/sequence.ts:14](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/sequence.ts#L14)

获取下一个序列号

#### Returns

`number`

---

### reset() \{#reset\}

```ts
reset(): void;
```

Defined in: [rx-devtools/src/sequence.ts:19](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-devtools/src/sequence.ts#L19)

重置序列号

#### Returns

`void`

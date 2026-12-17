# FIELD_FORMAT_CARRIERS

```ts
const FIELD_FORMAT_CARRIERS: object;
```

Defined in: [rx/src/entity/metadata-validate.ts:92](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx/src/entity/metadata-validate.ts#L92)

支持的 format kind 与其合法载体 PropertyType 的唯一真相源（AC#12 结构 fixture 共用）。

## Type Declaration

### code \{#code\}

```ts
readonly code: readonly [string];
```

### color \{#color\}

```ts
readonly color: readonly [string];
```

### currency \{#currency\}

```ts
readonly currency: readonly [number];
```

### dateTime \{#datetime\}

```ts
readonly dateTime: readonly [date];
```

### duration \{#duration\}

```ts
readonly duration: readonly [number, integer];
```

### email \{#email\}

```ts
readonly email: readonly [string];
```

### multilineText \{#multilinetext\}

```ts
readonly multilineText: readonly [string];
```

### multiSelect \{#multiselect\}

```ts
readonly multiSelect: readonly [stringArray];
```

### number \{#number\}

```ts
readonly number: readonly [number, integer];
```

### percentage \{#percentage\}

```ts
readonly percentage: readonly [number];
```

### phone \{#phone\}

```ts
readonly phone: readonly [string];
```

### plainText \{#plaintext\}

```ts
readonly plainText: readonly [string];
```

### rating \{#rating\}

```ts
readonly rating: readonly [number, integer];
```

### richText \{#richtext\}

```ts
readonly richText: readonly [string];
```

### singleSelect \{#singleselect\}

```ts
readonly singleSelect: readonly [enum];
```

### url \{#url\}

```ts
readonly url: readonly [string];
```

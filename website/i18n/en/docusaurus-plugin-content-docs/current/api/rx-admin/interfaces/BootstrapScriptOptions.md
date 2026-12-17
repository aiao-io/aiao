# BootstrapScriptOptions

Defined in: [rx-admin/src/bootstrap.ts:2](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/bootstrap.ts#L2)

[createBootstrapScript](/api/rx-admin/functions/createBootstrapScript.md) 的选项。

## Properties

### darkTheme? \{#darktheme\}

```ts
readonly darkTheme?: string;
```

Defined in: [rx-admin/src/bootstrap.ts:8](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/bootstrap.ts#L8)

`system` 在深色系统下对应的主题名，缺省 `dark`。

---

### lightTheme? \{#lighttheme\}

```ts
readonly lightTheme?: string;
```

Defined in: [rx-admin/src/bootstrap.ts:6](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/bootstrap.ts#L6)

`system` 在浅色系统下对应的主题名，缺省 `light`。

---

### storageKey \{#storagekey\}

```ts
readonly storageKey: string;
```

Defined in: [rx-admin/src/bootstrap.ts:4](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-admin/src/bootstrap.ts#L4)

偏好存储键，必须与外壳的 `storagePrefix` 对应（`<prefix>.preferences`）。

# assertDesktopHostResponse()

```ts
function assertDesktopHostResponse<TKind>(
  expected,
  value
):
  | Extract<
      {
        kind: 'handshake';
        result: DesktopHostHandshakeResult;
      },
      {
        kind: TKind;
      }
    >
  | Extract<
      {
        kind: 'open';
        result: DesktopHostOpenResult;
      },
      {
        kind: TKind;
      }
    >
  | Extract<
      {
        kind: 'execute';
        result: SqliteSuccessResult;
      },
      {
        kind: TKind;
      }
    >
  | Extract<
      {
        kind: 'version';
        result: string;
      },
      {
        kind: TKind;
      }
    >
  | Extract<
      {
        kind: 'close';
      },
      {
        kind: TKind;
      }
    >
  | Extract<
      {
        kind: 'mute';
      },
      {
        kind: TKind;
      }
    >
  | Extract<
      {
        kind: 'drop';
        result: DesktopHostDropResult;
      },
      {
        kind: TKind;
      }
    >
  | Extract<
      {
        code: AiaoRxAdapterDesktopErrorCode;
        kind: 'error';
        message: string;
      },
      {
        kind: TKind;
      }
    >;
```

Defined in: packages/rx-adapter-sqlite-core/dist/desktop/desktop-host-protocol.d.ts:464

校验一条 host 应答，并把错误应答还原成本地异常。

## Type Parameters

| Type Parameter                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------------------------------------------------ |
| <a id="type-parameter-tkind"></a> `TKind` _extends_ `"open"` \| `"handshake"` \| `"execute"` \| `"version"` \| `"close"` \| `"mute"` \| `"drop"` |

## Parameters

| Parameter  | Type      | Description           |
| ---------- | --------- | --------------------- |
| `expected` | `TKind`   | 期望的应答类型        |
| `value`    | `unknown` | host 返回的未校验负载 |

## Returns

\| `Extract`&lt;\{
`kind`: `"handshake"`;
`result`: [`DesktopHostHandshakeResult`](/api/rx-adapter-electron/interfaces/DesktopHostHandshakeResult.md);
\}, \{
`kind`: `TKind`;
\}&gt;
\| `Extract`&lt;\{
`kind`: `"open"`;
`result`: [`DesktopHostOpenResult`](/api/rx-adapter-electron/interfaces/DesktopHostOpenResult.md);
\}, \{
`kind`: `TKind`;
\}&gt;
\| `Extract`&lt;\{
`kind`: `"execute"`;
`result`: [`SqliteSuccessResult`](/api/rx-adapter-sqlite-core/interfaces/SqliteSuccessResult.md);
\}, \{
`kind`: `TKind`;
\}&gt;
\| `Extract`&lt;\{
`kind`: `"version"`;
`result`: `string`;
\}, \{
`kind`: `TKind`;
\}&gt;
\| `Extract`&lt;\{
`kind`: `"close"`;
\}, \{
`kind`: `TKind`;
\}&gt;
\| `Extract`&lt;\{
`kind`: `"mute"`;
\}, \{
`kind`: `TKind`;
\}&gt;
\| `Extract`&lt;\{
`kind`: `"drop"`;
`result`: `DesktopHostDropResult`;
\}, \{
`kind`: `TKind`;
\}&gt;
\| `Extract`&lt;\{
`code`: [`AiaoRxAdapterDesktopErrorCode`](/api/rx-adapter-electron/type-aliases/AiaoRxAdapterDesktopErrorCode.md);
`kind`: `"error"`;
`message`: `string`;
\}, \{
`kind`: `TKind`;
\}&gt;

与 `expected` 对应的应答

## Remarks

这是与 [DesktopHostResponse](/api/rx-adapter-electron/type-aliases/DesktopHostResponse.md) 配套的解包点：错误应答在这里重新变回
[AiaoRxAdapterDesktopError](/api/rx-adapter-electron/classes/AiaoRxAdapterDesktopError.md) 抛出，因此调用方写的仍是普通的 `try/catch`，
感觉不到中间隔着一条 IPC。错误码先经 isAiaoRxAdapterDesktopErrorCode 过一遍，
不在契约内的字符串一律按协议违规处理。

## Throws

[AiaoRxAdapterDesktopError](/api/rx-adapter-electron/classes/AiaoRxAdapterDesktopError.md) host 报错时按其原始错误码抛出；应答形状不符时抛 `protocol_violation`

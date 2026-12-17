# HttpChangeFeedOpenReport

Defined in: [rx-adapter-http/src/http.interface.ts:376](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L376)

**`Experimental`**

变更通知通道**接通**那一刻的事实。

## Remarks

与 [HttpChangeFeedUnavailableReport](/api/rx-adapter-http/interfaces/HttpChangeFeedUnavailableReport.md) 配成一对：一个报「通道没了」，一个报「通道通了」。
少了这一半，包外判断连接死活只剩启用意图（`AiaoRxAdapterHttp.changeFeedEnabled`，网线断了
它照样是 `true`）与故障上报——而故障上报在重连成功之后没有任何后续，拿「报过故障」当
「此刻断着」，恢复之后也会一直显示断开。

字段只有 URL：「连上了」本身就是全部事实，`EventSource` 的 `open` 事件不带任何别的信息。

随 [HttpAdapterOptions.changeFeed](/api/rx-adapter-http/interfaces/HttpAdapterOptions.md#changefeed) 一起不在 1.0 兼容承诺内。

## Properties

### url \{#url\}

```ts
url: string;
```

Defined in: [rx-adapter-http/src/http.interface.ts:378](https://github.com/aiao-io/aiao/blob/da799daec8cebad164b93593b42ca9bf3e33f362/packages/rx-adapter-http/src/http.interface.ts#L378)

**`Experimental`**

通知端点的绝对 URL

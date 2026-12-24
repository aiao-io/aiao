# @aiao/error-reporting

服务端的脱敏错误上报：报告**先脱敏再交出**，控制台与 HTTP 收集器两种上报器，零依赖，只用 `fetch` 与标准库，Node、Deno（Supabase Edge Function）与 Workers（workerd）跑同一份代码。

## 报告里有什么、没有什么

每条报告只带排障需要的内容：

```jsonc
{
  "at": "2026-11-18T08:00:00.000Z",
  "entry": "edge", // 调用方给出
  "release": "r-20261118-1", // 没有时为 null
  "source": "request", // 调用方给出，如 request / pool
  "request": {
    "method": "POST",
    "path": "/workspaces/team/commands", // 查询串已去掉
    "operationId": "0190a0b0-…" // 命令的操作 ID，调用方给出；没有时不出现
  },
  "error": {
    "name": "Error",
    "message": "…",
    "code": "23505",
    "detail": "…",
    "stack": "…",
    "cause": { "name": "Error", "message": "…", "code": "53100", "detail": null } // 只有包装过的错误才有
  }
}
```

- **只取五项**：错误名、消息、SQLSTATE（或 `ECONNREFUSED` 这类系统错误码）、数据库错误的 DETAIL 与堆栈；消息与详情截断到 1000 字符，堆栈 4000 字符。包装过的错误另带原错误（`Error.cause`）的前四项，`cause` 不是 Error 时可能是业务数据，不带。
- **操作 ID**：调用方从请求里取出来交给 `request.operationId`，凭它把一条报告与客户端看到的那次失败对上；只接受至多 128 位的字母、数字与 `_ . : -`，其余不带。
- **从不读取**：查询串、请求头、请求体、SQL 文本与绑定参数——即使它们挂在错误对象上。
- **脱敏**：消息、详情、堆栈与路径里认得出的敏感内容（见下表）都替换掉。UUID、SQLSTATE、短数字与堆栈行列号保留。

| 内容                                                    | 替换成       |
| ------------------------------------------------------- | ------------ |
| JWT（access token、anon / service role key）            | `[jwt]`      |
| `Bearer` / `Basic` 后面的凭据                           | `[token]`    |
| `sb_secret_…` / `sb_publishable_…`                      | `[api-key]`  |
| URL 里的口令（`scheme://用户:口令@主机`，用户可以为空） | `[password]` |
| 敏感键的值，与数据库报错里含敏感列的 `(列, …)=(值, …)`  | `[redacted]` |
| 邮箱                                                    | `[email]`    |
| 32 位以上的十六进制串                                   | `[hex]`      |
| 6～10 位的数字（紧跟冒号的除外，那是堆栈行列号）        | `[digits]`   |

### 哪些键算敏感

认 `key=value`、`key: value` 与 `"key":"value"` 三种写法。键名先拆成词（驼峰、连续大写、下划线、连字符都是边界）再判断：

- 含 `token`、`password`、`secret`、`api key`（`apiKey` / `api_key` / `apikey`）或 `otp` 的算敏感，前后缀不影响：`refreshToken`、`clientSecret`、`x-api-key`、`DB_PASSWORD`、`stripe_secret_key`、`token_hash`；全小写连写时看结尾（`refreshtoken`、`smsotp`）。
- 以说明性的词结尾的保留：`count`、`limit`、`length`、`size`、`usage`、`type`、`name`、`id`、`version`、`status`、`policy`、`at`、`in`、`ttl`、`expiry`、`expires`、`expired`、`changed`、`valid`、`enabled`、`required`，以及错误类名的 `error`、`exception`，例如 `tokenCount`、`token_type`、`password_updated_at`、`JsonWebTokenError`。`secret_id` 例外，按敏感处理。
- 只是含有这些字母的不算：`tokens`、`tokenizer`、`passwordless`、`secretary`。

带引号的值替换到配对的引号（没有配对的到行尾；JSON 里再套一层 JSON 的到外层引号）；没有引号的值替换到空白、引号、逗号、分号、`&` 或 `}` 为止，所以带空格或引号的值要加引号才会整个替换。引号只认 `"` 与 `'`，中文引号不算。

数据库报错里的 `Key (team_id, token)=(7, …) already exists` 按同一套规则看列名（列可以是任意层数的表达式，如 `lower(btrim(token))`；认不出列名从哪里开始时按前面的全部内容判断）：有一列敏感，整段值一起替换成 `[redacted]`；都不敏感时原样保留，其中的邮箱等仍按上表替换。

### 边界：不做猜测替换

脱敏只认得出**有标注**的敏感内容，也就是上面列出的形状与键名：别的键名（如 `passphrase`、`pwd`）不算敏感，敏感键的值是数组或对象时，里面没有键名的内容不替换。脱离上下文的裸不透明串与普通标识无从区分，本包不做猜测替换。调用方必须遵守：**不要把秘密写进错误消息、详情与堆栈**。

```ts
// ✗ 裸串无从识别，会原样出现在报告里
throw new Error(`lookup failed for ${inviteToken}`);
// ✓ 带上键名，按键值规则脱敏
throw new Error(`lookup failed for token=${inviteToken}`);
// ✓ 更好：根本不放进错误文本
throw new Error('lookup failed for the invitation');
```

脱敏清单以负例用例为门禁（`src/reporting.spec.ts`），新增脱敏字段时同时补负例。

## 安装

```bash
pnpm add @aiao/error-reporting
```

## 使用

```ts
import { createErrorReporter, errorReport } from '@aiao/error-reporting';

// 总是写控制台（每条一行 `AIAO_ERROR <JSON>`）；配置了收集器地址时另以 JSON POST 给它
const reporter = createErrorReporter({ collectorUrl: process.env['ERROR_REPORT_URL'] });

export async function handle(request: Request): Promise<Response> {
  try {
    return await route(request);
  } catch (error) {
    const { pathname } = new URL(request.url);
    await reporter.report(
      errorReport(error, {
        entry: 'node',
        release: null,
        source: 'request',
        request: { method: request.method, path: pathname }
      })
    );
    return new Response(null, { status: 500 });
  }
}
```

### 上报器

| 导出                                | 说明                                                                                                                      |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `consoleReporter(write?)`           | 每条一行 `AIAO_ERROR <JSON>`（标签见 `consoleTag`），由平台或容器的日志汇按行收集                                         |
| `httpReporter({ url, timeoutMs? })` | JSON POST 给收集器，默认 2 秒超时；投递失败只记一行 `AIAO_ERROR_DELIVERY_FAILED <状态码或错误名>`，不抛错、不带收集器地址 |
| `combineReporters(list)`            | 依次交给每一个                                                                                                            |
| `createErrorReporter(options)`      | 控制台 + 可选的 HTTP 收集器（空地址等同未配置）                                                                           |

两种上报器交出的是同一份报告：控制台行里的 JSON 与收集器收到的请求体逐字段相同。收集器地址可能带收集器自己的密钥，按服务端密钥对待，前端产物不得出现。

### 其他导出

- `errorReport(error, context)`：把任意抛出的值转成一条已脱敏的报告；
- `redact(text)`：单独使用脱敏规则；
- `deliveryFailedTag`：投递失败行的标签。

## 运行时

同一组用例打包后在三种运行时各跑一遍：

```bash
pnpm nx run error-reporting:test-runtimes   # Node、Deno（Supabase Edge Runtime，docker）、Workers（workerd）
```

## License

MIT

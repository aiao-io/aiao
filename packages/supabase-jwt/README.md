# @aiao/supabase-jwt

Supabase access token 的服务端本地验签：只用 WebCrypto（`crypto.subtle`）与标准库，Node、Deno（Supabase Edge Function）与 Workers（workerd）跑同一份代码，零依赖。

- **签名方式显式二选一**：JWKS（ES256 / RS256，生产）或 HS256 共享密钥（本机隔离栈）。都缺或都给时启动即失败，运行中不切换、不回退。
- **稳态零网络调用**：JWKS 公钥按 kid 缓存，默认 10 分钟内命中缓存不访问网络（见「公钥缓存」）；kid 未命中时带退避（30 秒）地刷新一次再验，刷新后仍未知按「验签不可用」拒绝。手上没有可用的公钥又取不到 JWKS（不可达、超时、非 2xx、不是 JSON、公钥无法导入）同样按「验签不可用」处理，失败后冷却 5 秒。
- **只接受已登录用户的令牌**：受众含 `authenticated`、角色是 `authenticated`、在有效期内（`exp` / `nbf`）、`sub` 非空、签发者完全一致；`anon` / `service_role` 等 API key 一律拒绝。
- **错误码区分两类拒绝**：`invalid`（验签不通过，调用方映射 401）与 `unavailable`（验签暂不可用，映射 503）；配置错误是 `configuration`。

## 安装

```bash
pnpm add @aiao/supabase-jwt
```

## 使用

```ts
import { SupabaseJwtError, createSupabaseJwtVerifier, supabaseJwtRulesFromEnv } from '@aiao/supabase-jwt';

// 启动时读取并校验配置：JWKS 地址与共享密钥恰好给一个，用 JWKS 时签发者必填
const rules = supabaseJwtRulesFromEnv(process.env, {
  jwksUrl: 'SUPABASE_JWKS_URL', // 如 https://<project>.supabase.co/auth/v1/.well-known/jwks.json
  jwtSecret: 'SUPABASE_JWT_SECRET', // 本机隔离栈的 HS256 共享密钥
  jwtIssuer: 'SUPABASE_JWT_ISSUER' // 如 https://<project>.supabase.co/auth/v1
});
const verifier = createSupabaseJwtVerifier({ rules });

export async function handle(request: Request): Promise<Response> {
  const token = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? '';
  try {
    const session = await verifier.verify(token); // { sub, email, claims }
    return Response.json({ user: session.sub });
  } catch (error) {
    if (error instanceof SupabaseJwtError && error.code === 'unavailable') return new Response(null, { status: 503 });
    return new Response(null, { status: 401 });
  }
}
```

也可以直接给规则（不读环境变量）；工厂在创建时同样校验，不合规即抛出 `configuration`：

```ts
const verifier = createSupabaseJwtVerifier({
  rules: { keys: { kind: 'secret', secret: localJwtSecret }, issuer: undefined }
});
```

`issuer` 为 `undefined` 时要求令牌**不带** `iss`（本机隔离栈的 GoTrue 不签发 iss）。

## 公钥缓存

只有 JWKS 模式有这一层；HS256 共享密钥不取公钥，不受影响。

| 距上次取到公钥      | 端点可达                                                     | 端点取不到                            |
| ------------------- | ------------------------------------------------------------ | ------------------------------------- |
| 不到 `jwksMaxAgeMs` | 用缓存，不访问网络                                           | 用缓存，不访问网络                    |
| 满 1 倍、不到 2 倍  | 先重新取一次再验，换成新公布的那一组；已撤下的公钥从此验不过 | 继续用手上的公钥，至多每 5 秒重试一次 |
| 满 2 倍             | 同上                                                         | 按 `unavailable` 拒绝，直到端点恢复   |

`jwksMaxAgeMs` 默认 600000（10 分钟），必须是正的有限数，否则创建时抛出 `configuration`。也就是说，默认配置下撤下一把签名公钥之后，端点可达时最多再用 10 分钟，端点一直取不到时最多 20 分钟；端点前面有 HTTP 缓存（如 CDN）时，另加它的缓存时间。到期后的并发校验共用一次请求。

端点连得上却不应答时，重试期间到达的校验都会一起等，最多 `timeoutMs`（默认 5 秒），然后有 5 秒不重试、不用等。也就是说，端点一直不应答的话，满 1 倍、不到 2 倍的这段时间里大约一半的校验会变慢，但不会被拒。在意这个延迟时把 `timeoutMs` 调小。

个别公钥无法导入时跳过它，其余照常使用；一把都导入不了才算取不到。系统时钟往回拨时按到期处理，下一次校验重新取。

```ts
const verifier = createSupabaseJwtVerifier({ rules, jwksMaxAgeMs: 5 * 60_000 });
```

## 公开语义：残留窗口

本地验签只证明「这是一个有效会话」，**不**证明账号此刻仍存在：

- 账号在 Auth 里被删除后，已签发的 access token 在过期前仍能通过本地验签（PostgREST、Realtime 的验签同样如此），窗口等于 access token 有效期；
- 邮箱是否已验证、账号是否仍存在，需要时由调用方另向 Auth 确认（例如接受邀请时调一次 `auth.getUser(token)`）；本包不经手 GoTrue Admin API；
- 权限与成员资格应由每条命令在服务端按成员表裁决，撤权即时生效，不受这一窗口影响。

## API

| 导出                                      | 说明                                                                                  |
| ----------------------------------------- | ------------------------------------------------------------------------------------- |
| `createSupabaseJwtVerifier(options)`      | 创建校验器；`options.rules` 必填，`jwksMaxAgeMs` / `timeoutMs` / `fetch` / `now` 可选 |
| `supabaseJwtRulesFromEnv(env, variables)` | 从环境变量读取规则；变量名由调用方给出（Edge Function 不能用 `SUPABASE_` 前缀）       |
| `assertSupabaseJwtRules(rules)`           | 只校验规则，不创建校验器                                                              |
| `SupabaseJwtError`                        | 唯一的错误类型；`code` 为 `invalid` / `unavailable` / `configuration`                 |

## 运行时

同一组用例（`src/verifier.spec.ts`）打包后在三种运行时各跑一遍：

```bash
pnpm nx run supabase-jwt:test-runtimes   # Node、Deno（Supabase Edge Runtime，docker）、Workers（workerd）
```

## License

MIT

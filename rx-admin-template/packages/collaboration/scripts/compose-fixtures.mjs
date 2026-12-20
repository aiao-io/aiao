/**
 * 全栈用例的测试服务（`browser-server.mjs`）从一次性隔离栈的 compose 文件（`docker/docker-compose.ci.yml`，与平台共用，不改）读出的
 * 夹具取值。只认白名单里的四个变量，每个按行首锚定读出（`GOTRUE_JWT_SECRET:` 不算 `JWT_SECRET:`），再按各自的形状校验，不合格就报错，
 * 不会把 compose 文件里别的内容带进请求（CodeQL js/file-access-to-http）：
 * - `SUPABASE_ANON_KEY`：角色为 `anon` 的 JWT——唯一经 PostgREST 发出去的取值（`apikey` 头），放错成 service key 时拒绝；
 * - `SUPABASE_SERVICE_KEY`：角色为 `service_role` 的 JWT，只交给 Auth 管理接口的客户端；
 * - `JWT_SECRET`：至少 32 个字符的共享密钥，只在本机签令牌、交给命令入口验签；
 * - `POSTGRES_PASSWORD`：迁移所有者的口令，只拼进本机转发端口的连接串。
 */

/**
 * compose 文件里一个变量的取值：取第一行去掉缩进后以 `<名字>:` 开头的行，去掉两端的引号。
 * @param {string} compose compose 文件全文
 * @param {string} name 变量名
 * @returns {string}
 */
function composeValue(compose, name) {
  const line = compose.split('\n').find(item => item.trimStart().startsWith(`${name}:`));
  if (line === undefined) throw new Error(`Missing fixture ${name} in docker/docker-compose.ci.yml`);
  return line
    .trimStart()
    .slice(name.length + 1)
    .trim()
    .replace(/^['"]|['"]$/g, '');
}

/**
 * 一个 JWT 形状的 key：三段 base64url，载荷里的角色与这个变量的用途对得上。
 * @param {string} compose compose 文件全文
 * @param {string} name 变量名
 * @param {'anon' | 'service_role'} role 载荷里应有的角色
 * @returns {string}
 */
function jwtFixture(compose, name, role) {
  const value = composeValue(compose, name);
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(value)) throw new Error(`Fixture ${name} must be a JWT`);
  const payload = Buffer.from(value.split('.')[1], 'base64url').toString('utf8');
  let claims;
  try {
    claims = JSON.parse(payload);
  } catch (error) {
    throw new Error(`Fixture ${name} must be a JWT with a JSON payload`, { cause: error });
  }
  if (claims?.role !== role) throw new Error(`Fixture ${name} must be a JWT for role ${role}`);
  return value;
}

/**
 * 共享密钥：只含字母数字与 `-`、`_`，至少 32 个字符（GoTrue 与 PostgREST 对 HS256 密钥的下限）。
 * @param {string} compose compose 文件全文
 * @returns {string}
 */
function sharedSecret(compose) {
  const value = composeValue(compose, 'JWT_SECRET');
  if (!/^[\w-]{32,}$/.test(value))
    throw new Error('Fixture JWT_SECRET must be at least 32 letters, digits, "-" or "_"');
  return value;
}

/**
 * 迁移所有者的口令：只含字母数字与 `-`、`_`。
 * @param {string} compose compose 文件全文
 * @returns {string}
 */
function ownerPassword(compose) {
  const value = composeValue(compose, 'POSTGRES_PASSWORD');
  if (!/^[\w-]+$/.test(value)) throw new Error('Fixture POSTGRES_PASSWORD must be letters, digits, "-" or "_"');
  return value;
}

/**
 * 读出并校验 compose 文件里的四个夹具取值。
 * @param {string} compose compose 文件全文
 * @returns {{ anonKey: string, serviceKey: string, jwtSecret: string, postgresPassword: string }}
 */
export function composeFixtures(compose) {
  return {
    anonKey: jwtFixture(compose, 'SUPABASE_ANON_KEY', 'anon'),
    serviceKey: jwtFixture(compose, 'SUPABASE_SERVICE_KEY', 'service_role'),
    jwtSecret: sharedSecret(compose),
    postgresPassword: ownerPassword(compose)
  };
}

/**
 * 部署前的密钥扫描（ADMIN-US-217 AC#3）。
 *
 * 两类输入用两套口径：
 *
 * - **前端构建产物**（`--artifact <dir>`）：浏览器拿到的每个字节都是公开的。服务端密钥的值不许出现，
 *   服务端才读的变量名也不许出现——变量名出现在前端包里，说明服务端模块被打进了客户端，
 *   即使这一版碰巧没带值，下一次改动就可能带上。
 * - **产品根里被 git 跟踪的文件**（`--tracked`）：代码与文档要写变量名（服务端从环境读它们），
 *   因此只查值。产品的代码不全在产品根里时，用 `--tracked-dir <dir>` 加上别的目录（协作包在仓库根的 `packages/` 下）。
 *
 * 值规则：服务端角色 JWT、`sb_secret_` 密钥、带口令的数据库连接串、PEM 私钥，以及 JWK 形态的私钥（含 `d` 的 EC / RSA / OKP、
 * 含 `k` 的 `oct`；本产品的签名私钥 `JWT_KEYS` 就是 JWK JSON，只认 PEM 头会整个漏掉）。公钥 JWK 与公钥集不算。
 * 匿名 / 可发布密钥本来就要下发给浏览器，不算违规：JWT 只在 `role` 是服务端角色时报出。
 * 报告只带文件、行号和打码后的前缀，绝不把命中的密钥原样打进 CI 日志。
 */
import { execFileSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 服务端才读的变量名；出现在前端产物里即判违规。 */
export const SERVER_ONLY_VARIABLES = [
  'ADMIN_DATABASE_URL',
  'ADMIN_OWNER_DATABASE_URL',
  'ADMIN_SERVICE_PASSWORD',
  'ADMIN_JWT_SECRET',
  'ADMIN_BOOTSTRAP_KEY',
  // 错误收集器地址可能带收集器自己的密钥（ADMIN-US-217 AC#7），只在命令入口的环境里
  'ADMIN_ERROR_REPORT_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_DB_URL',
  'SUPABASE_JWT_SECRET',
  // 全栈用例与托管验收只在测试侧读：service role key 与所有者连接串（e2e-hosted.mjs、deployed-fixtures.mjs）
  'ADMIN_E2E_SERVICE_KEY',
  'ADMIN_E2E_OWNER_DATABASE_URL',
  // 托管预演的留存验收只在部署脚本里读：所有者连接串带口令，访问令牌能管理整个项目（retention-staging.mjs）
  'RETENTION_STAGING_DATABASE_URL',
  'RETENTION_STAGING_ACCESS_TOKEN',
  // 部署环境（deploy/local/.env.local）里的服务端密钥，ANON_KEY 是下发给浏览器的公开 key，不在其内：
  // GoTrue 的签名密钥与 HS256 共享密钥（JWT_JWKS 里另带那把对称密钥）、数据库口令、Realtime 与 Studio 的内部密钥、发信口令
  'POSTGRES_PASSWORD',
  'JWT_SECRET',
  'SERVICE_ROLE_KEY',
  'JWT_KEYS',
  'JWT_JWKS',
  'REALTIME_DB_ENC_KEY',
  'SECRET_KEY_BASE',
  'PG_META_CRYPTO_KEY',
  'SMTP_PASSWORD'
];

/** 能拿到数据库全部权限的 JWT 角色；`anon` / `authenticated` 本就公开。 */
const PRIVILEGED_ROLES = new Set(['service_role', 'supabase_admin']);

/** 文档里常见的占位写法：`[YOUR-PASSWORD]`、`<password>`、`${PASSWORD}`、`****`。 */
const PLACEHOLDER = /^(?:\[[^\]]*\]|<[^>]*>|\$\{[^}]*\}|\*+)$/;

const JWT = /\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g;
const SECRET_API_KEY = /\bsb_secret_[\w-]{16,}/g;
const DATABASE_URL = /\bpostgres(?:ql)?:\/\/[^\s:/@'"`]+:([^\s@'"`]+)@[^\s'"`]+/g;
const PRIVATE_KEY = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g;
/**
 * JWK 的 `kty` 及其取值（捕获第 1 组）。JSON、被转义进字符串里的 JSON（`\"kty\":\"EC\"`）、带或不带引号的对象字面量
 * 与压缩后的产物（`{kty:"EC",…}`）都认。
 */
const JWK_KEY_TYPE = /(?<![\w$])\\?["']?kty\\?["']?\s*:\s*\\?["'](\w+)\\?["']/g;
/**
 * 秘密分量取值的最短长度：EC / OKP 的 `d` 的 base64url 编码最短 43 个字符；对称密钥的 `k` 随密钥长度，16 个字符约 12 字节，
 * 再短的不是真实的密钥。占位写法（`…`、`<private-key>`、`${COMPONENT}`、`REDACTED`）不是更短就是带 base64url 之外的字符。
 */
const JWK_COMPONENT_MIN = 16;

/** 匹配对象里名叫 `name` 的字段及其引号包着的取值：字段名要整个相等，`kid`、`dp`、`dq` 都不是 `d`。 */
const jwkComponent = name =>
  new RegExp(String.raw`(?<![\w$])\\?["']?${name}\\?["']?\s*:\s*\\?["'][\w-]{${JWK_COMPONENT_MIN},}`);
const JWK_PRIVATE_COMPONENT = jwkComponent('d');
const JWK_SECRET_COMPONENT = jwkComponent('k');

/**
 * JWK 里的秘密分量：EC / RSA / OKP 私钥的 `d`，对称密钥（`kty: oct`，本产品 `JWT_KEYS` 里的 HS256 共享密钥）的 `k`。
 * 公钥 JWK（只有 x / y 或 n / e）不命中。命中项的 `index` 指向分量所在位置，`[0]` 只写密钥类型：预览不带出分量的任何字符。
 *
 * @param {string} text - 一段文本
 * @returns {Array<string[] & { index: number }>} 命中项，形状同 `matchAll` 的结果
 */
function jwkSecrets(text) {
  if (!text.includes('kty')) return [];
  const found = [];
  for (const type of text.matchAll(JWK_KEY_TYPE)) {
    // JWK 是不嵌套对象的扁平结构：`kty` 所在的那一对花括号就是整把密钥
    const start = text.lastIndexOf('{', type.index);
    const end = text.indexOf('}', type.index);
    if (start === -1 || end === -1) continue;
    const secret = (type[1] === 'oct' ? JWK_SECRET_COMPONENT : JWK_PRIVATE_COMPONENT).exec(text.slice(start, end));
    if (secret) found.push(Object.assign([`{"kty":"${type[1]}"}`], { index: start + secret.index }));
  }
  return found;
}

function jwtRole(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).role;
  } catch {
    // 形似 JWT 但载荷不是 JSON：不是 Supabase 签发的令牌，不按密钥处理。
    return undefined;
  }
}

/** 每条规则：名称 + 在一段文本里找出命中的函数。 */
const VALUE_RULES = [
  { rule: 'service-role-jwt', find: text => [...text.matchAll(JWT)].filter(m => PRIVILEGED_ROLES.has(jwtRole(m[0]))) },
  { rule: 'secret-api-key', find: text => [...text.matchAll(SECRET_API_KEY)] },
  { rule: 'database-url', find: text => [...text.matchAll(DATABASE_URL)].filter(m => !PLACEHOLDER.test(m[1])) },
  { rule: 'private-key', find: text => [...text.matchAll(PRIVATE_KEY)] },
  { rule: 'jwk-private-key', find: jwkSecrets }
];

const variablePattern = new RegExp(`\\b(?:${SERVER_ONLY_VARIABLES.join('|')})\\b`, 'g');
const VARIABLE_RULE = { rule: 'server-variable', find: text => [...text.matchAll(variablePattern)] };

function lineOf(text, index) {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < index; i = text.indexOf('\n', i + 1)) line += 1;
  return line;
}

function mask(value) {
  return `${value.slice(0, 6)}…（${value.length} 字符）`;
}

async function readText(file) {
  const bytes = await readFile(file);
  return bytes.includes(0) ? undefined : bytes.toString('utf8');
}

async function scanFile(file, rules) {
  const text = await readText(file);
  if (text === undefined) return [];
  return rules.flatMap(({ rule, find }) =>
    find(text).map(match => ({ file, line: lineOf(text, match.index), rule, preview: mask(match[0]) }))
  );
}

async function filesUnder(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));
}

async function assertDirectory(dir) {
  const info = await stat(dir).catch(() => undefined);
  if (!info?.isDirectory()) throw new Error(`产物目录不存在：${dir}；先构建三端应用再扫描`);
}

/**
 * 扫描一组文件里的密钥值（不查变量名）。
 *
 * @param {string[]} files - 文件路径
 * @returns {Promise<Array<{file: string, line: number, rule: string, preview: string}>>} 命中项
 */
export async function scanFiles(files) {
  const groups = await Promise.all(files.map(file => scanFile(file, VALUE_RULES)));
  return groups.flat();
}

/**
 * 扫描前端构建产物目录：既查密钥值，也查服务端变量名。
 *
 * @param {string[]} dirs - 产物目录；任一不存在即抛错，不跳过
 * @returns {Promise<Array<{file: string, line: number, rule: string, preview: string}>>} 命中项
 */
export async function scanArtifacts(dirs) {
  for (const dir of dirs) await assertDirectory(dir);
  const files = (await Promise.all(dirs.map(filesUnder))).flat();
  const groups = await Promise.all(files.map(file => scanFile(file, [...VALUE_RULES, VARIABLE_RULE])));
  return groups.flat();
}

/** 被 git 跟踪、且工作区里还在的文件：已跟踪但尚未暂存删除的文件、子模块目录没有内容可扫，不能让整个扫描崩在 ENOENT 上。 */
function trackedFiles(cwd) {
  const output = execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8' });
  return output
    .split('\0')
    .filter(Boolean)
    .map(file => path.join(cwd, file))
    .filter(file => statSync(file, { throwIfNoEntry: false })?.isFile());
}

/** `--artifact` 与 `--tracked-dir` 后面必须跟一个目录；缺值或紧跟另一个参数时直接报错，不 push undefined、也不把下一个参数当目录。 */
function directoryOf(flag, value) {
  if (!value || value.startsWith('--')) throw new Error(`${flag} 需要一个目录：${flag} <dir>`);
  return value;
}

/**
 * 解析命令行：`--tracked` 扫描当前目录里仓库跟踪的文件，`--tracked-dir <dir>` 可重复，再加上别的目录里跟踪的文件；
 * `--artifact <dir>` 可重复，扫描构建产物目录。
 * @param {string[]} argv - 去掉 node 与脚本路径后的参数
 * @returns {{ tracked: boolean, trackedDirs: string[], artifacts: string[] }} 扫描范围
 */
export function parseArgs(argv) {
  const options = { tracked: false, trackedDirs: [], artifacts: [] };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--tracked') options.tracked = true;
    else if (argv[i] === '--tracked-dir') options.trackedDirs.push(directoryOf('--tracked-dir', argv[(i += 1)]));
    else if (argv[i] === '--artifact') options.artifacts.push(directoryOf('--artifact', argv[(i += 1)]));
    else throw new Error(`未知参数：${argv[i]}`);
  }
  if (!options.tracked && options.trackedDirs.length === 0 && options.artifacts.length === 0)
    throw new Error('至少指定 --tracked、--tracked-dir <dir> 或 --artifact <dir>');
  return options;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const cwd = process.cwd();
  const roots = [...(options.tracked ? [cwd] : []), ...options.trackedDirs.map(dir => path.resolve(cwd, dir))];
  const findings = [
    ...(await scanFiles(roots.flatMap(trackedFiles))),
    ...(await scanArtifacts(options.artifacts.map(dir => path.resolve(cwd, dir))))
  ];
  for (const { file, line, rule, preview } of findings) {
    console.error(`${path.relative(cwd, file)}:${line} ${rule} ${preview}`);
  }
  if (findings.length > 0) {
    console.error(`❌ 发现 ${findings.length} 处疑似密钥`);
    process.exitCode = 1;
    return;
  }
  console.log(`✅ 密钥扫描通过（${roots.length > 0 ? '仓库文件 + ' : ''}${options.artifacts.length} 个产物目录）`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

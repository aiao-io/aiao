// 密钥扫描：给出的目录里被 git 跟踪的文件不许出现密钥的值，`test` 目标先跑它。代码与文档要写服务端的变量名，所以只查值。
// 用法：node scripts/check-secrets.mjs <目录>…
// 匿名密钥、可发布密钥与公钥本来就要下发给浏览器，不算。报告只写文件、行号和打码后的开头，不把密钥打进 CI 日志。
// 管理端模板自己有一份，另外查前端产物：改规则时看看那边要不要一起改。
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** 能拿到数据库全部权限的 JWT 角色。 */
const privilegedRoles = new Set(['service_role', 'supabase_admin']);
/** 文档里的占位写法：`[YOUR-PASSWORD]`、`<password>`、`${PASSWORD}`、`****`。 */
const placeholder = /^(?:\[[^\]]*\]|<[^>]*>|\$\{[^}]*\}|\*+)$/;
const jwt = /\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g;
const secretApiKey = /\bsb_secret_[\w-]{16,}/g;
const databaseUrl = /\bpostgres(?:ql)?:\/\/[^\s:/@'"`]+:([^\s@'"`]+)@[^\s'"`]+/g;
const pemPrivateKey = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g;
/** JWK 的 `kty` 及其取值：JSON、转义进字符串里的 JSON、带或不带引号的对象字面量都认。 */
const jwkType = /(?<![\w$])\\?["']?kty\\?["']?\s*:\s*\\?["'](\w+)\\?["']/g;
/**
 * JWK 里名叫 `name` 的分量，字段名要整个相等：`kid`、`dp` 不是 `d`。真实的分量至少 16 个字符（EC、OKP 的 `d` 是 43 个，
 * `k` 随密钥长度），占位写法更短或带 base64url 之外的字符。
 */
const jwkPart = name => new RegExp(String.raw`(?<![\w$])\\?["']?${name}\\?["']?\s*:\s*\\?["'][\w-]{16,}`);
const privatePart = jwkPart('d');
const sharedPart = jwkPart('k');

function jwtRole(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).role;
  } catch {
    // 载荷不是 JSON：只是形似 JWT
    return undefined;
  }
}

/** 一处 `kty` 所在的 JWK 带不带秘密分量。JWK 不嵌套对象，那一对花括号就是整把密钥。命中项只写类型，不带分量的内容。 */
function jwkSecret(text, type) {
  const start = text.lastIndexOf('{', type.index);
  const end = text.indexOf('}', type.index);
  if (start === -1 || end === -1) return [];
  const part = (type[1] === 'oct' ? sharedPart : privatePart).exec(text.slice(start, end));
  return part ? [{ index: start + part.index, value: `{"kty":"${type[1]}"}` }] : [];
}

const matches = (text, pattern, keep = () => true) =>
  [...text.matchAll(pattern)].filter(keep).map(match => ({ index: match.index, value: match[0] }));

const rules = {
  'service-role-jwt': text => matches(text, jwt, ([token]) => privilegedRoles.has(jwtRole(token))),
  'secret-api-key': text => matches(text, secretApiKey),
  'database-url': text => matches(text, databaseUrl, ([, password]) => !placeholder.test(password)),
  'private-key': text => matches(text, pemPrivateKey),
  'jwk-private-key': text => [...text.matchAll(jwkType)].flatMap(type => jwkSecret(text, type))
};

/**
 * 一段文字里的密钥。
 *
 * @param {string} text
 * @returns {{ rule: string, line: number, preview: string }[]}
 */
export function secretsIn(text) {
  return Object.entries(rules).flatMap(([rule, find]) =>
    find(text).map(({ index, value }) => ({
      rule,
      line: text.slice(0, index).split('\n').length,
      preview: `${value.slice(0, 6)}…（${value.length} 字符）`
    }))
  );
}

/** 目录里被 git 跟踪、工作区里还在的文件。 */
const trackedFiles = directory =>
  execFileSync('git', ['ls-files', '-z'], { cwd: directory, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .map(file => path.join(directory, file))
    .filter(file => statSync(file, { throwIfNoEntry: false })?.isFile());

function main(directories) {
  if (directories.length === 0) throw new Error('要给出扫描的目录：node scripts/check-secrets.mjs <目录>…');
  const files = directories.flatMap(trackedFiles);
  const found = files.flatMap(file => {
    const bytes = readFileSync(file);
    if (bytes.includes(0)) return [];
    return secretsIn(bytes.toString('utf8')).map(secret => ({ file, ...secret }));
  });
  for (const { file, line, rule, preview } of found) console.error(`${file}:${line} ${rule} ${preview}`);
  if (found.length === 0) {
    console.log(`✅ 密钥扫描通过（${files.length} 个文件）`);
    return;
  }
  console.error(`❌ 发现 ${found.length} 处疑似密钥`);
  process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));

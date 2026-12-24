/**
 * scripts/audit/token-expiry.mjs
 *
 * 写在仓库里的令牌（JWT）快过期就报错。
 *
 * 本地 Supabase 与 CI 用的是公开的演示密钥，直接写在 compose、网关和 workflow 里。它们一到期，
 * 真实 Supabase 的测试会在同一天全部变红，而那天没有人改过任何代码。提前 60 天报错，留出换的时间。
 *
 * 触发路径：
 *   - `pnpm audit:token-expiry`（手动）
 *   - `.github/workflows/ci-template.yml` 的 setup job（阻塞门禁）
 *
 * 只看 Git 管理的文件，所以自己复制出来的 `docker/.env` 不在检查范围内。
 */

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const MIN_REMAINING_DAYS = 60;

/** 头部是紧凑 JSON，所以总以 `eyJ` 开头；载荷可能带缩进，开头不固定。 */
const TOKEN = /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{20,}/g;

function claimsOf(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

/**
 * 找出一段文本里剩余有效期不足 60 天的令牌。
 *
 * @param {string} text 要检查的文本
 * @param {number} now 当前时间，毫秒
 * @returns {string[]} 形如 `['anon，2027-01-09 过期']`，不含令牌原文；没有时为空数组
 */
export function findExpiringTokens(text, now) {
  const deadline = now / 1000 + MIN_REMAINING_DAYS * 86_400;

  return [...text.matchAll(TOKEN)]
    .map(([token]) => claimsOf(token))
    .filter(claims => typeof claims?.exp === 'number' && claims.exp < deadline)
    .map(({ role, exp }) => `${role ?? '未写角色'}，${new Date(exp * 1000).toISOString().slice(0, 10)} 过期`);
}

/** 只列出含有令牌的行，格式是 `文件\0行号\0内容`。 */
function trackedTokenLines() {
  const pattern = 'eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{20,}';
  try {
    return execFileSync('git', ['grep', '-nIzE', pattern], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  } catch (error) {
    // git grep 没有匹配时以 1 退出
    if (error.status === 1) return '';
    throw error;
  }
}

function main() {
  const now = Date.now();
  const offenders = trackedTokenLines()
    .split('\n')
    .filter(Boolean)
    .flatMap(entry => {
      const [file, line, text] = entry.split('\0');
      return findExpiringTokens(text, now).map(found => `${file}:${line} -> ${found}`);
    });

  if (offenders.length > 0) {
    console.error(`❌ 仓库里的令牌剩余有效期不足 ${MIN_REMAINING_DAYS} 天：`);
    for (const offender of offenders) console.error(`   ${offender}`);
    console.error('\n演示密钥用 docker/.env.example 里的 JWT_SECRET 重新签发，同一个角色的几处要一起换。');
    process.exit(1);
  }

  process.stdout.write('✅ Token expiry passed.\n');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) main();

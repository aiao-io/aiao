/**
 * 把 `pnpm publish`（本机）与 `npm publish`（发布流水线）的报错翻译成「原因 + 下一步」。
 *
 * npm 的报错常常不指向真因：登录失效时回的是 404，2FA 过不去时只说「需要额外验证」。
 * 规则按顺序匹配，先命中先用；认不出的直说认不出，不猜。
 */

const RERUN = '重跑 pnpm run publish，已发布的包会自动跳过。';

const ALREADY_PUBLISHED = /cannot publish over the previously published|package is already present/i;

const RULES = [
  [
    /ERR_PNPM_OTP_NON_INTERACTIVE/,
    'npm 要求 2FA 验证，但当前不是交互终端，弹不出验证。',
    '在系统终端或编辑器的集成终端里直接运行 pnpm run publish，不要接管道或重定向输出。'
  ],
  [
    /ERR_PNPM_WEBAUTH_TIMEOUT/,
    '网页 2FA 没有在时限内完成。',
    `${RERUN}弹出验证时按回车打开浏览器确认，并勾选「5 分钟内不再验证」。`
  ],
  [/status 403/, 'registry 拒绝了发布，通常是当前账号没有这个包的发布权限。', '确认 npm 账号与包的发布权限后重跑。'],
  [/status 409/, 'registry 还在处理这个包的上一次发布。', `等几分钟后${RERUN}`],
  [/status 413/, '包的体积超过了 registry 的上限。', '用 pnpm pack 看包里有什么，去掉不该发布的文件。'],
  [/status 429/, '请求太频繁，被 registry 限流。', `等几分钟后${RERUN}`],
  [/status 5\d\d/, 'registry 服务异常。', `稍后${RERUN}npm 的状态见 https://status.npmjs.org`],
  [/error sending request/, '连不上 registry。', `检查网络后${RERUN}`]
];

/** pnpm 按 80 列折行，续行带 `│`；接回一行才能整句匹配。 */
const unwrap = text => text.replace(/\s*\n\s*│?\s*/g, ' ');

/**
 * 401 与 404 都可能是没登录或没权限，查一次登录才分得清。
 *
 * @param {() => string | undefined} queryLogin
 */
function explainRejected(queryLogin) {
  try {
    const user = queryLogin();
    return user ?
        { reason: `账号 ${user} 没有这个包的发布权限。`, next: '换有权限的账号登录，或在 npm 上给它加发布权限后重跑。' }
      : { reason: 'registry 拒绝了发布请求。', next: '检查这个 registry 的登录与发布权限后重跑。' };
  } catch {
    return {
      reason: 'npm 登录已失效；没有有效登录时，npm 对发布请求回的是 404 而不是 401。',
      next: `先运行 npm login，再${RERUN}`
    };
  }
}

/**
 * 解释一次失败的 `pnpm publish`。
 *
 * @param {object} failure
 * @param {string} failure.stderr pnpm 的错误输出
 * @param {() => string | undefined} failure.queryLogin 查当前登录：有效时返回账号名，失效时抛错，registry 不需要登录时返回 `undefined`
 * @returns {{ alreadyPublished: boolean, reason: string, next: string }}
 */
export function explainPublishFailure({ stderr, queryLogin }) {
  const text = unwrap(stderr);
  if (ALREADY_PUBLISHED.test(text)) {
    return { alreadyPublished: true, reason: 'registry 上已有这个版本。', next: '不用重发。' };
  }
  if (/status 40[14]/.test(text)) return { alreadyPublished: false, ...explainRejected(queryLogin) };
  const rule = RULES.find(([pattern]) => pattern.test(text));
  if (!rule) return { alreadyPublished: false, reason: '没有识别出原因。', next: '看 pnpm 的原始报错。' };
  return { alreadyPublished: false, reason: rule[1], next: rule[2] };
}

const RERUN_JOB = '到这次运行的页面点 Re-run failed jobs，已发布的包会自动跳过。';

const NOT_TRUSTED = {
  reason:
    'npm 没有认这次运行。常见的几种：没有登记；登记后 2 天内没有发布成功，失效了；登记里的仓库、publish.yml 或 npm 环境与这次运行不一致；登记没有带发布权限。',
  next: `在本机运行 pnpm release:trust --recreate <没发的包>，再${RERUN_JOB}`
};

const PIPELINE_RULES = [
  [/code (ENEEDAUTH|E401|E403|E404)\b/, NOT_TRUSTED.reason, NOT_TRUSTED.next],
  [/code E409\b/, 'registry 还在处理这个包的上一次发布。', `等几分钟，${RERUN_JOB}`],
  [/code E413\b/, '包的体积超过了 registry 的上限。', '用 pnpm pack 看包里有什么，去掉不该发布的文件。'],
  [/code E429\b/, '请求太频繁，被 registry 限流。', `等几分钟，${RERUN_JOB}`],
  [/code E5\d\d\b/, 'registry 服务异常。', `稍后${RERUN_JOB}npm 的状态见 https://status.npmjs.org`],
  [/code (ECONN\w+|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)\b/, '连不上 registry。', RERUN_JOB]
];

/**
 * 解释发布流水线里一次失败的 `npm publish`。那里没有登录，凭据由 npm 按 trusted publishing 的登记现场换取。
 *
 * @param {string} stderr npm 的错误输出，要带 `--loglevel=verbose`：换凭据失败的原因只在这一级
 * @returns {{ alreadyPublished: boolean, reason: string, next: string }}
 */
export function explainPipelineFailure(stderr) {
  if (ALREADY_PUBLISHED.test(stderr)) {
    return { alreadyPublished: true, reason: 'registry 上已有这个版本。', next: '不用重发。' };
  }
  const rule = PIPELINE_RULES.find(([pattern]) => pattern.test(stderr));
  if (!rule) return { alreadyPublished: false, reason: '没有识别出原因。', next: '看 npm 的原始报错。' };
  const refused = /oidc (Fail.*)/.exec(stderr)?.[1];
  return { alreadyPublished: false, reason: refused ? `${rule[1]}npm 说：${refused}` : rule[1], next: rule[2] };
}

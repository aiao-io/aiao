/** 一条脱敏规则。每条都只把文本扫一遍，耗时随长度线性增长。 */
type Rule = (text: string) => string;

const swap =
  (pattern: RegExp, replacement: string): Rule =>
  text =>
    text.replace(pattern, replacement);

/** 把键名拆成词：驼峰、连续大写、下划线与连字符都是边界，数字不算词（`DB_PASSWORD2` → `db`、`password`）。 */
const wordsOf = (name: string) => (name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? []).map(word => word.toLowerCase());

/**
 * 敏感词。按结尾比对，全小写连写的键名（`refreshtoken`）也认得出；与前一个词连起来比，所以 `api_key`、`apiKey` 与 `apikey` 是一回事。
 * `secretid` 单列：有的服务里 `secret_id` 本身就是口令，不按下面的「标识」放过。
 */
const sensitiveWord = /(?:token|tokenhash|password|secret|secretid|apikey)$/;
/** 以这些词结尾的键说的是令牌、口令的数量、类型、标识、时间或状态，不是它们的值（`tokenCount`、`password_updated_at`）。 */
const descriptive = new Set([
  ...['count', 'limit', 'length', 'size', 'usage', 'type', 'name', 'id', 'version', 'status', 'policy'],
  ...['at', 'in', 'ttl', 'expiry', 'expires', 'enabled', 'required']
]);

function sensitive(name: string): boolean {
  const words = wordsOf(name);
  const found = words.findLastIndex(
    (word, index) => word === 'otp' || sensitiveWord.test((words[index - 1] ?? '') + word)
  );
  return found >= 0 && (found === words.length - 1 || !descriptive.has(words[words.length - 1]));
}

/**
 * 找出每个「键 + 分隔符」（`heads` 的第一组是键名或列名），键敏感时把紧跟其后的值换成 `[redacted]`。
 * 键不敏感时只越过键本身，值里的内容照常往下找；值本身又是一个键时（`token: password: …`），那个键的值也换掉。
 */
const redactValues =
  (heads: RegExp, value: RegExp): Rule =>
  text => {
    let clean = '';
    let done = 0;
    for (const head of text.matchAll(heads)) {
      const start = head.index + head[0].length;
      if (start < done || !head[1].match(/[\w-]+/g)?.some(sensitive)) continue;
      value.lastIndex = start;
      if (!value.test(text)) continue;
      clean += `${text.slice(done, start)}[redacted]`;
      done = value.lastIndex;
    }
    return clean + text.slice(done);
  };

/** 数据库报错里的 `(列, …)=(`；列可以是带括号的表达式（`lower(token::text)`），认两层。 */
const columnHeads = /\(([^()]*(?:\([^()]*(?:\([^()]*\)[^()]*)*\)[^()]*)*)\)\s*=\s*\(/g;
/** 上面那种片段的值：里面的括号不转义，所以到后面跟着 PostgreSQL 固定说明或行尾的右括号为止；都没有时到文本末尾。 */
const columnValues =
  /[^]*?(?=\)(?: already exists| is duplicated| is not present in table| is still referenced from table| conflicts with existing key|["']?\.?\s*(?:\n|$))|$)/y;

/** `key=value`、`key: value`、`"key":"value"`；引号可以带反斜杠（JSON 里再套一层 JSON）；`lower(token::text)` 里的类型转换不算。 */
const fieldHeads = /(?<![\w-])([\w-]+)\\*["']?\s*(?:=|:(?!:[a-z ]+[),]))\s*\\*["']?/g;
/** 键值字段的值：有引号时到配对的引号或行尾，没有引号时到空白、逗号、分号、`&` 或 `}`。 */
const fieldValues = /(?<=")(?!")(?:\\.|[^\n])+?(?="|\n|$)|(?<=')(?!')(?:\\.|[^\n])+?(?='|\n|$)|[^"'\s,;&}]+/y;

/**
 * 脱敏规则：按顺序替换。先处理数据库报错里按列给出的值与整段的令牌、连接串，再处理键值字段、邮箱、长摘要与数字验证码。
 * 只认得出「有标注」的敏感内容（敏感键名、JWT 形状、Authorization 方案、API key 前缀、连接串口令位、邮箱、长十六进制、6～10 位数字）；
 * 脱离上下文的裸不透明串与普通标识无从区分，不做猜测替换——调用方不得把秘密写进错误消息、详情与堆栈。
 */
const rules: readonly Rule[] = [
  redactValues(columnHeads, columnValues),
  // JWT（access token、anon / service role key）：三段 base64url，头部以 `{"` 编码成的 eyJ 开头；先确认是三段再找头部
  swap(/(?<![\w-])(?=[\w-]+\.[\w-]+\.)([\w-]*?)\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, '$1[jwt]'),
  // Authorization 头里的不透明令牌与 Basic 凭据
  swap(/\b(Bearer|Basic)\s+[^\s"',;]+/gi, '$1 [token]'),
  // Supabase 新格式的 API key
  swap(/\bsb_(?:secret|publishable)_[\w-]+/g, '[api-key]'),
  // URL 里的口令：scheme://用户:口令@主机，用户可以为空（redis://:口令@主机）
  swap(/(:\/\/[^\s:/@]*):[^\s@/]*@/g, '$1:[password]@'),
  redactValues(fieldHeads, fieldValues),
  // 邮箱（含受邀邮箱）：整个词一次取完，后面没有域名的原样放回
  text =>
    text.replace(/[A-Za-z0-9._%+-]+(@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)?/g, (word, domain?: string) =>
      domain ? '[email]' : word
    ),
  // 32 位以上的十六进制串：令牌摘要、密钥（UUID 带连字符，不受影响）
  swap(/\b[a-f0-9]{32,}\b/gi, '[hex]'),
  // 6～10 位的数字：验证码；紧跟冒号的保留（压缩产物里的堆栈行列号），UUID 里恰好全是数字的第一段也保留
  swap(/(?<!:)\b(?!\d{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b)\d{6,10}\b/gi, '[digits]')
];

/**
 * 去掉文本里的令牌、Authorization 凭据、API key、连接串口令、敏感键值（含数据库报错里的 `(列)=(值)`）、邮箱、长摘要与数字验证码，
 * 保留其余内容（标识、SQLSTATE、堆栈位置）。
 *
 * @remarks
 * 键名拆成词再判断：含 `token`、`password`、`secret`、`api key` 或 `otp` 的算敏感，驼峰、下划线、连字符、前后缀都认；以数量、类型、
 * 标识、时间这类说明性的词结尾的（`tokenCount`、`token_type`）保留。`(列, …)=(值, …)` 里只要有一列敏感，整段值一起替换。
 *
 * @param text - 任意文本（错误消息、数据库错误的 DETAIL、堆栈、路径）
 * @returns 脱敏后的文本
 *
 * @example
 * ```ts
 * redact('Key (email)=(a@b.example) already exists'); // 'Key (email)=([email]) already exists'
 * redact('Key (team_id, token)=(7, abc) already exists'); // 'Key (team_id, token)=([redacted]) already exists'
 * redact('refreshToken=abc&tokenCount=2'); // 'refreshToken=[redacted]&tokenCount=2'
 * ```
 */
export function redact(text: string): string {
  return rules.reduce((value, rule) => rule(value), text);
}

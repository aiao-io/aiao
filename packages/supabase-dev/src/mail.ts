/**
 * 本地收件服务（Supabase CLI 栈自带的 inbucket）里的登录验证码。GoTrue 把验证码邮件经 SMTP 发到这里，
 * 收件服务按邮箱 @ 前的部分分箱；开发导航据此给每个测试账号显示最新的验证码。只在本机开发时使用。
 */

/** 收件服务的收件箱名：邮箱 @ 前的部分（小写）。 */
export function mailboxOf(email: string): string {
  return email.slice(0, email.indexOf('@')).toLowerCase();
}

/** 一封验证码邮件里读出的验证码与送达时间。 */
export interface LatestCode {
  /** 验证码。 */
  code: string;
  /** 送达时间（收件服务给出的时间串）。 */
  receivedAt: string;
}

/** {@link latestCode} 的设置。 */
export interface LatestCodeOptions {
  /** 收件服务地址，如 `http://127.0.0.1:54324`。 */
  mailUrl: string;
  /** 验证码邮件的标题（GoTrue 的 `GOTRUE_MAILER_SUBJECTS_*`），只认这个标题的邮件。 */
  subject: string;
  /** 从邮件 HTML 里取验证码的规则，默认取第一个独立的 6 位数字。 */
  pattern?: RegExp;
  /** 读收件服务用的 fetch。 */
  fetch?: typeof globalThis.fetch;
}

interface MailSummary {
  id: string;
  subject: string;
  date: string;
}

async function readJson<T>(fetch: typeof globalThis.fetch, url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error(`收件服务返回 ${response.status}：${new URL(url).pathname}`);
  return (await response.json()) as T;
}

/**
 * 某个邮箱收到的最新一封验证码邮件里的验证码与送达时间；还没有验证码邮件时为 null。收件服务出错时抛出，不当成没有邮件。
 *
 * @param email - 收件邮箱
 * @param options - 收件服务地址、邮件标题与取码规则
 * @returns 最新的验证码，或 null
 */
export async function latestCode(email: string, options: LatestCodeOptions): Promise<LatestCode | null> {
  const fetch = options.fetch ?? globalThis.fetch;
  const mailbox = `${options.mailUrl}/api/v1/mailbox/${encodeURIComponent(mailboxOf(email))}`;
  const messages = await readJson<MailSummary[]>(fetch, mailbox);
  const latest = messages
    .filter(message => message.subject === options.subject)
    .toSorted((a, b) => Date.parse(a.date) - Date.parse(b.date))
    .at(-1);
  if (!latest) return null;
  const message = await readJson<{ body: { html: string } }>(fetch, `${mailbox}/${encodeURIComponent(latest.id)}`);
  const code = (options.pattern ?? /\b(\d{6})\b/).exec(message.body.html)?.[1];
  return code ? { code, receivedAt: latest.date } : null;
}

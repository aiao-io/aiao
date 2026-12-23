import { onTrunk } from '../derive.js';
import type { CommitKind, Member } from '../model.js';
import { userElement, withUserContent } from './elements.js';
import { tx } from './translate.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 界面上的短标识（完整取值放在悬停提示里）：UUID 取末 8 位——提交 ID 是 UUIDv7，前段是时间戳，
 * 同一分钟内生成的提交前 8 位相同，末段是随机段才分得开；其他超过 12 个字符的标识截断。
 */
export function shortId(id: string): string {
  if (uuid.test(id)) return id.slice(-8);
  return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

/** 当前界面语言：宿主应用随外壳语言同步 `<html lang>`，没有时交给浏览器默认。 */
function locale(): string | undefined {
  return document.documentElement.lang || undefined;
}

/** 时刻的完整写法（日期 + 时间），按界面语言格式化。 */
export function dateTime(at: number | string): string {
  return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at));
}

const units: [Intl.RelativeTimeFormatUnit, number][] = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000]
];

/** 时刻的相对写法（「3 分钟前」）：一周以内用相对时间，更早的用完整写法；按界面语言格式化。 */
export function relativeTime(at: number | string, now = Date.now()): string {
  const elapsed = new Date(at).getTime() - now;
  if (Math.abs(elapsed) >= 7 * 86_400_000) return dateTime(at);
  const format = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  const [unit, size] = units.find(([, limit]) => Math.abs(elapsed) >= limit) ?? ['second', 1000];
  return format.format(Math.round(elapsed / size), unit);
}

/** 时间元素：显示相对时间，悬停与 `datetime` 属性给出完整时刻。 */
export function timeElement(at: number | string): HTMLTimeElement {
  const node = document.createElement('time');
  const date = new Date(at);
  node.dateTime = date.toISOString();
  node.textContent = relativeTime(at);
  node.title = dateTime(at);
  return node;
}

/**
 * 成员在界面上的名字：成员列表里的邮箱；不在列表里（已被移除、或离线时没有团队页）时回落到 `fallback` 里的身份，
 * 再不然显示短标识。
 */
export function personName(
  members: readonly Pick<Member, 'id' | 'email'>[],
  userId: string | null | undefined,
  fallback?: { id: string; email: string } | null
): string {
  if (!userId) return '';
  const member = members.find(item => item.id === userId);
  if (member) return member.email;
  return fallback?.id === userId ? fallback.email : shortId(userId);
}

/** 服务端写合并版本的说明时加的固定英文前缀（`server/team-rules.ts` 的 `mergeMessage()`；服务端不改，界面去掉）。 */
const mergePrefix = 'Merge ';

/** 版本说明在界面上的呈现（ADMIN-US-230）。 */
export interface VersionLabel {
  /** 合并进主干的版本 */
  readonly merged: boolean;
  /** 说明里用户录入的部分：合并版本是变更请求标题（去掉服务端前缀），其余版本是说明原文 */
  readonly title: string;
  /** 已翻译的一整行：合并版本是「合并：〈标题〉」，其余是说明原文 */
  readonly text: string;
  /** 人物的称呼（已翻译）：主干上的合并版本是「合并人」，其余是「作者」 */
  readonly role: string;
  /** 人物在界面上的名字 */
  readonly person: string;
}

/**
 * 要呈现的版本：种类、说明与作者；经服务端读到的合并版本另带它依据的合并预览（`CommitSummary.candidateId`）。
 */
export interface VersionSource {
  readonly kind: CommitKind;
  readonly message: string;
  readonly authorId: string | null;
  readonly candidateId?: string;
}

/**
 * 版本说明的格式化：拉取结果、历史分区等经它呈现版本，不直接显示服务端写下的说明。主干上的合并版本按服务端同一判定认出
 * （`derive.ts` 的 `onTrunk()`）：升级前的双父合并版本按种类，压缩合并写下的单父版本按合并预览标识（ADMIN-US-275）。
 *
 * @param version - 版本的种类、说明、作者与合并预览标识
 * @param members - 成员列表（取显示名）
 * @param fallback - 不在成员列表里时用的身份（见 {@link personName}）
 * @returns 呈现用的说明与人物
 */
export function versionLabel(
  version: VersionSource,
  members: readonly Pick<Member, 'id' | 'email'>[],
  fallback?: { id: string; email: string } | null
): VersionLabel {
  return labelOf(version, onTrunk(version), members, fallback);
}

/**
 * 已知在主干上的版本的说明（ADMIN-US-275）：审计里合并写下的版本与覆盖标注指向的主干版本，按出处就知道在主干上，不必再按
 * {@link versionLabel} 的判定认（C12：主干上的版本一律呈现为「合并：〈标题〉」，只标合并人）。拉取摘要不用它：那里的版本带着下载的页
 * 给出的合并预览标识，经 {@link versionLabel} 呈现。
 *
 * @param version - 版本的说明与作者
 * @param members - 成员列表（取显示名）
 * @param fallback - 不在成员列表里时用的身份（见 {@link personName}）
 * @returns 呈现用的说明与人物
 */
export function trunkVersionLabel(
  version: Pick<VersionSource, 'message' | 'authorId'>,
  members: readonly Pick<Member, 'id' | 'email'>[],
  fallback?: { id: string; email: string } | null
): VersionLabel {
  return labelOf(version, true, members, fallback);
}

function labelOf(
  version: Pick<VersionSource, 'message' | 'authorId'>,
  merged: boolean,
  members: readonly Pick<Member, 'id' | 'email'>[],
  fallback: { id: string; email: string } | null | undefined
): VersionLabel {
  const title =
    merged && version.message.startsWith(mergePrefix) ? version.message.slice(mergePrefix.length) : version.message;
  return {
    merged,
    title,
    text: merged ? tx('合并：{v0}', { v0: title }) : title,
    role: tx(merged ? '合并人' : '作者'),
    person: personName(members, version.authorId, fallback)
  };
}

/**
 * 版本说明的节点：标题部分是用户录入的内容，原样显示并带 `data-user-content`（停用词走查跳过它），前缀经词条翻译。
 *
 * @param label - {@link versionLabel} 的结果
 * @returns 行内节点
 */
export function versionTitle(label: VersionLabel): HTMLElement {
  return label.merged ? withUserContent('合并：{v0}', { v0: label.title }, 'v0') : userElement('span', label.title);
}

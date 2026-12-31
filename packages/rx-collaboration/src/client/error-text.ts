/**
 * 错误的可读说法（ADMIN-US-232）：界面不直接显示浏览器或平台的原始错误消息（例如 Failed to fetch）。
 *
 * @remarks
 * 协作错误（`CollaborationError`）的消息本来就是词条原文，照常显示；其余（读取投影时 `fetch` 抛出的网络异常、写本机库时撞上的唯一约束、
 * 未预期的异常）一律映射到词条，原文只进折叠的技术详情。命令入口的网络失败在 `CollaborationApi` 里已归一成稳定的 `unavailable`。
 */
import { AiaoRxUniqueViolationError } from '@aiao/rx';
import { CollaborationError, type SchemaManifest } from '../model.js';
import { entityText, fieldTexts } from './labels.js';
import { tx } from './translate.js';

/** 一个错误的可读说法与技术详情。 */
export interface ReadableError {
  /** 说法（中文原文，显示前经 `tx()`；带实体与字段标签的已翻译，再经一次不变） */
  readonly message: string;
  /** 错误码：协作错误的码，网络异常为 `network`，撞上唯一约束为 `duplicate`，其余为 `unknown` */
  readonly code: string;
  /** 原始消息（只进技术详情）；协作错误为 null */
  readonly raw: string | null;
}

/**
 * 把任意错误换成可读说法。
 *
 * @param error - 捕获到的错误
 * @param schema - 数据模式清单，取字段的显示名；还没有读到时不给
 * @returns 说法、错误码与原始消息
 */
export function readableError(error: unknown, schema?: SchemaManifest): ReadableError {
  if (error instanceof CollaborationError) return { message: error.message, code: error.code, raw: null };
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  // 浏览器的 fetch 在断网、连接被重置、跨域失败时抛 TypeError
  if (error instanceof TypeError) return { message: '网络中断：请求没有送到，联网后可以重试', code: 'network', raw };
  // 拉取、切换与首次载入要写进本机库的内容里有重复：再试一次还是同样的内容，不能说可以再试
  if (error instanceof AiaoRxUniqueViolationError)
    return { message: duplicateText(error, schema), code: 'duplicate', raw };
  return { message: '操作没有完成：发生了未预期的错误，可以再试一次', code: 'unknown', raw };
}

/** 撞上唯一约束的说法：平台写明实体与涉及的全部字段，不写是哪两条记录。 */
const duplicateText = ({ entity, fields }: AiaoRxUniqueViolationError, schema: SchemaManifest | undefined): string =>
  tx(
    '有两条「{v0}」的「{v1}」重复，没有写进此设备，再试一次也没有用：先把其中一条改成别的取值（已经在主干里的，改好之后要合并到主干），再回来继续。此设备上的修改都还在',
    { v0: tx(entityText(entity)), v1: fieldTexts(schema, entity, fields) }
  );

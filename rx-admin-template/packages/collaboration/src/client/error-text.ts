/**
 * 错误的可读说法（ADMIN-US-232）：界面不直接显示浏览器或平台的原始错误消息（例如 Failed to fetch）。
 *
 * @remarks
 * 协作错误（`CollaborationError`）的消息本来就是词条原文，照常显示；其余（读取投影时 `fetch` 抛出的网络异常、未预期的异常）一律
 * 映射到词条，原文只进折叠的技术详情。命令入口的网络失败在 `CollaborationApi` 里已归一成稳定的 `unavailable`。
 */
import { CollaborationError } from '../model.js';

/** 一个错误的可读说法与技术详情。 */
export interface ReadableError {
  /** 说法（中文原文，显示前经 `tx()`） */
  readonly message: string;
  /** 错误码：协作错误的码，网络异常为 `network`，其余为 `unknown` */
  readonly code: string;
  /** 原始消息（只进技术详情）；协作错误为 null */
  readonly raw: string | null;
}

/**
 * 把任意错误换成可读说法。
 *
 * @param error - 捕获到的错误
 * @returns 说法、错误码与原始消息
 */
export function readableError(error: unknown): ReadableError {
  if (error instanceof CollaborationError) return { message: error.message, code: error.code, raw: null };
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  // 浏览器的 fetch 在断网、连接被重置、跨域失败时抛 TypeError
  if (error instanceof TypeError) return { message: '网络中断：请求没有送到，联网后可以重试', code: 'network', raw };
  return { message: '操作没有完成：发生了未预期的错误，可以再试一次', code: 'unknown', raw };
}

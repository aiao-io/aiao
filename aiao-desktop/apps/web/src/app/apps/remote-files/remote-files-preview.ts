import { type RemoteFileEntry, type RemoteFileErrorCode, RemoteFilesError } from './remote-files-protocol';
import type { RemoteFilesSession } from './remote-files-session';
import { CHUNK } from './remote-transfers';

/** 文本预览的上限（D-35）：超过的只显示占位与元信息。 */
export const PREVIEW_LIMIT = 512 * 1024;

export type RemotePreview =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'binary' }
  | { readonly kind: 'tooLarge' }
  | { readonly kind: 'error'; readonly code: RemoteFileErrorCode };

const decoder = new TextDecoder('utf-8', { fatal: true });

/**
 * 读一个远程文件的预览（ADESK-US-219 AC#3）：按索引里的版本逐块读，不超过 512 KiB 的 UTF-8 文本按原文给出；
 * 含 NUL 或不是合法 UTF-8 的算二进制，超限的不读，都只给占位——不截断、不伪造内容。
 * 读的途中文件变了，网关按版本拒绝（`conflict`），原因原样交给界面。
 */
export async function readPreview(
  session: Pick<RemoteFilesSession, 'read'>,
  entry: RemoteFileEntry,
  signal?: AbortSignal
): Promise<RemotePreview> {
  if ((entry.size ?? 0) > PREVIEW_LIMIT) return { kind: 'tooLarge' };
  try {
    const parts: Uint8Array[] = [];
    let total = 0;
    for (let eof = false; !eof;) {
      if (signal?.aborted) throw new RemoteFilesError('cancelled');
      const chunk = await session.read(entry, entry.version ?? '', total, CHUNK);
      if (chunk.size > PREVIEW_LIMIT || total + chunk.bytes.length > PREVIEW_LIMIT) return { kind: 'tooLarge' };
      parts.push(chunk.bytes);
      total += chunk.bytes.length;
      eof = chunk.eof || chunk.bytes.length === 0;
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    if (bytes.includes(0)) return { kind: 'binary' };
    try {
      return { kind: 'text', text: decoder.decode(bytes) };
    } catch {
      return { kind: 'binary' };
    }
  } catch (error) {
    return { kind: 'error', code: error instanceof RemoteFilesError ? error.code : 'unavailable' };
  }
}

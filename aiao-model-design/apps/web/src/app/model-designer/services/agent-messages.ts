import { hasModelOps, type ModelOp } from '@aiao-model-design/model-ops';
import type { ChatStatus, UIMessage } from 'ai';
import type {
  ChatActivity,
  ChatMessageBlock,
  ChatMessageItem,
  ChatQuestion,
  ChatToolCard
} from '../components/ai/ai-chat.types';

/** 提问工具名，与智能体注册表一致。 */
export const ASK_USER_TOOL = 'ask_user';

/** 用户不选选项、直接输入回答时回填的选项 ID；`ask_user` 的输出 schema 接受任意字符串。 */
export const CUSTOM_ANSWER_ID = 'custom';

type Part = UIMessage['parts'][number];

interface ToolPart {
  type: string;
  toolCallId: string;
  state: string;
  input?: unknown;
  output?: unknown;
  errorText?: string;
}

function isToolPart(part: Part): part is ToolPart & Part {
  return part.type.startsWith('tool-');
}

function toolParts(message: UIMessage): ToolPart[] {
  return message.parts.filter(isToolPart);
}

function toolName(part: ToolPart): string {
  return part.type.slice('tool-'.length);
}

function isTextPart(part: Part): part is Extract<Part, { type: 'text' }> {
  return part.type === 'text';
}

function outputText(output: unknown): string {
  if (typeof output !== 'object' || output === null) return '';
  const value = output as { ok?: unknown; summary?: unknown; errors?: unknown };
  if (value.ok === true && typeof value.summary === 'string') return value.summary;
  return Array.isArray(value.errors) ? value.errors.join('\n') : '';
}

function toolCard(part: ToolPart): ChatToolCard {
  const base = { id: part.toolCallId, name: toolName(part) };
  if (part.state === 'output-error') return { ...base, state: 'failed', summary: part.errorText ?? '' };
  if (part.state !== 'output-available') return { ...base, state: 'running', summary: '' };
  const ok = (part.output as { ok?: unknown } | undefined)?.ok === true;
  return { ...base, state: ok ? 'done' : 'failed', summary: outputText(part.output) };
}

function question(part: ToolPart): ChatQuestion | undefined {
  const input = part.input as Partial<Pick<ChatQuestion, 'question' | 'options'>> | undefined;
  if (!input?.question || !Array.isArray(input.options)) return undefined;
  const answer = part.state === 'output-available' ? (part.output as { label?: string } | undefined)?.label : undefined;
  return { toolCallId: part.toolCallId, question: input.question, options: input.options, answer };
}

/** 把一条助手消息的片段按顺序收成块：相邻正文合成一段，相邻的工具调用合成一组。 */
function blocksOf(message: UIMessage): ChatMessageBlock[] {
  const blocks: ChatMessageBlock[] = [];
  for (const part of message.parts) {
    const last = blocks.at(-1);
    if (isTextPart(part)) {
      if (!part.text.trim()) continue;
      if (last?.kind === 'text') last.text = `${last.text}\n\n${part.text}`;
      else blocks.push({ kind: 'text', id: `${message.id}-${blocks.length}`, text: part.text });
    } else if (isToolPart(part) && toolName(part) === ASK_USER_TOOL) {
      const asked = question(part);
      if (asked) blocks.push({ kind: 'question', id: part.toolCallId, question: asked });
    } else if (isToolPart(part)) {
      if (last?.kind === 'tools') last.tools.push(toolCard(part));
      else blocks.push({ kind: 'tools', id: part.toolCallId, tools: [toolCard(part)] });
    }
  }
  return blocks;
}

/** 流式消息此刻在做什么：看最后一个有内容的片段。 */
function activityOf(message: UIMessage): ChatActivity | undefined {
  const last = message.parts.findLast(part => part.type !== 'step-start' && !(isTextPart(part) && !part.text.trim()));
  if (last && isTextPart(last) && last.state === 'streaming') return undefined;
  if (last && isToolPart(last) && toolName(last) !== ASK_USER_TOOL && toolCard(last).state === 'running') {
    return { kind: 'tool', name: toolName(last) };
  }
  return { kind: 'thinking' };
}

function textOf(message: UIMessage): string {
  return message.parts
    .flatMap(part => (isTextPart(part) ? [part.text] : []))
    .filter(text => text.trim())
    .join('\n\n');
}

function toItem(message: UIMessage, isStreaming: boolean): ChatMessageItem {
  const item: ChatMessageItem = {
    id: message.id,
    role: message.role === 'user' ? 'user' : 'assistant',
    content: textOf(message),
    isStreaming
  };
  if (item.role === 'user') return item;
  item.blocks = blocksOf(message);
  if (isStreaming) item.activity = activityOf(message);
  return item;
}

/**
 * 把会话的 UI 消息映射为面板的消息项：助手消息按发生顺序分成正文、工具操作组与提问，
 * 正文另合并成一份 Markdown 供复制。
 *
 * 生成中且助手还没开口时，补一条空的流式助手消息作为「思考中」的占位。
 */
export function toChatItems(messages: readonly UIMessage[], status: ChatStatus): ChatMessageItem[] {
  const busy = status === 'submitted' || status === 'streaming';
  const visible = messages.filter(message => message.role !== 'system');
  const items = visible.map((message, index) =>
    toItem(message, busy && index === visible.length - 1 && message.role === 'assistant')
  );
  if (busy && items.at(-1)?.role !== 'assistant') {
    items.push({
      id: 'pending-assistant',
      role: 'assistant',
      content: '',
      isStreaming: true,
      blocks: [],
      activity: { kind: 'thinking' }
    });
  }
  return items;
}

/** 最后一条助手消息里还没回答的提问，返回其 `toolCallId`。 */
export function pendingQuestion(messages: readonly UIMessage[]): string | undefined {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') return undefined;
  return toolParts(last).find(part => toolName(part) === ASK_USER_TOOL && part.state === 'input-available')?.toolCallId;
}

/** 一次需要写入 AI 分支的工具输出。 */
export interface PendingToolOutput {
  toolCallId: string;
  ops: ModelOp[];
}

/** 按出现顺序列出带操作、且 `toolCallId` 不在已写入集合里的工具输出。 */
export function unappliedToolOutputs(
  messages: readonly UIMessage[],
  applied: ReadonlySet<string>
): PendingToolOutput[] {
  return messages.flatMap(message =>
    toolParts(message)
      .filter(part => part.state === 'output-available' && !applied.has(part.toolCallId) && hasModelOps(part.output))
      .map(part => ({ toolCallId: part.toolCallId, ops: (part.output as { ops: ModelOp[] }).ops }))
  );
}

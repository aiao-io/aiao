import type { PropertyTypeName, RelationKindName } from '@aiao-model-design/model-ops';
import { applyOps, INVERSE_KIND, type ModelOp, type ModelSnapshot } from '@aiao-model-design/model-ops';
import type { ChatSessionPersistedState } from '@trigger.dev/sdk/chat';
import type { UIMessage, UIMessageChunk } from 'ai';
import type { AgentConfig, AgentGateway } from '../app/model-designer/interfaces/designer.interface';
import type { AgentTransport } from '../app/model-designer/services/agent-transport';

/**
 * 夹具开关：写进 localStorage 后刷新页面生效。
 *
 * - `ready`（默认）：已登录、智能体可用
 * - `signed-out` / `unconfigured` / `unavailable`：AI 入口不可用的三种原因
 */
export const AGENT_FIXTURE_MODE_KEY = 'md-agent-fixture';

/** 流式片段之间的间隔倍数，写进 localStorage 后刷新生效；截图或手动预览时调大。 */
export const AGENT_FIXTURE_SPEED_KEY = 'md-agent-fixture-speed';

type FixtureMode = 'ready' | 'signed-out' | 'unconfigured' | 'unavailable';

function readSetting(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function fixtureMode(): FixtureMode {
  const value = readSetting(AGENT_FIXTURE_MODE_KEY);
  return value === 'signed-out' || value === 'unconfigured' || value === 'unavailable' ? value : 'ready';
}

function fixtureSpeed(): number {
  const value = Number(readSetting(AGENT_FIXTURE_SPEED_KEY));
  return Number.isFinite(value) && value > 0 ? value : 1;
}

/** 脚本化的网关：不发请求，按夹具开关回答配置与登录状态。 */
export class ScriptedAgentGateway implements AgentGateway {
  readonly #mode = fixtureMode();

  async config(): Promise<AgentConfig> {
    if (this.#mode === 'unavailable') throw new Error('Worker 配置了开发环境密钥');
    if (this.#mode === 'unconfigured') return { enabled: false };
    return { enabled: true, apiUrl: 'https://agent.fixture.invalid', task: 'model-designer' };
  }

  async currentUserId(): Promise<string | null> {
    return this.#mode === 'signed-out' ? null : 'fixture-designer';
  }

  async session(): Promise<{ publicAccessToken: string }> {
    return { publicAccessToken: 'fixture-token' };
  }
}

interface Step {
  chunk: UIMessageChunk;
  delay: number;
}

const newId = () => crypto.randomUUID();

/** 一轮回复的片段序列；建模工具在草稿上校验，和真实智能体一样失败时把原因还回去。 */
class TurnScript {
  #draft: ModelSnapshot;
  #textCount = 0;
  readonly steps: Step[] = [];

  get draft(): ModelSnapshot {
    return this.#draft;
  }

  constructor(
    draft: ModelSnapshot,
    readonly speed: number
  ) {
    this.#draft = draft;
    this.steps.push({ chunk: { type: 'start', messageId: newId() }, delay: 0 });
    this.steps.push({ chunk: { type: 'start-step' }, delay: 0 });
  }

  text(value: string): this {
    const id = `text-${++this.#textCount}`;
    this.steps.push({ chunk: { type: 'text-start', id }, delay: 200 * this.speed });
    for (let index = 0; index < value.length; index += 3) {
      this.steps.push({
        chunk: { type: 'text-delta', id, delta: value.slice(index, index + 3) },
        delay: 12 * this.speed
      });
    }
    this.steps.push({ chunk: { type: 'text-end', id }, delay: 0 });
    return this;
  }

  /** 建模工具：操作在草稿上通过校验才带上 `ops`，否则输出失败原因。 */
  model(toolName: string, ops: ModelOp[], summary: string): this {
    const result = applyOps(this.#draft, ops);
    if (result.ok) this.#draft = result.snapshot;
    const output = result.ok ? { ok: true, ops, summary } : { ok: false, errors: result.errors.map(e => e.message) };
    return this.#tool(toolName, { summary }, output);
  }

  /** 只读工具，例如校验模型。 */
  read(toolName: string, summary: string): this {
    return this.#tool(toolName, {}, { ok: true, ops: [], summary });
  }

  /** 向用户提问：没有输出，本轮以待回答的工具调用结束。 */
  ask(question: string, options: { id: string; label: string; description?: string }[]): this {
    const toolCallId = newId();
    this.steps.push({ chunk: { type: 'tool-input-start', toolCallId, toolName: 'ask_user' }, delay: 150 * this.speed });
    this.steps.push({
      chunk: { type: 'tool-input-available', toolCallId, toolName: 'ask_user', input: { question, options } },
      delay: 200 * this.speed
    });
    return this;
  }

  fail(errorText: string): this {
    this.steps.push({ chunk: { type: 'error', errorText }, delay: 400 * this.speed });
    return this;
  }

  finish(): Step[] {
    this.steps.push({ chunk: { type: 'finish-step' }, delay: 0 });
    this.steps.push({ chunk: { type: 'finish' }, delay: 0 });
    return this.steps;
  }

  #tool(toolName: string, input: unknown, output: unknown): this {
    const toolCallId = newId();
    this.steps.push({ chunk: { type: 'tool-input-start', toolCallId, toolName }, delay: 150 * this.speed });
    this.steps.push({ chunk: { type: 'tool-input-available', toolCallId, toolName, input }, delay: 250 * this.speed });
    this.steps.push({ chunk: { type: 'tool-output-available', toolCallId, output }, delay: 450 * this.speed });
    return this;
  }
}

interface PropertySpec {
  name: string;
  type: PropertyTypeName;
  displayName: string;
  required?: boolean;
}

interface EntitySpec {
  name: string;
  displayName: string;
  properties: PropertySpec[];
}

/** 新建实体连同属性的操作，返回实体 ID 与属性名到 ID 的映射。 */
function entityOps(spec: EntitySpec): { id: string; ops: ModelOp[]; propertyIds: Map<string, string> } {
  const id = newId();
  const propertyIds = new Map<string, string>();
  const ops: ModelOp[] = [
    { op: 'addEntity', entity: { id, name: spec.name, displayName: spec.displayName, entityNamespace: null } }
  ];
  for (const property of spec.properties) {
    const propertyId = newId();
    propertyIds.set(property.name, propertyId);
    ops.push({
      op: 'addProperty',
      entityId: id,
      property: {
        id: propertyId,
        name: property.name,
        propertyType: property.type,
        displayName: property.displayName,
        isRequired: property.required ?? false,
        isNullable: !(property.required ?? false),
        isUnique: false,
        defaultValue: null,
        enumValues: null
      }
    });
  }
  return { id, ops, propertyIds };
}

interface LinkSpec {
  from: string;
  to: string;
  kind: RelationKindName;
  name: string;
  inverseName: string;
  cascade?: boolean;
}

/** 一次建立关系的两端，互相指向。 */
function linkOps(link: LinkSpec): ModelOp[] {
  const forward = newId();
  const inverse = newId();
  return [
    {
      op: 'addRelation',
      entityId: link.from,
      relation: {
        id: forward,
        name: link.name,
        relationKind: link.kind,
        mappedEntityId: link.to,
        mappedPropertyId: inverse,
        onDeleteAction: link.cascade ? 'CASCADE' : null
      }
    },
    {
      op: 'addRelation',
      entityId: link.to,
      relation: {
        id: inverse,
        name: link.inverseName,
        relationKind: INVERSE_KIND[link.kind],
        mappedEntityId: link.from,
        mappedPropertyId: forward,
        onDeleteAction: null
      }
    }
  ];
}

function blogTurn(script: TurnScript): Step[] {
  const post = entityOps({
    name: 'Post',
    displayName: '文章',
    properties: [
      { name: 'title', type: 'string', displayName: '标题', required: true },
      { name: 'content', type: 'string', displayName: '正文' },
      { name: 'publishedAt', type: 'date', displayName: '发布时间' }
    ]
  });
  const comment = entityOps({
    name: 'Comment',
    displayName: '评论',
    properties: [{ name: 'body', type: 'string', displayName: '内容', required: true }]
  });
  const tag = entityOps({
    name: 'Tag',
    displayName: '标签',
    properties: [{ name: 'name', type: 'string', displayName: '名称', required: true }]
  });
  const publishedAt = post.propertyIds.get('publishedAt') ?? '';
  return script
    .text('好的，我先搭一个博客的基础模型：文章、评论和标签。')
    .model(
      'add_entities',
      [...post.ops, ...comment.ops, ...tag.ops],
      '已新增 3 个实体：Post（3 个属性）、Comment（1 个属性）、Tag（1 个属性）'
    )
    .model(
      'link_entities',
      linkOps({
        from: post.id,
        to: comment.id,
        kind: 'ONE_TO_MANY',
        name: 'comments',
        inverseName: 'post',
        cascade: true
      }),
      '已建立关系：Post 1:N Comment（评论随文章删除）'
    )
    .model(
      'link_entities',
      linkOps({ from: post.id, to: tag.id, kind: 'MANY_TO_MANY', name: 'title', inverseName: 'posts' }),
      '已建立关系：Post N:N Tag'
    )
    .model(
      'link_entities',
      linkOps({ from: post.id, to: tag.id, kind: 'MANY_TO_MANY', name: 'tags', inverseName: 'posts' }),
      '已建立关系：Post N:N Tag'
    )
    .model(
      'add_index',
      [{ op: 'addIndex', entityId: post.id, index: { id: newId(), propertyIds: [publishedAt], isUnique: false } }],
      '已为 Post 新增索引：publishedAt'
    )
    .read('validate_model', '模型校验通过')
    .text(
      '博客模型建好了：\n\n- **Post**：标题、正文、发布时间，按发布时间建了索引\n- **Comment**：随文章级联删除\n- **Tag**：与文章多对多\n\n需要的话，我可以再加上作者 `User`。'
    )
    .finish();
}

const ORDER_OPTIONS = [
  { id: 'direct', label: '直接多对多', description: '只记录订单里有哪些商品' },
  { id: 'item', label: '经订单明细', description: '明细记录数量和成交单价，适合真实交易' }
];

function orderQuestionTurn(script: TurnScript): Step[] {
  return script
    .text('订单和商品的关联方式会让模型完全不同，先确认一下。')
    .ask('订单与商品怎么关联？', ORDER_OPTIONS)
    .finish();
}

function orderTurn(script: TurnScript, answer: { optionId: string; label: string }): Step[] {
  const order = entityOps({
    name: 'Order',
    displayName: '订单',
    properties: [
      { name: 'orderNo', type: 'string', displayName: '订单号', required: true },
      { name: 'total', type: 'number', displayName: '总金额' }
    ]
  });
  const product = entityOps({
    name: 'Product',
    displayName: '商品',
    properties: [
      { name: 'name', type: 'string', displayName: '名称', required: true },
      { name: 'price', type: 'number', displayName: '价格' }
    ]
  });
  const intro = answer.optionId === 'direct' ? '按直接多对多建模。' : `按「${answer.label}」处理：订单经明细关联商品。`;
  script
    .text(intro)
    .model('add_entities', [...order.ops, ...product.ops], '已新增 2 个实体：Order（2 个属性）、Product（2 个属性）');
  if (answer.optionId === 'direct') {
    script.model(
      'link_entities',
      linkOps({ from: order.id, to: product.id, kind: 'MANY_TO_MANY', name: 'products', inverseName: 'orders' }),
      '已建立关系：Order N:N Product'
    );
    return script.text('订单与商品是直接多对多，适合只关心「买了什么」的场景。').finish();
  }
  const item = entityOps({
    name: 'OrderItem',
    displayName: '订单明细',
    properties: [
      { name: 'quantity', type: 'integer', displayName: '数量', required: true },
      { name: 'unitPrice', type: 'number', displayName: '成交单价', required: true }
    ]
  });
  return script
    .model('add_entities', item.ops, '已新增 1 个实体：OrderItem（2 个属性）')
    .model(
      'link_entities',
      [
        ...linkOps({
          from: order.id,
          to: item.id,
          kind: 'ONE_TO_MANY',
          name: 'items',
          inverseName: 'order',
          cascade: true
        }),
        ...linkOps({ from: product.id, to: item.id, kind: 'ONE_TO_MANY', name: 'orderItems', inverseName: 'product' })
      ],
      '已建立关系：Order 1:N OrderItem、Product 1:N OrderItem'
    )
    .read('validate_model', '模型校验通过')
    .text('订单经 **OrderItem** 关联商品，明细记录数量和成交单价，明细随订单删除。')
    .finish();
}

function explainTurn(script: TurnScript): Step[] {
  const entities = script.draft.entities;
  if (!entities.length) {
    return script.text('当前模型还是空的。可以先描述业务，比如「设计一个博客系统」，我来建实体和关系。').finish();
  }
  const lines = entities.map(entity => {
    const links = entity.relations.map(relation => relation.name).join('、') || '无';
    return `- **${entity.name}**：${entity.properties.length} 个属性，关系：${links}`;
  });
  return script
    .text(`当前模型有 ${entities.length} 个实体：\n\n${lines.join('\n')}\n\n要调整哪一部分，直接告诉我。`)
    .finish();
}

function slowTurn(script: TurnScript): Step[] {
  const paragraph = '先梳理业务里的核心对象，再确定它们之间的关系与约束，最后补上常用查询需要的索引。';
  return script.text(Array.from({ length: 8 }, () => paragraph).join('\n\n')).finish();
}

/** 最后一条消息是已回答的提问时，取出回答。 */
function answeredQuestion(messages: readonly UIMessage[]): { optionId: string; label: string } | null {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') return null;
  for (const part of last.parts) {
    const tool = part as { type: string; state?: string; output?: { optionId?: string; label?: string } };
    if (tool.type === 'tool-ask_user' && tool.state === 'output-available' && tool.output?.label) {
      return { optionId: tool.output.optionId ?? 'custom', label: tool.output.label };
    }
  }
  return null;
}

function lastUserText(messages: readonly UIMessage[]): string {
  const user = messages.findLast(message => message.role === 'user');
  return (user?.parts ?? []).flatMap(part => (part.type === 'text' ? [part.text] : [])).join('\n');
}

/** 按最后一条消息挑一段脚本。 */
function scriptFor(messages: readonly UIMessage[], trigger: string, script: TurnScript): Step[] {
  const answer = answeredQuestion(messages);
  if (answer) return orderTurn(script, answer);
  const text = lastUserText(messages);
  if (text.includes('失败') && trigger !== 'regenerate-message') {
    return script.text('正在整理模型……').fail('模型服务超时，请重试').finish();
  }
  if (text.includes('博客')) return blogTurn(script);
  if (text.includes('订单')) return orderQuestionTurn(script);
  if (text.includes('慢')) return slowTurn(script);
  return explainTurn(script);
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });
}

function streamOf(steps: Step[], signal: AbortSignal): ReadableStream<UIMessageChunk> {
  return new ReadableStream<UIMessageChunk>({
    async start(controller) {
      for (const step of steps) {
        await wait(step.delay, signal);
        if (signal.aborted) break;
        controller.enqueue(step.chunk);
      }
      controller.close();
    }
  });
}

type SendOptions = Parameters<AgentTransport['sendMessages']>[0];

/**
 * 脚本化的会话传输：不连 Trigger.dev，按用户消息里的关键词回放一段预先写好的回复。
 *
 * 「博客」建三个实体（其中一次关系名冲突、校验失败后改正）；「订单」先提问，回答后按所选建模；
 * 「失败」中途报错，重试后正常；「慢」是一段长回复，用来停止；其余问题按当前模型回答。
 */
export class ScriptedAgentTransport implements AgentTransport {
  readonly #speed = fixtureSpeed();
  #model: ModelSnapshot = { entities: [] };
  #turns = 0;
  #abort: AbortController | null = null;

  setClientData(data: Record<string, unknown> | undefined): void {
    const model = data?.['model'] as ModelSnapshot | undefined;
    if (model) this.#model = model;
  }

  async sendMessages(options: SendOptions): Promise<ReadableStream<UIMessageChunk>> {
    this.#turns++;
    const abort = new AbortController();
    this.#abort = abort;
    options.abortSignal?.addEventListener('abort', () => abort.abort(), { once: true });
    const steps = scriptFor(options.messages, options.trigger, new TurnScript(this.#model, this.#speed));
    return streamOf(steps, abort.signal);
  }

  async reconnectToStream(): Promise<ReadableStream<UIMessageChunk> | null> {
    return null;
  }

  async stopGeneration(): Promise<boolean> {
    this.#abort?.abort();
    return true;
  }

  getSession(): ChatSessionPersistedState {
    return { publicAccessToken: 'fixture-token', lastEventId: `turn-${this.#turns}`, isStreaming: false };
  }
}

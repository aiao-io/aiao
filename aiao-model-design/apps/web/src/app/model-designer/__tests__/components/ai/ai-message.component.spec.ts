import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatAnswer, ChatMessageItem } from '../../../components/ai/ai-chat.types';
import { AiMessageComponent } from '../../../components/ai/ai-message.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';

const question = {
  toolCallId: 'q1',
  question: '订单与商品怎么关联？',
  options: [
    { id: 'direct', label: '直接多对多' },
    { id: 'item', label: '经订单明细', description: '明细记录数量和单价' }
  ]
};

function render(message: ChatMessageItem, answerDisabled = false) {
  TestBed.configureTestingModule({
    imports: [AiMessageComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiMessageComponent);
  fixture.componentRef.setInput('message', message);
  fixture.componentRef.setInput('answerDisabled', answerDisabled);
  fixture.detectChanges();
  const answers: ChatAnswer[] = [];
  fixture.componentInstance.answer.subscribe(value => answers.push(value));
  return { fixture, host: fixture.nativeElement as HTMLElement, answers };
}

function buttonNamed(host: HTMLElement, name: string): HTMLButtonElement {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.includes(name));
  if (!button) throw new Error(`没有找到按钮「${name}」`);
  return button;
}

describe('AiMessageComponent', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('用户消息是右侧气泡，按原文显示', () => {
    const { host } = render({ id: 'u1', role: 'user', content: '建一个 **博客**\n带评论' });
    const bubble = host.querySelector('[data-role="user"]') as HTMLElement;
    expect(bubble.textContent).toContain('建一个 **博客**');
    expect(bubble.querySelector('strong')).toBeNull();
    expect(host.querySelector('lib-ai-tool-group')).toBeNull();
  });

  it('助手消息按块的顺序显示正文、操作组与提问，正文按 Markdown 渲染', () => {
    const { host } = render({
      id: 'a1',
      role: 'assistant',
      content: '好的\n\n**建好了**',
      blocks: [
        { kind: 'text', id: 'a1-0', text: '好的' },
        { kind: 'tools', id: 'c1', tools: [{ id: 'c1', name: 'add_entities', state: 'done', summary: '' }] },
        { kind: 'question', id: 'q1', question: { ...question, answer: '经订单明细' } },
        { kind: 'text', id: 'a1-3', text: '**建好了**' }
      ]
    });
    const order = [...host.querySelectorAll('[data-block]')].map(item => item.getAttribute('data-block'));
    expect(order).toEqual(['text', 'tools', 'question', 'text']);
    expect(host.querySelector('[data-role="assistant"]')).not.toBeNull();
    expect(host.querySelector('strong')?.textContent).toBe('建好了');
  });

  it('没有内容块的旧会话消息按正文显示', () => {
    const { host } = render({ id: 'a1', role: 'assistant', content: '旧的 *回复*' });
    expect(host.querySelector('em')?.textContent).toBe('回复');
  });

  it('流式消息显示此刻在做什么，并标为忙碌', () => {
    const thinking = render({
      id: 'a1',
      role: 'assistant',
      content: '',
      isStreaming: true,
      blocks: [],
      activity: { kind: 'thinking' }
    });
    expect(thinking.host.querySelector('[role="status"]')?.textContent).toContain('思考中…');
    expect(thinking.host.querySelector('[data-role="assistant"]')?.getAttribute('aria-busy')).toBe('true');
    expect(thinking.host.textContent).not.toContain('复制');
    TestBed.resetTestingModule();

    const tool = render({
      id: 'a1',
      role: 'assistant',
      content: '',
      isStreaming: true,
      blocks: [],
      activity: { kind: 'tool', name: 'link_entities' }
    });
    expect(tool.host.querySelector('[role="status"]')?.textContent).toContain('正在建立关系…');
  });

  it('未回答的提问列出选项与可直接输入的提示，点选项发出回答', () => {
    const { host, answers } = render({
      id: 'a1',
      role: 'assistant',
      content: '',
      blocks: [{ kind: 'question', id: 'q1', question }]
    });
    expect(host.textContent).toContain('也可以在下方输入框直接写你的回答');
    expect(host.textContent).toContain('明细记录数量和单价');
    buttonNamed(host, '经订单明细').click();
    expect(answers).toEqual([{ toolCallId: 'q1', optionId: 'item', label: '经订单明细' }]);
  });

  it('生成中时提问的选项禁用', () => {
    const { host } = render(
      { id: 'a1', role: 'assistant', content: '', blocks: [{ kind: 'question', id: 'q1', question }] },
      true
    );
    expect(buttonNamed(host, '直接多对多').disabled).toBe(true);
  });

  it('回答后卡片标出所选答案，不再列出选项', () => {
    const { host } = render({
      id: 'a1',
      role: 'assistant',
      content: '',
      blocks: [{ kind: 'question', id: 'q1', question: { ...question, answer: '经明细，还要记录折扣' } }]
    });
    const card = host.querySelector('[data-block="question"]') as HTMLElement;
    expect(card.textContent).toContain('已回答');
    expect(card.textContent).toContain('经明细，还要记录折扣');
    expect(card.querySelectorAll('button')).toHaveLength(0);
  });

  it('复制按钮常驻，点后复制正文并提示已复制', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { fixture, host } = render({
      id: 'a1',
      role: 'assistant',
      content: '建好了',
      blocks: [{ kind: 'text', id: 'a1-0', text: '建好了' }]
    });
    const copy = host.querySelector('button[aria-label="复制"]') as HTMLButtonElement;
    expect(copy).not.toBeNull();
    copy.click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith('建好了'));
    fixture.detectChanges();
    expect(host.querySelector('button[aria-label="已复制"]')).not.toBeNull();
  });
});

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import type { ChatMessageItem } from '../../../components/ai/ai-chat.types';
import { AiMessageListComponent } from '../../../components/ai/ai-message-list.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';

const messages: ChatMessageItem[] = [
  { id: 'u1', role: 'user', content: '设计一个博客' },
  { id: 'a1', role: 'assistant', content: '好的', blocks: [{ kind: 'text', id: 'a1-0', text: '好的' }] }
];

function render() {
  TestBed.configureTestingModule({
    imports: [AiMessageListComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiMessageListComponent);
  fixture.componentRef.setInput('messages', messages);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const log = host.querySelector('[role="log"]') as HTMLElement;
  return { fixture, host, log };
}

/** happy-dom 不做布局，滚动尺寸按用例写死。 */
function layout(element: HTMLElement, size: { scrollHeight: number; clientHeight: number; scrollTop: number }) {
  for (const [key, value] of Object.entries(size)) Object.defineProperty(element, key, { configurable: true, value });
}

describe('AiMessageListComponent', () => {
  it('按顺序渲染消息，列表是带名字的对话记录区域', () => {
    const { host, log } = render();
    expect(log.getAttribute('aria-label')).toBe('对话内容');
    expect(host.querySelectorAll('lib-ai-message')).toHaveLength(2);
  });

  it('向上阅读时出现「滚动到底部」，点它回到底部并隐藏按钮', () => {
    const { fixture, host, log } = render();
    const scrollTo = vi.fn();
    log.scrollTo = scrollTo as typeof log.scrollTo;

    layout(log, { scrollHeight: 1000, clientHeight: 300, scrollTop: 100 });
    log.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    const button = host.querySelector('button[aria-label="滚动到底部"]') as HTMLButtonElement;
    expect(button).not.toBeNull();

    button.click();
    fixture.detectChanges();
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 1000, behavior: 'smooth' });
    expect(host.querySelector('button[aria-label="滚动到底部"]')).toBeNull();
  });

  it('停在底部附近时不显示按钮', () => {
    const { fixture, host, log } = render();
    layout(log, { scrollHeight: 1000, clientHeight: 300, scrollTop: 680 });
    log.dispatchEvent(new Event('scroll'));
    fixture.detectChanges();
    expect(host.querySelector('button[aria-label="滚动到底部"]')).toBeNull();
  });
});

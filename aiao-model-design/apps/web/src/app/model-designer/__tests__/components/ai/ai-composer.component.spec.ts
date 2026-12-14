import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AiComposerComponent } from '../../../components/ai/ai-composer.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';

const ai = ZH_TRANSLATIONS.ai;

function render(inputs: { busy?: boolean; aborting?: boolean; disabled?: boolean; awaitingAnswer?: boolean } = {}) {
  TestBed.configureTestingModule({
    imports: [AiComposerComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiComposerComponent);
  fixture.componentRef.setInput('busy', inputs.busy ?? false);
  fixture.componentRef.setInput('aborting', inputs.aborting ?? false);
  fixture.componentRef.setInput('disabled', inputs.disabled ?? false);
  fixture.componentRef.setInput('awaitingAnswer', inputs.awaitingAnswer ?? false);
  fixture.componentRef.setInput('placeholder', '描述你想要的数据模型…');
  fixture.detectChanges();
  document.body.append(fixture.nativeElement);
  const host = fixture.nativeElement as HTMLElement;
  const textarea = host.querySelector('textarea') as HTMLTextAreaElement;
  const sent: string[] = [];
  let stops = 0;
  fixture.componentInstance.send.subscribe(value => sent.push(value));
  fixture.componentInstance.stop.subscribe(() => stops++);
  const type = (value: string) => {
    textarea.value = value;
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const enter = (init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, ...init });
    textarea.dispatchEvent(event);
    fixture.detectChanges();
    return event;
  };
  return { fixture, host, textarea, sent, stopCount: () => stops, type, enter };
}

describe('AiComposerComponent', () => {
  it('Enter 发送去掉首尾空白的文字并清空，焦点留在输入框', () => {
    const { textarea, sent, type, enter, fixture } = render();
    textarea.focus();
    type('  设计一个博客  ');
    const event = enter();
    expect(event.defaultPrevented).toBe(true);
    expect(sent).toEqual(['设计一个博客']);
    expect(fixture.componentInstance.value()).toBe('');
    expect(textarea.value).toBe('');
    expect(document.activeElement).toBe(textarea);
  });

  it('Shift+Enter 换行、输入法组字时 Enter 不发送，空白内容不发送', () => {
    const { sent, type, enter, textarea } = render();
    type('第一行');
    expect(enter({ shiftKey: true }).defaultPrevented).toBe(false);
    textarea.dispatchEvent(new CompositionEvent('compositionstart'));
    enter();
    textarea.dispatchEvent(new CompositionEvent('compositionend'));
    type('   ');
    enter();
    expect(sent).toEqual([]);
  });

  it('生成中仍可输入但不能发送，发送按钮换成停止', () => {
    const { host, textarea, sent, type, enter, stopCount } = render({ busy: true });
    expect(textarea.disabled).toBe(false);
    type('下一条');
    enter();
    expect(sent).toEqual([]);
    expect(host.textContent).toContain(ai.generatingHint);
    expect(host.querySelector(`button[aria-label="${ai.send}"]`)).toBeNull();
    (host.querySelector(`button[aria-label="${ai.stopGenerating}"]`) as HTMLButtonElement).click();
    expect(stopCount()).toBe(1);
  });

  it('正在停止时停止按钮禁用', () => {
    const { host } = render({ busy: true, aborting: true });
    const stop = host.querySelector(`button[aria-label="${ai.stopping}"]`) as HTMLButtonElement;
    expect(stop.disabled).toBe(true);
  });

  it('不可用时输入框禁用', () => {
    const { textarea, host } = render({ disabled: true });
    expect(textarea.disabled).toBe(true);
    expect((host.querySelector(`button[aria-label="${ai.send}"]`) as HTMLButtonElement).disabled).toBe(true);
  });

  it('提问待回答时提示可以直接输入回答', () => {
    const { host, sent, type, enter } = render({ awaitingAnswer: true });
    expect(host.textContent).toContain(ai.answerHint);
    type('经明细');
    enter();
    expect(sent).toEqual(['经明细']);
  });

  it('外部写入的文字出现在输入框里，focus() 聚焦输入框', () => {
    const { fixture, textarea } = render();
    fixture.componentInstance.value.set(ai.suggestionBlog);
    fixture.detectChanges();
    fixture.componentInstance.focus();
    expect(textarea.value).toBe(ai.suggestionBlog);
    expect(document.activeElement).toBe(textarea);
  });
});

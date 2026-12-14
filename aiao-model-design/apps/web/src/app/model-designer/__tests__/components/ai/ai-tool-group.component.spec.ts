import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { ChatToolCard } from '../../../components/ai/ai-chat.types';
import { AiToolGroupComponent } from '../../../components/ai/ai-tool-group.component';
import { MODEL_DESIGNER_TRANSLATIONS } from '../../../i18n/translations';
import { ZH_TRANSLATIONS } from '../../../i18n/zh';

const done = (id: string, name: string, summary = '好了'): ChatToolCard => ({ id, name, state: 'done', summary });

function render(tools: ChatToolCard[], live = false) {
  TestBed.configureTestingModule({
    imports: [AiToolGroupComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(AiToolGroupComponent);
  fixture.componentRef.setInput('tools', tools);
  fixture.componentRef.setInput('live', live);
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const toggle = () => host.querySelector('button') as HTMLButtonElement;
  return { fixture, host, toggle };
}

describe('AiToolGroupComponent', () => {
  it('结束后折叠成一行摘要，未通过校验的单独计数', () => {
    const { host, toggle } = render([
      done('c1', 'add_entities'),
      { id: 'c2', name: 'link_entities', state: 'failed', summary: '字段 Post.title 已存在' },
      done('c3', 'link_entities'),
      done('c4', 'validate_model')
    ]);
    expect(toggle().textContent).toContain('已完成 3 项操作');
    expect(toggle().textContent).toContain('1 项未通过校验');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelectorAll('li')).toHaveLength(0);
  });

  it('展开后逐项列出操作名与结果', () => {
    const { fixture, host, toggle } = render([
      done('c1', 'add_entities', '已新增 3 个实体'),
      { id: 'c2', name: 'link_entities', state: 'failed', summary: '字段 Post.title 已存在' }
    ]);
    toggle().click();
    fixture.detectChanges();
    const items = [...host.querySelectorAll('li')];
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    expect(items.map(item => item.getAttribute('data-state'))).toEqual(['done', 'failed']);
    expect(items[0].textContent).toContain('新建实体');
    expect(items[0].textContent).toContain('已新增 3 个实体');
    expect(items[1].textContent).toContain('字段 Post.title 已存在');
  });

  it('进行中时摘要写明当前操作', () => {
    const { toggle } = render(
      [done('c1', 'add_entities'), { id: 'c2', name: 'link_entities', state: 'running', summary: '' }],
      true
    );
    expect(toggle().textContent).toContain('正在建立关系…');
  });

  it('本轮已结束却没有结果的操作记为已中断', () => {
    const { fixture, host, toggle } = render(
      [done('c1', 'add_entities'), { id: 'c2', name: 'link_entities', state: 'running', summary: '' }],
      false
    );
    expect(toggle().textContent).toContain('已完成 1 项操作');
    expect(toggle().textContent).toContain('已中断');
    toggle().click();
    fixture.detectChanges();
    expect(host.querySelectorAll('li')[1].getAttribute('data-state')).toBe('interrupted');
  });

  it('不认识的工具名原样显示', () => {
    const { fixture, host, toggle } = render([done('c1', 'future_tool')]);
    toggle().click();
    fixture.detectChanges();
    expect(host.querySelector('li')?.textContent).toContain('future_tool');
  });
});

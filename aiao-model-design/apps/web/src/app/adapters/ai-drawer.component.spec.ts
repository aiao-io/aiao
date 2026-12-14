import { Component, signal, TemplateRef, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { MODEL_DESIGNER_TRANSLATIONS, ZH_TRANSLATIONS } from '../model-designer/i18n';
import { AiDrawerComponent } from './ai-drawer.component';
import { AiDrawerService } from './ai-drawer.service';

/** 宿主模板里的面板内容，由用例注册进抽屉 */
@Component({
  selector: 'aiao-test-host',
  imports: [AiDrawerComponent],
  template: `
    <ng-template #panel><textarea aria-label="草稿"></textarea></ng-template>
    <aiao-ai-drawer />
  `
})
class HostComponent {
  readonly panel = viewChild.required<TemplateRef<unknown>>('panel');
}

function render() {
  TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [{ provide: MODEL_DESIGNER_TRANSLATIONS, useValue: signal(ZH_TRANSLATIONS) }]
  });
  const fixture = TestBed.createComponent(HostComponent);
  const drawer = TestBed.inject(AiDrawerService);
  fixture.detectChanges();
  drawer.registerContent(fixture.componentInstance.panel());
  fixture.detectChanges();
  const host = fixture.nativeElement as HTMLElement;
  const aside = () => host.querySelector('aside') as HTMLElement;
  return { fixture, drawer, host, aside };
}

describe('AiDrawerComponent', () => {
  it('抽屉只是容器：没有自己的标题栏，面板内容放在里面', () => {
    const { fixture, drawer, aside } = render();
    drawer.open();
    fixture.detectChanges();
    expect(aside().getAttribute('aria-label')).toBe('AI');
    expect(aside().querySelector('header')).toBeNull();
    expect(aside().querySelector('textarea')).not.toBeNull();
  });

  it('关上只是隐藏，再打开时还是同一份内容（草稿还在）', () => {
    const { fixture, drawer, aside } = render();
    drawer.open();
    fixture.detectChanges();
    const textarea = aside().querySelector('textarea') as HTMLTextAreaElement;
    textarea.value = '还没发出去的草稿';

    drawer.close();
    fixture.detectChanges();
    expect(aside().classList).toContain('hidden');

    drawer.open();
    fixture.detectChanges();
    expect(aside().classList).not.toContain('hidden');
    expect(aside().querySelector('textarea')).toBe(textarea);
    expect(textarea.value).toBe('还没发出去的草稿');
  });

  it('移动端遮罩只在打开时出现，点它关上抽屉', () => {
    const { fixture, drawer, host } = render();
    expect(host.querySelector(`button[aria-label="${ZH_TRANSLATIONS.ai.closePanel}"]`)).toBeNull();
    drawer.open();
    fixture.detectChanges();
    (host.querySelector(`button[aria-label="${ZH_TRANSLATIONS.ai.closePanel}"]`) as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(drawer.isOpen()).toBe(false);
  });
});

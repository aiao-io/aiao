import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type App } from 'vue';
import AssetCategoryCreate from './asset-category-create.vue';

vi.mock('@aiao/rxdb-i18n-vue', () => ({ useI18n: () => ({ t: () => '新建分类' }) }));
/** 标准新建弹窗的替身：写出元数据名称，取消与保存两个动作。 */
vi.mock('@aiao/rxdb-model-vue', async () => {
  const { defineComponent: define, h: render } = await import('vue');
  return {
    EntityCreateDialog: define({
      props: ['data'],
      emits: ['closed', 'form-created'],
      setup:
        (props, { emit }) =>
        () => [
          render('span', null, props['data']?.metadata?.name ?? ''),
          render('button', { onClick: () => emit('closed') }, '取消'),
          render(
            'button',
            {
              onClick: () => {
                emit('form-created', 'category-1');
                emit('closed');
              }
            },
            '保存'
          )
        ]
    })
  };
});

describe('资产分类的新建入口（ADMIN-US-238）', () => {
  let container: HTMLElement;
  let app: App | undefined;
  const select = vi.fn<(id: string) => void>();

  beforeEach(() => {
    container = document.createElement('div');
    document.body.append(container);
    select.mockReset();
  });

  afterEach(() => {
    app?.unmount();
    app = undefined;
    container.remove();
  });

  it('另开资产分类标准弹窗，取消不选中，保存后回填新记录 ID', async () => {
    app = createApp(AssetCategoryCreate, { select });
    app.mount(container);
    await nextTick();
    const button = (name: string) =>
      [...container.querySelectorAll('button')].find(candidate => candidate.textContent?.trim() === name);
    const openButton = container.querySelector('button')!;
    // 按钮只有图标：可访问名称与悬浮提示来自翻译词条
    expect(openButton.getAttribute('aria-label')).toBe('新建分类');
    expect(openButton.getAttribute('title')).toBe('新建分类');
    expect(openButton.getAttribute('type')).toBe('button');
    expect(openButton.querySelector('svg')).not.toBeNull();

    openButton.click();
    await nextTick();
    expect(container.textContent).toContain('AssetCategory');
    // 取消：关掉弹窗，没有回填
    button('取消')?.click();
    await nextTick();
    expect(select).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain('AssetCategory');

    openButton.click();
    await nextTick();
    button('保存')?.click();
    await nextTick();
    expect(select).toHaveBeenCalledExactlyOnceWith('category-1');
    expect(container.textContent).not.toContain('AssetCategory');
  });
});

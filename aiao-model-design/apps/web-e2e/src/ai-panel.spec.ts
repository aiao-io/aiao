import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * AI 对话面板（MODEL-US-105）。
 *
 * 跑在 `build-agent-fixture` 构建上：网关与会话传输换成了脚本化智能体（`src/e2e-fixture/`），
 * 按消息里的关键词回放预先写好的回复，工具产出照常写进本地 RxDB 的 AI 分支。
 */

/** 一轮回复（含多次工具调用）走完所需的等待上限 */
const TURN = { timeout: 20000 };

async function openPanel(page: Page): Promise<Locator> {
  await page.goto('/model-designer/canvas');
  await expect(page.getByRole('button', { name: '+ 实体' }).first()).toBeVisible();
  await page.getByTestId('toolbar-ai').click();
  const panel = page.getByTestId('ai-drawer');
  await expect(panel.getByRole('heading', { name: '新对话' })).toBeVisible();
  return panel;
}

/** 等这一轮结束：输入框右侧的停止按钮换回发送按钮 */
async function turnDone(panel: Locator): Promise<void> {
  await expect(panel.getByRole('button', { name: '发送' })).toBeVisible(TURN);
}

async function send(panel: Locator, text: string): Promise<void> {
  const input = panel.locator('textarea');
  await input.fill(text);
  await input.press('Enter');
}

/** 助手消息里各块的类型，按页面上的顺序 */
function blockKinds(message: Locator): Promise<string[]> {
  return message
    .locator('[data-block]')
    .evaluateAll(blocks => blocks.map(block => block.getAttribute('data-block') ?? ''));
}

test.describe('AI 对话面板', () => {
  // 脚本化智能体的片段间隔缩到五分之一，一轮几百毫秒走完
  test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('md-agent-fixture-speed', '0.2')));

  test('打开就是可输入的新对话，发送后按发生顺序显示回复与操作，修改进入审阅', async ({ page }) => {
    const panel = await openPanel(page);
    const input = panel.locator('textarea');
    await expect(input).toBeFocused();
    await expect(panel.getByRole('button', { name: '新对话' })).toBeVisible();

    await panel.getByRole('button', { name: '设计一个博客系统：文章、评论和标签' }).click();
    await expect(input).toHaveValue('设计一个博客系统：文章、评论和标签');
    await input.press('Enter');

    const reply = panel.locator('[data-role="assistant"]').last();
    await expect(reply.getByText('博客模型建好了')).toBeVisible(TURN);
    await expect(input).toBeFocused();
    await expect(panel.getByRole('heading', { name: '设计一个博客系统：文章、评论和标签' })).toBeVisible();
    expect(await blockKinds(reply)).toEqual(['text', 'tools', 'text']);
    await expect(reply.getByRole('button', { name: /已完成 5 项操作 · 1 项未通过校验/ })).toBeVisible();
    await expect(reply.locator('li', { hasText: 'Post' }).first()).toBeVisible();
    await expect(reply.getByRole('button', { name: '复制' })).toBeVisible();

    await reply.getByRole('button', { name: /已完成 5 项操作/ }).click();
    await expect(reply.locator('[data-state="failed"]')).toContainText('字段 Post.title 已存在');

    await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeVisible();
    const review = panel.getByRole('region', { name: 'AI 修改待合并' });
    await expect(review).toContainText('画布上是 AI 的修改，合并后写入模型');
    await expect(review.locator('[data-count="added"]')).toHaveText('+3');
    await review.getByRole('button', { name: '查看变更' }).click();
    await expect(review.locator('[data-entity="Post"]')).toContainText('新增');

    await expect(page.getByTestId('toolbar-ai').locator('[data-ai-pending]')).toBeVisible();
    await panel.getByRole('button', { name: '关闭 AI 面板' }).click();
    await expect(panel).toBeHidden();
    await page.keyboard.press('ControlOrMeta+j');
    await expect(panel).toBeVisible();
    await expect(input).toBeFocused();
    await expect(reply.getByText('博客模型建好了')).toBeVisible();
  });

  test('提问待回答时直接输入回答，卡片标出答案，续轮内容排在卡片之后', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '设计订单');
    await expect(panel.getByRole('group', { name: '订单与商品怎么关联？' })).toBeVisible(TURN);
    const input = panel.locator('textarea');
    await expect(input).toHaveAttribute('placeholder', '输入你的回答…');
    await turnDone(panel);

    await send(panel, '经明细，明细上还要记录折扣');

    const reply = panel.locator('[data-role="assistant"]').last();
    await expect(reply.getByText('明细随订单删除')).toBeVisible(TURN);
    const card = reply.getByRole('group', { name: '订单与商品怎么关联？' });
    await expect(card).toContainText('已回答');
    await expect(card).toContainText('经明细，明细上还要记录折扣');
    await expect(card.getByRole('button')).toHaveCount(0);
    expect(await blockKinds(reply)).toEqual(['text', 'question', 'text', 'tools', 'text']);
    await expect(panel.locator('[data-role="user"]')).toHaveCount(1);
  });

  test('一轮失败时显示原因，AI 分支存在时也能重试', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '设计一个博客');
    await expect(panel.getByText('博客模型建好了')).toBeVisible(TURN);
    await turnDone(panel);

    await send(panel, '这次会失败');
    const alert = panel.getByRole('alert');
    await expect(alert).toContainText('这一轮没有完成：模型服务超时，请重试', TURN);
    await expect(panel.getByRole('region', { name: 'AI 修改待合并' })).toBeVisible();

    await alert.getByRole('button', { name: '重试' }).click();
    await expect(alert).toBeHidden();
    await expect(panel.getByText('当前模型有 3 个实体')).toBeVisible(TURN);
  });

  test('丢弃先确认，合并后提示结果', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '设计一个博客');
    const review = panel.getByRole('region', { name: 'AI 修改待合并' });
    await expect(review.getByRole('button', { name: '合并' })).toBeEnabled(TURN);

    await review.getByRole('button', { name: '丢弃' }).click();
    const dialog = page.getByRole('dialog', { name: '丢弃 AI 的修改' });
    await expect(dialog).toContainText('模型会回到 AI 修改之前的样子');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(review).toBeVisible();

    await review.getByRole('button', { name: '合并' }).click();
    await expect(panel.getByRole('status').filter({ hasText: '已把 3 项修改合并进模型' })).toBeVisible();
    await expect(review).toBeHidden();
    await expect(page.getByTestId('toolbar-ai').locator('[data-ai-pending]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Post', exact: true })).toBeVisible();
  });

  test('新对话不建空记录；对话记录可切换，删除先确认', async ({ page }) => {
    const panel = await openPanel(page);
    await send(panel, '解释一下当前模型');
    await expect(panel.getByText('当前模型还是空的')).toBeVisible(TURN);

    await panel.getByRole('button', { name: '新对话' }).click();
    await expect(panel.getByRole('heading', { name: '新对话' })).toBeVisible();
    const recent = panel.getByRole('region', { name: '最近对话' });
    await expect(recent.locator('[data-recent-session]')).toHaveCount(1);
    await recent.getByRole('button', { name: /解释一下当前模型/ }).click();
    await expect(panel.getByText('当前模型还是空的')).toBeVisible();

    await panel.getByRole('button', { name: '对话记录' }).click();
    await expect(panel.locator('[data-session]')).toHaveCount(1);
    const remove = panel.getByRole('button', { name: '删除对话 解释一下当前模型' });
    const dialog = page.getByRole('dialog', { name: '删除对话' });
    await remove.click();
    await expect(dialog).toContainText('确定删除「解释一下当前模型」吗？');
    await dialog.getByRole('button', { name: '取消' }).click();
    await expect(panel.locator('[data-session]')).toHaveCount(1);

    await remove.click();
    await dialog.getByRole('button', { name: '删除对话' }).click();
    await expect(panel.getByText('还没有对话')).toBeVisible();
  });

  test('未登录时说明原因并给出登录入口，输入框禁用', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('md-agent-fixture', 'signed-out'));
    const panel = await openPanel(page);
    await expect(panel.getByRole('heading', { name: '登录后使用 AI 建模' })).toBeVisible();
    await expect(panel.getByRole('link', { name: '登录' })).toHaveAttribute('href', '/login.html');
    await expect(panel.locator('textarea')).toBeDisabled();
  });
});

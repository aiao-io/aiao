<script setup lang="ts">
import { Dialog, DialogContent } from '@ui-sdk/vue/dialog';
import { useAdminShell, useAdminStore, useAdminText } from '../context.js';
import LockForm from './lock-form.vue';

/**
 * 锁屏：ui-sdk 模态对话框遮住界面（页面其余部分惰化、焦点陷在对话框里），不可关闭：Esc 与点击背景都无效，只有解锁才收起；
 * 未设置密码时先要求设置，忘记密码可重置（数据不受影响）。未锁定时不渲染内容。
 */
const shell = useAdminShell();
const t = useAdminText();
const locked = useAdminStore(shell.lock.locked);
</script>

<template>
  <Dialog
    :open="locked"
    :dismissible="false"
  >
    <DialogContent
      class="admin-lock"
      :aria-label="t('lock.title')"
      data-testid="admin-lock"
    >
      <LockForm />
    </DialogContent>
  </Dialog>
</template>

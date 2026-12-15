<script setup lang="ts">
import { EyeIcon, EyeOffIcon } from '@lucide/vue';
import { Button } from '@ui-sdk/vue/button';
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from '@ui-sdk/vue/password-input';
import { ref } from 'vue';
import { useAdminShell, useAdminText } from '../context.js';
import LockClock from './lock-clock.vue';

/**
 * 锁屏表单：未设置密码时先要求设置，已设置则校验；忘记密码二次确认后清除密码并解锁（数据不受影响）。
 * 只在锁定期间挂载，所以每次锁定都是干净的输入状态；对话框打开时焦点落到密码框。密码框是 ui-sdk 的密码输入，带显示 / 隐藏按钮。
 */
const shell = useAdminShell();
const t = useAdminText();
const password = ref('');
const error = ref<'wrong' | 'unavailable' | null>(null);
const confirmingReset = ref(false);

const onValue = (value: string): void => {
  password.value = value;
  error.value = null;
};

const submit = async (): Promise<void> => {
  try {
    if (shell.lock.hasPassword()) {
      if (!(await shell.lock.unlockWith(password.value))) error.value = 'wrong';
    } else if (password.value !== '') {
      await shell.lock.setPassword(password.value);
    }
  } catch {
    error.value = 'unavailable';
  }
};
</script>

<template>
  <form
    class="admin-lock-card"
    @submit.prevent="submit"
  >
    <LockClock />
    <p class="text-sm opacity-70">
      {{ shell.lock.hasPassword() ? t('lock.enterPassword') : t('lock.setPassword') }}
    </p>
    <PasswordInput
      class="admin-lock-password"
      :auto-complete="shell.lock.hasPassword() ? 'current-password' : 'new-password'"
      :value="password"
      @value-change="onValue"
    >
      <PasswordInputControl
        class="input w-full"
        :placeholder="t('lock.placeholder')"
        :aria-label="t('lock.placeholder')"
        data-testid="admin-lock-input"
      />
      <PasswordInputToggle
        class="btn btn-ghost btn-xs btn-square"
        :aria-label="t('lock.show')"
      >
        <template #render="{ props, state }">
          <button v-bind="props">
            <EyeOffIcon
              v-if="state.visible"
              :size="14"
              aria-hidden="true"
            />
            <EyeIcon
              v-else
              :size="14"
              aria-hidden="true"
            />
          </button>
        </template>
      </PasswordInputToggle>
    </PasswordInput>
    <p
      v-if="error"
      role="alert"
      class="text-error text-sm"
      data-testid="admin-lock-error"
    >
      {{ error === 'wrong' ? t('lock.wrong') : t('lock.unavailable') }}
    </p>
    <Button
      type="submit"
      class="btn btn-primary w-full"
      data-testid="admin-lock-submit"
    >
      {{ shell.lock.hasPassword() ? t('lock.unlock') : t('lock.set') }}
    </Button>
    <template v-if="shell.lock.hasPassword()">
      <div
        v-if="confirmingReset"
        class="flex flex-col gap-2"
      >
        <p class="text-xs opacity-70">{{ t('lock.forgotConfirm') }}</p>
        <Button
          type="button"
          class="btn btn-error btn-sm"
          data-testid="admin-lock-reset-apply"
          @click="shell.lock.resetPassword()"
        >
          {{ t('lock.forgotApply') }}
        </Button>
      </div>
      <Button
        v-else
        type="button"
        class="btn btn-ghost btn-sm"
        data-testid="admin-lock-forgot"
        @click="confirmingReset = true"
      >
        {{ t('lock.forgot') }}
      </Button>
    </template>
  </form>
</template>

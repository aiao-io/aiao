<script lang="ts" setup>
import { AiaoRxBranch } from '@aiao/rx';
import { useWorktrees } from '@aiao/rx-plugin-working-tree-vue';
import { useFindAll, useAiaoRx } from '@aiao/rx-vue';
import { GitBranch, Plus } from '@lucide/vue';
import { computed, nextTick, ref } from 'vue';
import { currentBranchOf } from '../../pages/working-tree/utils/worktrees';
import { formatErrorMessage, useToast } from '../composables/useToast';

const toast = useToast();
const rx = useAiaoRx();
/** 挂着哪一套表决定当前分支（US-314 C2.1） */
const { mounted } = useWorktrees();
const switching = ref(false);
const branchName = ref('');
const showPopover = ref(false);
const popoverInput = ref<HTMLInputElement | null>(null);

const branches = useFindAll(AiaoRxBranch, { where: { combinator: 'and', rules: [] } });
/** 当前分支：本实例挂着那套表持有的那一条（挂在可写检出位上时它的 `activated` 是假） */
const activeBranch = computed(() => currentBranchOf(branches.value ?? [], mounted.value));

const togglePopover = () => {
  showPopover.value = !showPopover.value;
  if (showPopover.value) {
    nextTick(() => popoverInput.value?.focus());
  }
};

const closePopover = () => {
  showPopover.value = false;
};

const createBranch = async (name: string) => {
  if (!name.trim()) return;
  try {
    await rx.versionManager.createBranch(name.trim());
    branchName.value = '';
    closePopover();
  } catch (error) {
    toast.error(formatErrorMessage('创建分支失败', error));
  }
};

const switchBranch = async (event: Event) => {
  const branch = (event.target as HTMLSelectElement).value;
  switching.value = true;
  try {
    await rx.versionManager.switchBranch(branch);
  } catch (error) {
    toast.error(formatErrorMessage('切换分支失败', error));
  } finally {
    switching.value = false;
  }
};
</script>

<template>
  <div class="relative flex items-center gap-1.5 p-1">
    <div class="join">
      <div>
        <span class="btn btn-xs join-item flex items-center px-2 text-xs">
          <GitBranch :size="16" />
        </span>
      </div>
      <!-- 受控于真实当前分支：浏览器在 change 时先改了选中项，切换被拒或分支数据未回传时
           组件重渲染（switching 复位）会按 activeBranch 写回（Vue 对 value 每次重渲染都强制比对 DOM） -->
      <select
        class="select select-xs join-item"
        :disabled="switching"
        :value="activeBranch"
        @change="switchBranch"
        aria-label="当前分支"
        data-testid="app-branch-select"
      >
        <option
          v-for="branch in branches.value ?? []"
          :key="branch.id"
          :value="branch.id"
        >
          {{ branch.id }}
        </option>
      </select>
    </div>

    <span
      class="loading loading-spinner loading-xs pointer-events-none absolute right-6"
      v-if="switching"
    />

    <!-- 创建分支按钮 -->
    <button
      class="btn btn-xs btn-ghost btn-circle"
      :disabled="switching"
      @click="togglePopover"
      title="创建分支"
    >
      <Plus :size="16" />
    </button>

    <!-- Popover 弹出框 -->
    <div
      class="bg-base-100 border-base-300 absolute bottom-full left-0 z-50 mb-2 rounded-lg border p-3 shadow-xl"
      v-if="showPopover"
    >
      <div class="flex flex-col gap-2">
        <div class="text-xs font-medium">创建新分支</div>
        <input
          class="input input-sm input-bordered w-48"
          v-model="branchName"
          @keydown.enter="createBranch(branchName)"
          @keydown.escape="closePopover"
          placeholder="输入分支名称"
          ref="popoverInput"
          type="text"
        />
        <div class="flex justify-end gap-2">
          <button
            class="btn btn-ghost btn-sm"
            @click="closePopover"
          >
            取消
          </button>
          <button
            class="btn btn-primary btn-sm"
            :disabled="!branchName.trim()"
            @click="createBranch(branchName)"
          >
            创建
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

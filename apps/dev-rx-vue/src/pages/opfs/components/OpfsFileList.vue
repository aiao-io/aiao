<script lang="ts" setup>
import { formatFileSize, formatFileDate } from '@modules/demo-i18n/files';
/**
 * OPFS 文件列表组件
 */
import { Download, Eye, Pen, Trash2 } from '@lucide/vue';
import { useI18n } from '@aiao/rx-i18n-vue';
import { ref } from 'vue';
import { canPreviewFile, getFileIcon, getFileIconColor, type OPFSFileEntry } from '../utils/opfs-utils';

defineProps<{
  entries: OPFSFileEntry[];
  currentPath: string;
  selectedPaths: Set<string>;
}>();

const emit = defineEmits<{
  navigate: [entry: OPFSFileEntry];
  download: [entry: OPFSFileEntry];
  delete: [entry: OPFSFileEntry];
  preview: [entry: OPFSFileEntry];
  rename: [entry: OPFSFileEntry];
  contextMenu: [payload: { event: MouseEvent; entry: OPFSFileEntry }];
  entryClick: [payload: { entry: OPFSFileEntry; event: MouseEvent }];
}>();

const clickTimeout = ref<number | null>(null);
const { locale, t } = useI18n();

function handleEntryClick(entry: OPFSFileEntry, event: MouseEvent) {
  if (clickTimeout.value) clearTimeout(clickTimeout.value);
  clickTimeout.value = window.setTimeout(() => {
    emit('entryClick', { entry, event });
    clickTimeout.value = null;
  }, 250);
}

function handleDoubleClick(entry: OPFSFileEntry) {
  if (clickTimeout.value) {
    clearTimeout(clickTimeout.value);
    clickTimeout.value = null;
  }
  if (entry.kind === 'directory') emit('navigate', entry);
  else emit('preview', entry);
}

function handleContextMenu(event: MouseEvent, entry: OPFSFileEntry) {
  event.preventDefault();
  emit('contextMenu', { event, entry });
}
</script>

<template>
  <table class="table-zebra table select-none">
    <thead>
      <tr>
        <th>{{ t('file.name') }}</th>
        <th class="w-32">{{ t('file.size') }}</th>
        <th class="hidden w-40 md:table-cell">{{ t('file.modified') }}</th>
        <th class="w-24">{{ t('file.actions') }}</th>
      </tr>
    </thead>
    <tbody>
      <tr
        class="cursor-pointer"
        v-for="entry in entries"
        :class="selectedPaths.has(entry.path) ? 'bg-primary/10' : 'hover:bg-base-200'"
        :data-entry-path="entry.path"
        :key="entry.path"
        @click="handleEntryClick(entry, $event)"
        @contextmenu="handleContextMenu($event, entry)"
        @dblclick="handleDoubleClick(entry)"
      >
        <td class="font-medium">
          <button
            class="flex items-center gap-1.5 hover:underline"
            v-if="entry.kind === 'directory'"
            @click.stop="emit('navigate', entry)"
          >
            <component
              :class="getFileIconColor(entry)"
              :is="getFileIcon(entry)"
              :size="16"
            />
            {{ entry.name }}
          </button>
          <div
            class="flex items-center gap-1.5"
            v-else
          >
            <component
              :class="getFileIconColor(entry)"
              :is="getFileIcon(entry)"
              :size="16"
            />
            <span>{{ entry.name }}</span>
          </div>
        </td>
        <td class="text-base-content/60 text-sm">
          {{ entry.kind === 'file' ? formatFileSize(entry.size || 0, locale) : '-' }}
        </td>
        <td class="text-base-content/60 hidden text-sm md:table-cell">
          {{ formatFileDate(entry.lastModified, locale) }}
        </td>
        <td>
          <div class="flex items-center gap-1">
            <button
              class="btn btn-ghost btn-xs"
              v-if="entry.kind === 'file' && canPreviewFile(entry)"
              @click.stop="emit('preview', entry)"
              :title="t('file.preview')"
            >
              <Eye :size="14" />
            </button>
            <button
              class="btn btn-ghost btn-xs"
              v-if="entry.kind === 'file'"
              @click.stop="emit('download', entry)"
              :title="t('file.download')"
            >
              <Download :size="14" />
            </button>
            <button
              class="btn btn-ghost btn-xs"
              data-testid="opfs-rename-btn"
              @click.stop="emit('rename', entry)"
              :title="t('file.rename')"
            >
              <Pen :size="14" />
            </button>
            <button
              class="btn btn-ghost btn-xs text-error"
              @click.stop="emit('delete', entry)"
              :title="t('file.delete')"
            >
              <Trash2 :size="14" />
            </button>
          </div>
        </td>
      </tr>
    </tbody>
  </table>
</template>

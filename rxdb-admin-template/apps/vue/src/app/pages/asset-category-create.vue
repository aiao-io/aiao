<script setup lang="ts">
import { getEntityMetadata } from '@aiao/rxdb';
import { useI18n } from '@aiao/rxdb-i18n-vue';
import { buildFormFields } from '@aiao/rxdb-model';
import { EntityCreateDialog } from '@aiao/rxdb-model-vue';
import { Plus } from '@lucide/vue';
import { ref } from 'vue';
import { AssetCategory } from '../entities/asset-entities';

const { select } = defineProps<{ select: (id: string) => void }>();
const { t } = useI18n();
const open = ref(false);
const metadata = getEntityMetadata(AssetCategory);
const data = { metadata, formFields: buildFormFields(metadata, 'create'), formData: {} };
</script>

<template>
  <button
    class="btn btn-outline btn-square shrink-0"
    :aria-label="t('asset.category.create')"
    :title="t('asset.category.create')"
    type="button"
    @click="open = true"
  >
    <Plus
      aria-hidden="true"
      :size="16"
    />
  </button>
  <EntityCreateDialog
    v-if="open"
    :data="data"
    @closed="open = false"
    @form-created="select"
  />
</template>

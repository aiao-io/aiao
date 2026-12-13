<script setup lang="ts">
import type { EntityFormData, RelationFieldActionContext } from '@aiao/rxdb-model';
import DialogPortal from '../entity-dialog/DialogPortal.vue';
import EntityDetail from './EntityDetail.vue';
import type { EntityDetailDialogData } from './entity-detail-types';

const { data } = defineProps<{ data: Omit<EntityDetailDialogData, 'formMode'> }>();
const emit = defineEmits<{
  closed: [result?: unknown];
  dirtyChange: [dirty: boolean];
  formCreated: [id: string];
  formSubmitted: [data: EntityFormData];
}>();
defineSlots<{
  relationFieldAction?(context: RelationFieldActionContext): unknown;
}>();
</script>

<template>
  <DialogPortal
    max-height="calc(100dvh - 1rem)"
    min-width="min(400px, calc(100vw - 1rem))"
    panel-class="entity-detail-dialog"
    width="min(720px, calc(100vw - 1rem))"
    @closed="emit('closed', $event)"
  >
    <EntityDetail
      v-bind="data"
      form-mode="create"
      @dirty-change="emit('dirtyChange', $event)"
      @form-created="emit('formCreated', $event)"
      @form-submitted="emit('formSubmitted', $event)"
    >
      <template
        v-if="$slots.relationFieldAction"
        #relationFieldAction="context"
      >
        <slot
          name="relationFieldAction"
          v-bind="context"
        />
      </template>
    </EntityDetail>
  </DialogPortal>
</template>

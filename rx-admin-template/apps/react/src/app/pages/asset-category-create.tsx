import { getEntityMetadata } from '@aiao/rx';
import { useI18n } from '@aiao/rx-i18n-react';
import { buildFormFields } from '@aiao/rx-model';
import { EntityCreateDialog } from '@aiao/rx-model-react';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { AssetCategory } from '../entities/asset-entities';

const metadata = getEntityMetadata(AssetCategory);
const formFields = buildFormFields(metadata, 'create');

export function AssetCategoryCreate({ select }: { select: (id: string) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const label = t('asset.category.create');

  return (
    <>
      <button
        aria-label={label}
        className='btn btn-outline btn-square shrink-0'
        onClick={() => setOpen(true)}
        title={label}
        type='button'
      >
        <Plus aria-hidden='true' size={16} />
      </button>
      {open && (
        <EntityCreateDialog
          metadata={metadata}
          formFields={formFields}
          onClose={() => setOpen(false)}
          onFormCreated={select}
        />
      )}
    </>
  );
}

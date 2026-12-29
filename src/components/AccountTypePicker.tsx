'use client';

import Select from '@/components/Select';
import { isSearchType, SEARCH_TYPE_LABEL, SEARCH_TYPES, searchTypeBadgeFile, type SearchType } from '@/lib/searchTypes';
import { wikiImageUrl } from '@/lib/assetUrls';

/** Narrow a player search to one account type (lib/searchTypes). */
export default function AccountTypePicker({ value, onChange, className }: { value: SearchType | null; onChange: (t: SearchType | null) => void; className?: string }) {
  return (
    <Select
      value={value ?? ''}
      onChange={(v) => onChange(isSearchType(v) ? v : null)}
      ariaLabel="Account type"
      className={className}
      options={[
        { value: '', label: 'Any account type' },
        ...SEARCH_TYPES.map((t) => {
          const file = searchTypeBadgeFile(t);
          return { value: t, label: SEARCH_TYPE_LABEL[t], icon: file ? wikiImageUrl(file) : undefined };
        }),
      ]}
    />
  );
}

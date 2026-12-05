import { useId } from 'react';
import { Input } from './ui';

/** Free text (a friend's name works too), with Alecha, Lalli and Both offered as quick picks. */
export function SuggestedByInput({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint?: string }) {
  const list = useId();
  return (
    <>
      <Input label="Suggested by" hint={hint} value={value} onChange={(e) => onChange(e.target.value)} maxLength={200} list={list} />
      <datalist id={list}>
        <option value="Alecha" />
        <option value="Lalli" />
        <option value="Both" />
      </datalist>
    </>
  );
}

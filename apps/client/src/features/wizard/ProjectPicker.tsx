import { useState } from 'react';
import type { ProjectSummary } from '@cadlete/shared';
import { projectSchema } from '@cadlete/shared/schemas';
import { Button, Input, Select } from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';
import { ApiError } from '../../lib/api';

/**
 * Which project a request is filed under. Sits at the top of the quote flow
 * so it can be set or changed at any step, and a new project can be made
 * without leaving the page.
 */
export default function ProjectPicker({
  projects,
  value,
  onChange,
  onCreate,
}: {
  projects: ProjectSummary[];
  value: string | null;
  onChange: (id: string | null) => void;
  onCreate: (name: string) => Promise<void>;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    const parsed = projectSchema.safeParse({ name });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Give the project a name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreate(parsed.data.name);
      setAdding(false);
      setName('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not create the project.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-brand-border bg-brand-surface/60 px-4 py-3 md:px-6">
      <span className="flex items-center gap-2 font-inter text-[13px] font-semibold text-brand-black">
        <Icon name="folder" className="h-4 w-4 text-brand-muted" />
        <label htmlFor="quote-project">Project</label>
      </span>
      {adding ? (
        <form
          className="flex flex-1 flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Input
            id="quote-project"
            autoFocus
            className="!w-auto min-w-[220px] flex-1 !py-2 sm:max-w-[320px]"
            placeholder="For example: Smart feeder enclosure"
            maxLength={120}
            value={name}
            aria-invalid={!!error}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" variant="dark" busy={busy} className="!px-4 !py-2 text-[13px]">
            Create
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="!px-2 !py-2 text-[13px]"
            onClick={() => {
              setAdding(false);
              setError(null);
            }}
          >
            Cancel
          </Button>
          {error && <span className="w-full font-inter text-xs text-brand-red">{error}</span>}
        </form>
      ) : (
        <>
          <Select
            id="quote-project"
            className="!w-auto min-w-[200px] max-w-full !py-2 text-[13px]"
            value={value ?? ''}
            onChange={(e) => onChange(e.target.value || null)}
          >
            <option value="">No project</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex items-center gap-1.5 font-inter text-[13px] font-semibold text-brand-red hover:underline"
          >
            <Icon name="plus" className="h-3.5 w-3.5" />
            New project
          </button>
          <span className="hidden font-inter text-xs text-brand-hint lg:inline">
            Projects keep the quotes and orders for one product together.
          </span>
        </>
      )}
    </div>
  );
}

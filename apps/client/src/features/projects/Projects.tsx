import { useCallback, useEffect, useState, type SubmitEvent } from 'react';
import type { JobRow, ProjectSummary } from '@cadlete/shared';
import { date } from '@cadlete/shared';
import { fieldErrors, projectSchema } from '@cadlete/shared/schemas';
import {
  Button,
  Card,
  EmptyState,
  FieldError,
  Input,
  Label,
  LinkButton,
  Loading,
  Notice,
  PageHeader,
  Pill,
  Textarea,
  cx,
} from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';
import { api, ApiError } from '../../lib/api';
import ClientFrame from '../frame';
import { JobLines } from '../track';

type ProjectForm = { name: string; description: string; customerReference: string };
const blank: ProjectForm = { name: '', description: '', customerReference: '' };

function ProjectFields({
  value,
  set,
  errors,
}: {
  value: ProjectForm;
  set: (patch: Partial<ProjectForm>) => void;
  errors: Record<string, string>;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <Label htmlFor="p-name" required>
          Project name
        </Label>
        <Input
          id="p-name"
          autoFocus
          maxLength={120}
          placeholder="For example: Smart feeder enclosure"
          value={value.name}
          aria-invalid={!!errors.name}
          onChange={(e) => set({ name: e.target.value })}
        />
        <FieldError>{errors.name}</FieldError>
      </div>
      <div>
        <Label htmlFor="p-ref" hint="Optional. Shown next to the project so your team can match it to your own records.">
          Your PO or reference
        </Label>
        <Input id="p-ref" maxLength={80} value={value.customerReference} onChange={(e) => set({ customerReference: e.target.value })} />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="p-desc">Notes</Label>
        <Textarea
          id="p-desc"
          className="!min-h-[80px]"
          maxLength={1000}
          placeholder="What the product is, and anything your colleagues should know."
          value={value.description}
          onChange={(e) => set({ description: e.target.value })}
        />
      </div>
    </div>
  );
}

function useProjectForm(initial: ProjectForm) {
  const [value, setValue] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (send: (body: object) => Promise<void>) => {
    const parsed = projectSchema.safeParse(value);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      // Empty optional fields are sent as empty strings so the server clears them.
      await send({ name: parsed.data.name, description: value.description.trim(), customerReference: value.customerReference.trim() });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the project.');
    } finally {
      setBusy(false);
    }
  };
  return { value, set: (patch: Partial<ProjectForm>) => setValue((v) => ({ ...v, ...patch })), setValue, errors, error, busy, submit };
}

// ---------------------------------------------------------------- list

function ListBody() {
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [archived, setArchived] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(new URLSearchParams(window.location.search).has('new'));
  const form = useProjectForm(blank);

  const load = useCallback(() => {
    setProjects(null);
    api<{ projects: ProjectSummary[] }>(`/projects?status=${archived ? 'archived' : 'active'}`)
      .then((r) => setProjects(r.projects))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'Could not load your projects.'));
  }, [archived]);
  useEffect(load, [load]);

  const create = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void form.submit(async (body) => {
      const { project } = await api<{ project: { id: string } }>('/projects', { method: 'POST', body });
      window.location.href = `/project/?id=${project.id}`;
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        label="Projects"
        title="Projects"
        sub="One project per product or job. Its quotes, parts and orders stay together, so nothing gets lost between prototype and production."
        actions={
          !adding && (
            <Button onClick={() => setAdding(true)}>
              <Icon name="plus" className="h-4 w-4" />
              New project
            </Button>
          )
        }
      />

      {adding && (
        <Card className="p-5 md:p-6">
          <h2 className="mb-4 font-poppins text-lg font-bold text-brand-black">New project</h2>
          <form onSubmit={create} noValidate className="space-y-5">
            {form.error && <Notice kind="error">{form.error}</Notice>}
            <ProjectFields value={form.value} set={form.set} errors={form.errors} />
            <div className="flex gap-3">
              <Button type="submit" busy={form.busy}>
                Create project
              </Button>
              <Button type="button" variant="ghost" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="flex gap-2" role="tablist" aria-label="Project status">
        {[
          [false, 'Active'],
          [true, 'Archived'],
        ].map(([v, label]) => (
          <button
            key={String(label)}
            role="tab"
            type="button"
            aria-selected={archived === v}
            onClick={() => setArchived(v as boolean)}
            className={cx(
              'rounded-full px-4 py-1.5 font-inter text-[13px] font-semibold',
              archived === v ? 'bg-brand-black text-white' : 'bg-brand-white text-brand-muted hover:text-brand-black',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <Notice kind="error">{error}</Notice>}
      {!projects && !error && <Loading />}
      {projects && projects.length === 0 && (
        <EmptyState
          title={archived ? 'No archived projects' : 'No projects yet'}
          action={!archived && !adding ? <Button onClick={() => setAdding(true)}>Create your first project</Button> : undefined}
        >
          {archived
            ? 'Projects you archive are kept here with their quotes and orders.'
            : 'Create a project, then start a quote inside it.'}
        </EmptyState>
      )}
      {projects && projects.length > 0 && (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {projects.map((p) => (
            <li key={p.id}>
              <a
                href={`/project/?id=${p.id}`}
                className="flex h-full flex-col rounded-2xl border border-brand-border bg-brand-white p-5 transition-colors hover:border-brand-black focus-visible:outline-2 focus-visible:outline-brand-black"
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="font-poppins text-[16px] font-bold leading-snug text-brand-black">{p.name}</span>
                  {p.quotesReady > 0 && <Pill kind="good">{p.quotesReady === 1 ? 'Quote ready' : `${p.quotesReady} quotes ready`}</Pill>}
                </span>
                {p.customerReference && <span className="mt-1 font-inter text-xs text-brand-hint">Ref {p.customerReference}</span>}
                {p.description && (
                  <span className="mt-2 line-clamp-2 font-inter text-[13px] leading-relaxed text-brand-muted">{p.description}</span>
                )}
                <span className="mt-auto flex items-center gap-4 pt-4 font-inter text-[13px] text-brand-body">
                  <span>
                    <strong className="font-semibold text-brand-black">{p.requestCount}</strong> {p.requestCount === 1 ? 'job' : 'jobs'}
                  </span>
                  <span>
                    <strong className="font-semibold text-brand-black">{p.orderCount}</strong> {p.orderCount === 1 ? 'order' : 'orders'}
                  </span>
                  <span className="ml-auto text-xs text-brand-hint">Active {date(p.lastActivityAt)}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Projects() {
  return <ClientFrame active="Projects">{() => <ListBody />}</ClientFrame>;
}

// ---------------------------------------------------------------- one project

type Detail = {
  project: {
    id: string;
    name: string;
    description: string | null;
    customerReference: string | null;
    status: 'ACTIVE' | 'ARCHIVED';
    createdAt: string;
  };
  jobs: JobRow[];
};

function DetailBody() {
  const id = new URLSearchParams(window.location.search).get('id') ?? '';
  const [data, setData] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useProjectForm(blank);

  const load = useCallback(() => {
    api<Detail>(`/projects/${id}`)
      .then(setData)
      .catch((e) =>
        setError(
          e instanceof ApiError && e.status === 404 ? 'We could not find this project in your account.' : 'Could not load this project.',
        ),
      );
  }, [id]);
  useEffect(load, [load]);

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <Loading />;
  const p = data.project;
  const archived = p.status === 'ARCHIVED';

  const startEdit = () => {
    form.setValue({ name: p.name, description: p.description ?? '', customerReference: p.customerReference ?? '' });
    setEditing(true);
  };
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    void form.submit(async (body) => {
      await api(`/projects/${p.id}`, { method: 'PATCH', body });
      setEditing(false);
      load();
    });
  };
  const setStatus = async (status: 'ACTIVE' | 'ARCHIVED') => {
    setBusy(true);
    try {
      await api(`/projects/${p.id}`, { method: 'PATCH', body: { status } });
      load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <a href="/projects/" className="block w-fit font-inter text-[13px] font-semibold text-brand-muted hover:text-brand-black">
        ← All projects
      </a>
      <PageHeader
        label="Project"
        title={p.name}
        sub={
          <>
            {p.customerReference ? `Ref ${p.customerReference} · ` : ''}Created {date(p.createdAt)}
            {archived && (
              <>
                {' · '}
                <Pill kind="neutral">Archived</Pill>
              </>
            )}
          </>
        }
        actions={
          <>
            {!archived && <LinkButton href={`/quotes/new/?project=${p.id}`}>Get a quote in this project</LinkButton>}
            {!editing && (
              <Button variant="secondary" onClick={startEdit}>
                <Icon name="pencil" className="h-4 w-4" />
                Edit
              </Button>
            )}
          </>
        }
      />

      {p.description && !editing && (
        <p className="max-w-3xl whitespace-pre-wrap font-inter text-[14px] leading-relaxed text-brand-body">{p.description}</p>
      )}

      {editing && (
        <Card className="p-5 md:p-6">
          <form onSubmit={save} noValidate className="space-y-5">
            {form.error && <Notice kind="error">{form.error}</Notice>}
            <ProjectFields value={form.value} set={form.set} errors={form.errors} />
            <div className="flex flex-wrap gap-3">
              <Button type="submit" busy={form.busy}>
                Save
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="ml-auto"
                busy={busy}
                onClick={() => setStatus(archived ? 'ACTIVE' : 'ARCHIVED')}
              >
                {archived ? 'Restore project' : 'Archive project'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <section aria-labelledby="p-jobs">
        <h2 id="p-jobs" className="mb-3 font-poppins text-lg font-bold text-brand-black">
          Jobs in this project
        </h2>
        {data.jobs.length === 0 ? (
          <EmptyState
            title="No jobs in this project yet"
            action={!archived ? <LinkButton href={`/quotes/new/?project=${p.id}`}>Get a quote</LinkButton> : undefined}
          >
            Upload a part or describe the work. The quotation and the order stay together here.
          </EmptyState>
        ) : (
          <JobLines jobs={data.jobs} showProject={false} />
        )}
      </section>
    </div>
  );
}

export function ProjectDetail() {
  return <ClientFrame active="Projects">{() => <DetailBody />}</ClientFrame>;
}

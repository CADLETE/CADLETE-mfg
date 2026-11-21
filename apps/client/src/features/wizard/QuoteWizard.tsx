import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, uploadFile } from '../../lib/api';
import type { FileDto, PriceResult, ProjectSummary, RequestDto, ServiceDetail, ServiceSummary } from '@cadlete/shared';
import { Button, Notice, cx } from '@cadlete/ui';
import { money } from '@cadlete/shared';
import Summary from './Summary';
import {
  ConfigureStep,
  DoneView,
  FilesStep,
  ReviewStep,
  ServiceStep,
  type Attachment,
  type Family,
  type LocalItem,
  type Stage,
  type Upload,
} from './steps';
import { visibleFields } from './ConfigForms';
import ProjectPicker from './ProjectPicker';
import { baseName, draftStore as store, isPart, processing, roleFor } from './parts';
import { accountLinks, useQuoteViewer } from './viewer';

let localKey = 0;
const nextKey = () => `k${Date.now().toString(36)}${(localKey++).toString(36)}`;

const STEPS = ['Service', 'Files', 'Details', 'Send'];

type CheckRow = { label: string; done: boolean; href?: string };

/** What is still missing before the brief can go, so a greyed-out button is never a puzzle. */
function Checklist({ rows }: { rows: CheckRow[] }) {
  if (!rows.length) return null;
  const left = rows.filter((r) => !r.done).length;
  return (
    <div className="border-t border-brand-border px-6 py-5">
      <h2 className="font-poppins text-sm font-bold text-brand-black">{left ? 'Before you continue' : 'Ready to continue'}</h2>
      <ul className="mt-3 space-y-2">
        {rows.map((r) => (
          <li key={r.label} className="flex items-start gap-2.5 font-inter text-[13px] leading-snug">
            <span
              className={cx(
                'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full',
                r.done ? 'bg-brand-ok text-white' : 'border border-brand-hint',
              )}
              aria-hidden="true"
            >
              {r.done && (
                <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3.5">
                  <path d="m5 12.5 4.500 4.500L19 7.500" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </span>
            {r.href && !r.done ? (
              <a href={r.href} className="font-semibold text-brand-black underline underline-offset-2">
                {r.label}
              </a>
            ) : (
              <span className={r.done ? 'text-brand-muted' : 'font-semibold text-brand-black'}>
                {r.label}
                <span className="sr-only">{r.done ? ' (done)' : ' (still needed)'}</span>
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function QuoteWizard({ initialService: initialProp }: { initialService?: string }) {
  const [step, setStep] = useState(0);
  const [maxStep, setMaxStep] = useState(0);
  const [services, setServices] = useState<ServiceSummary[]>([]);
  const [service, setService] = useState<ServiceDetail | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, FileDto>>({});
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [items, setItems] = useState<LocalItem[]>([]);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [options, setOptionsState] = useState<Record<string, any>>({});
  const [description, setDescriptionState] = useState('');
  const [price, setPrice] = useState<PriceResult | null>(null);
  const [pricing, setPricing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [busyService, setBusyService] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reject, setReject] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<RequestDto | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [family, setFamily] = useState<Family | null>(null);
  const me = useQuoteViewer();
  const guest = !me;
  // Taxes follow the company's billing country (unknown for a guest: shown untaxed).
  const country = me?.companies[0]?.country ?? null;
  const [syncTick, setSyncTick] = useState(0);
  // Files already measured when a draft is reopened (for example after the homepage quote bar)
  // still need their detected defaults; they are applied once the service is known.
  const [pendingDefaults, setPendingDefaults] = useState<string[]>([]);
  const seq = useRef(0);
  const top = useRef<HTMLDivElement>(null);

  const touch = useCallback(() => setSyncTick((t) => t + 1), []);
  const goto = (s: number) => {
    setStep(s);
    setMaxStep((m) => Math.max(m, s));
    top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // ---- hydrate: services, account, resumable draft --------------------------------
  const hydrate = useCallback(
    async (r: RequestDto) => {
      const svc = (await api<{ service: ServiceDetail }>(`/services/${r.service.slug}`)).service;
      const fmap: Record<string, FileDto> = {};
      for (const it of r.items) if (it.file) fmap[it.file.id] = it.file;
      for (const a of r.attachments) fmap[a.file.id] = a.file;
      const local = r.items.map((it) => ({
        key: it.id,
        fileId: it.file?.id ?? null,
        name: it.name,
        quantity: it.quantity,
        configuration: it.configuration ?? {},
        note: it.note ?? '',
      }));
      setService(svc);
      setRequestId(r.id);
      setFiles(fmap);
      setItems(local);
      setSelected(local[0]?.key ?? null);
      setAttachments(r.attachments.map((a) => ({ fileId: a.file.id, role: a.role })));
      setOptionsState(r.options ?? {});
      setDescriptionState(r.description ?? '');
      setProjectId(r.project?.id ?? null);
      setStep(local.length ? 2 : 1);
      setMaxStep(local.length ? 2 : 1);
      setPendingDefaults(local.map((i) => i.fileId).filter((id): id is string => !!id && !processing(fmap[id])));
      touch();
    },
    [touch],
  );

  useEffect(() => {
    let live = true;
    // Deep links: ?service=cnc-machining (from the website), ?project=<id> (from a project),
    // ?stage=production (from Home), ?copy=<part id>&service=<slug> (quote a library part again).
    const params = new URLSearchParams(window.location.search);
    const initialService = initialProp ?? params.get('service') ?? undefined;
    const copyItemId = params.get('copy');
    const wantedProject = params.get('project');
    const wantedStage = params.get('stage');
    if (wantedStage === 'prototype' || wantedStage === 'low' || wantedStage === 'production' || wantedStage === 'design')
      setStage(wantedStage);
    const wantedFamily = params.get('family');
    if (wantedFamily === 'make' || wantedFamily === 'electronics' || wantedFamily === 'design') setFamily(wantedFamily);
    (async () => {
      try {
        const [list, mine] = await Promise.all([
          api<{ services: ServiceSummary[] }>('/services'),
          me ? api<{ projects: ProjectSummary[] }>('/projects') : Promise.resolve({ projects: [] as ProjectSummary[] }),
        ]);
        if (!live) return;
        setServices(list.services);
        setProjects(mine.projects);
        const startProject = mine.projects.find((p) => p.id === wantedProject)?.id ?? null;
        if (startProject) setProjectId(startProject);
        if (copyItemId && initialService) {
          // Start from a part already in the library: same file, same options, new request.
          const r = (
            await api<{ request: RequestDto }>('/quote-requests', {
              method: 'POST',
              body: { serviceSlug: initialService, copyItemId, source: 'reorder', ...(startProject ? { projectId: startProject } : {}) },
            })
          ).request;
          store.set(r.id);
          window.history.replaceState(null, '', window.location.pathname);
          if (live) await hydrate(r);
          return;
        }
        // ?draft=<id> reopens a specific draft from the Quotes list; otherwise the last one from this browser.
        const draft = params.get('draft') ?? (wantedProject || copyItemId ? null : store.get());
        if (draft) {
          try {
            const r = (await api<{ request: RequestDto }>(`/quote-requests/${draft}`)).request;
            if (r.status === 'DRAFT' && (!initialService || initialService === r.service.slug) && live) {
              await hydrate(r);
              return;
            }
          } catch {
            /* stale draft */
          }
          store.clear();
        }
        if (initialService && list.services.some((s) => s.slug === initialService)) await selectService(initialService, startProject);
      } catch (e) {
        if (live) setError(e instanceof ApiError ? e.message : 'The quote service is unavailable right now. Please try again shortly.');
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- choose a service -------------------------------------------------------------
  async function selectService(slug: string, forProject: string | null = projectId) {
    setBusyService(slug);
    setError(null);
    try {
      const svc = (await api<{ service: ServiceDetail }>(`/services/${slug}`)).service;
      if (!requestId || service?.slug !== slug) {
        const params = new URLSearchParams(window.location.search);
        const attribution = Object.fromEntries(
          ['utm_source', 'utm_medium', 'utm_campaign', 'cta', 'specs'].map((k) => [k, params.get(k) ?? '']).filter(([, v]) => v),
        );
        const r = (
          await api<{ request: RequestDto }>('/quote-requests', {
            method: 'POST',
            body: {
              serviceSlug: slug,
              source: attribution.cta ? 'website' : 'app',
              attribution,
              ...(forProject ? { projectId: forProject } : {}),
            },
          })
        ).request;
        setRequestId(r.id);
        store.set(r.id);
        // Files already uploaded stay with the visitor when they switch service.
        setItems((its) => its.map((i) => ({ ...i, configuration: {} })));
        setOptionsState({});
        setPrice(null);
      }
      setService(svc);
      goto(1);
      touch();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not start a quote. Please try again.');
    } finally {
      setBusyService(null);
    }
  }

  // ---- defaults for a part once its analysis is known -----------------------------
  const applyDefaults = useCallback(
    async (fileId: string) => {
      if (!requestId || !service?.options) return;
      try {
        const { defaults } = await api<{ defaults: Record<string, any> }>(`/quote-requests/${requestId}/item-defaults?fileId=${fileId}`);
        setItems((its) =>
          // Defaults only fill options not chosen yet (the homepage quote bar may have chosen some).
          its.map((i) => (i.fileId === fileId ? { ...i, configuration: { ...defaults, ...i.configuration } } : i)),
        );
        touch();
      } catch {
        /* the configurator still works without defaults */
      }
    },
    [requestId, service, touch],
  );

  useEffect(() => {
    if (!requestId || !service || pendingDefaults.length === 0) return;
    const ids = pendingDefaults;
    setPendingDefaults([]);
    for (const id of ids) void applyDefaults(id);
  }, [requestId, service, pendingDefaults, applyDefaults]);

  // ---- uploads ------------------------------------------------------------------------
  async function onFiles(list: File[]) {
    if (!service) return;
    setReject(null);
    const accepted = service.acceptedFormats;
    const problems: string[] = [];
    for (const file of list) {
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      const fmt = accepted.find((f) => f.extensions.includes(ext));
      if (!fmt) {
        problems.push(`${file.name}: .${ext} is not accepted for ${service.name}.`);
        continue;
      }
      if (file.size > fmt.maxMb * 1024 * 1024) {
        problems.push(`${file.name} is larger than ${fmt.maxMb} MB.`);
        continue;
      }
      const key = nextKey();
      setUploads((u) => [...u, { key, name: file.name, size: file.size, progress: 0 }]);
      uploadFile(file, (p) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, progress: p } : x))))
        .then(({ file: dto }: { file: FileDto }) => {
          setUploads((u) => u.filter((x) => x.key !== key));
          setFiles((f) => ({ ...f, [dto.id]: dto }));
          if (isPart(dto)) {
            const item: LocalItem = { key: nextKey(), fileId: dto.id, name: baseName(dto.name), quantity: 1, configuration: {}, note: '' };
            setItems((its) => [...its, item]);
            setSelected((s) => s ?? item.key);
            if (!processing(dto)) void applyDefaults(dto.id);
          } else {
            setAttachments((a) => [...a, { fileId: dto.id, role: roleFor(dto) }]);
          }
          touch();
        })
        .catch((e: ApiError) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, error: e.message } : x))));
    }
    if (problems.length) setReject(problems.join(' '));
  }

  async function onRemove(fileId: string) {
    setItems((its) => its.filter((i) => i.fileId !== fileId));
    setAttachments((a) => a.filter((x) => x.fileId !== fileId));
    setFiles((f) => {
      const { [fileId]: _gone, ...rest } = f;
      return rest;
    });
    touch();
    try {
      await api(`/files/${fileId}`, { method: 'DELETE' });
    } catch {
      /* already detached from the draft; deletion is best effort */
    }
  }

  // ---- poll analysis status ---------------------------------------------------------
  const pendingIds = useMemo(
    () =>
      Object.values(files)
        .filter(processing)
        .map((f) => f.id)
        .sort()
        .join(','),
    [files],
  );
  useEffect(() => {
    if (!pendingIds) return;
    const timer = setInterval(async () => {
      for (const id of pendingIds.split(',')) {
        try {
          const { file } = await api<{ file: FileDto }>(`/files/${id}`);
          if (!processing(file)) {
            setFiles((f) => ({ ...f, [id]: file }));
            void applyDefaults(id);
            touch();
          }
        } catch {
          /* retry on next tick */
        }
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [pendingIds, applyDefaults, touch]);

  // ---- save the draft and re-price (debounced) -------------------------------------
  useEffect(() => {
    if (!requestId || !service || syncTick === 0) return;
    const timer = setTimeout(async () => {
      const mine = ++seq.current;
      setPricing(true);
      try {
        await api(`/quote-requests/${requestId}`, {
          method: 'PATCH',
          body: {
            items: items.map((i) => ({
              fileId: i.fileId,
              name: i.name.trim() || 'Part',
              quantity: i.quantity,
              configuration: i.configuration,
              note: i.note.trim() || null,
            })),
            attachments,
            options,
            description,
          },
        });
        if (service.defaultMode === 'INSTANT' && items.length > 0) {
          const p = await api<PriceResult>(`/quote-requests/${requestId}/price`, {
            method: 'POST',
            body: country ? { country } : {},
          });
          if (mine === seq.current) setPrice(p);
        } else if (mine === seq.current) {
          setPrice(
            service.defaultMode === 'INSTANT'
              ? null
              : { state: 'review_only', reason: 'This service is priced by an engineer after reviewing your files and requirements.' },
          );
        }
      } catch (e) {
        if (mine === seq.current) setError(e instanceof ApiError ? e.message : 'Could not save your changes.');
      } finally {
        if (mine === seq.current) setPricing(false);
      }
    }, 450);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncTick]);

  const setItem = (key: string, patch: Partial<LocalItem>) => {
    setItems((its) => its.map((i) => (i.key === key ? { ...i, ...patch } : i)));
    touch();
  };
  /** One change applied to several parts at once. */
  const patchItems = (keys: string[], patch: (item: LocalItem) => Partial<LocalItem>) => {
    setItems((its) => its.map((i) => (keys.includes(i.key) ? { ...i, ...patch(i) } : i)));
    touch();
  };
  /** The same file listed again, for another quantity, material or finish. */
  const duplicateItem = (key: string) => {
    const src = items.find((i) => i.key === key);
    if (!src) return;
    const copy: LocalItem = { ...src, key: nextKey(), name: `${src.name} (2)`.slice(0, 200), configuration: { ...src.configuration } };
    setItems((its) => {
      const at = its.findIndex((i) => i.key === key);
      return [...its.slice(0, at + 1), copy, ...its.slice(at + 1)];
    });
    setSelected(copy.key);
    touch();
  };
  /** Takes one part off the sheet. Its file is deleted only when no other part uses it. */
  const removeItem = (key: string) => {
    const gone = items.find((i) => i.key === key);
    if (!gone) return;
    const rest = items.filter((i) => i.key !== key);
    setItems(rest);
    if (selected === key) setSelected(rest[0]?.key ?? null);
    touch();
    const fileId = gone.fileId;
    if (fileId && !rest.some((i) => i.fileId === fileId)) {
      setFiles((f) => {
        const { [fileId]: _gone, ...others } = f;
        return others;
      });
      void api(`/files/${fileId}`, { method: 'DELETE' }).catch(() => {
        /* already detached from the draft; deletion is best effort */
      });
    }
  };
  const setOptions = (patch: Record<string, any>) => {
    setOptionsState((o) => ({ ...o, ...patch }));
    setFieldErrors((fe) => Object.fromEntries(Object.entries(fe).filter(([k]) => !Object.keys(patch).some((p) => k === `options.${p}`))));
    touch();
  };
  const setDescription = (v: string) => {
    setDescriptionState(v);
    touch();
  };

  // ---- project the request is filed under ---------------------------------------------
  async function changeProject(id: string | null) {
    setProjectId(id);
    if (!requestId) return;
    try {
      await api(`/quote-requests/${requestId}`, { method: 'PATCH', body: { projectId: id } });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not move this request to the project.');
    }
  }
  async function createProject(name: string) {
    const { project } = await api<{ project: ProjectSummary }>('/projects', { method: 'POST', body: { name } });
    setProjects((p) => [{ ...project, requestCount: 0, quotesReady: 0, orderCount: 0, lastActivityAt: project.createdAt }, ...p]);
    await changeProject(project.id);
  }

  // ---- step gates -----------------------------------------------------------------------
  const anyProcessing = Object.values(files).some(processing) || uploads.some((u) => !u.error);
  const filesOk = service
    ? (service.fileRequired ? items.length > 0 : items.length > 0 || attachments.length > 0 || description.trim().length > 10) &&
      !uploads.some((u) => !u.error)
    : false;
  // Only questions the customer can see can be missing.
  const missingReq = service
    ? visibleFields(service.requirements, options).filter(
        (f) =>
          f.required &&
          (options[f.key] === undefined || options[f.key] === '' || (Array.isArray(options[f.key]) && options[f.key].length === 0)),
      )
    : [];
  const incomplete = price?.state === 'priced' && price.outcome.mode === 'INCOMPLETE';
  const requiredFields = service ? visibleFields(service.requirements, options).filter((f) => f.required) : [];
  const partFiles = items.map((i) => (i.fileId ? files[i.fileId] : undefined)).filter((f): f is FileDto => !!f);
  const measured = partFiles.filter((f) => !processing(f)).length;
  const checklist: CheckRow[] = [
    ...(partFiles.length ? [{ label: `Files measured (${measured} of ${partFiles.length})`, done: measured === partFiles.length }] : []),
    ...(service?.options && items.length ? [{ label: 'Options chosen for every part', done: !incomplete && !!price }] : []),
    ...(requiredFields.length
      ? [
          {
            label: `Essentials answered (${requiredFields.length - missingReq.length} of ${requiredFields.length})`,
            done: missingReq.length === 0,
            href: '#job-answers',
          },
        ]
      : []),
  ];
  // Missing answers do not grey the button out: pressing it shows which ones are missing.
  const configureOk = !anyProcessing && !incomplete && !pricing;

  function continueFromConfigure() {
    if (missingReq.length) {
      setFieldErrors(Object.fromEntries(missingReq.map((f) => [`options.${f.key}`, 'Required'])));
      document.getElementById('job-answers')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    goto(3);
  }

  async function submit() {
    if (!requestId) return;
    setFieldErrors({});
    setSubmitting(true);
    setError(null);
    try {
      // Contact details come from the account; nothing to retype.
      const body = description.trim() ? { description: description.trim() } : {};
      const r = await api<{ request: RequestDto }>(`/quote-requests/${requestId}/submit`, { method: 'POST', body });
      store.clear();
      setDone(r.request);
      top.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (e) {
      if (e instanceof ApiError && e.details?.length) {
        const map: Record<string, string> = {};
        for (const d of e.details) map[d.path] = d.message;
        setFieldErrors(map);
        if (e.details.some((d) => d.path.startsWith('options') || d.path.startsWith('items'))) goto(2);
      }
      setError(e instanceof ApiError ? e.message : 'Submission failed. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  function reset() {
    store.clear();
    window.location.href = window.location.pathname;
  }

  // ---- render -----------------------------------------------------------------------------
  if (done) {
    return (
      <div ref={top} className="scroll-mt-28 rounded-2xl border border-brand-border bg-brand-white">
        <DoneView request={done} onNew={reset} />
      </div>
    );
  }

  const outcome = price?.state === 'priced' ? price.outcome : null;
  const primary =
    step === 1 ? (
      <Button
        onClick={() => {
          goto(2);
          touch();
        }}
        disabled={!filesOk}
      >
        Continue
      </Button>
    ) : step === 2 ? (
      <Button onClick={continueFromConfigure} disabled={!configureOk}>
        {anyProcessing ? 'Waiting for analysis' : 'Continue'}
      </Button>
    ) : step === 3 && guest ? (
      <a
        href={accountLinks(requestId).register}
        className="inline-flex items-center justify-center gap-2 rounded-md bg-brand-red px-5 py-3 font-poppins text-sm font-bold text-brand-white hover:bg-brand-red-hover"
      >
        Create account to send
      </a>
    ) : step === 3 ? (
      <Button onClick={submit} busy={submitting}>
        {outcome?.mode === 'INSTANT'
          ? 'Save my instant quote'
          : service?.defaultMode === 'MANUAL'
            ? 'Send request'
            : 'Send for engineer review'}
      </Button>
    ) : null;

  return (
    <div ref={top} className="scroll-mt-28 rounded-2xl border border-brand-border bg-brand-white">
      {me && <ProjectPicker projects={projects} value={projectId} onChange={changeProject} onCreate={createProject} />}
      <nav
        aria-label="Quote steps"
        className="flex items-center gap-1 overflow-x-auto border-b border-brand-border px-4 py-3 [scrollbar-width:none] md:px-6 [&::-webkit-scrollbar]:hidden"
      >
        {STEPS.map((label, i) => {
          // Any step already reached stays clickable; Configure and Submit also need files.
          const reachable = i <= maxStep && (i < 2 || filesOk) && (i === 0 || !!service);
          return (
            <div key={label} className="flex shrink-0 items-center">
              {i > 0 && <span className="mx-1.5 h-px w-4 bg-brand-border sm:mx-2 md:w-8" aria-hidden="true" />}
              <button
                type="button"
                disabled={!reachable || i === step}
                onClick={() => goto(i)}
                aria-current={i === step ? 'step' : undefined}
                className={cx(
                  'flex items-center gap-2 rounded px-1.5 py-1 font-inter text-[13px] font-semibold',
                  i === step ? 'text-brand-black' : i < step ? 'text-brand-muted hover:text-brand-black' : 'text-brand-hint',
                )}
              >
                <span
                  className={cx(
                    'flex h-6 w-6 items-center justify-center rounded-full font-poppins text-[11px] font-bold',
                    i === step ? 'bg-brand-red text-white' : i < step ? 'bg-brand-black text-white' : 'bg-brand-surface-2 text-brand-hint',
                  )}
                >
                  {i < step ? '✓' : i + 1}
                </span>
                <span className={i === step ? '' : 'hidden sm:inline'}>{label}</span>
              </button>
            </div>
          );
        })}
        {service && step > 0 && (
          <span className="ml-auto hidden shrink-0 pl-4 font-inter text-[13px] text-brand-hint md:block">
            {service.name}
            {' · '}
            <button type="button" onClick={() => goto(0)} className="font-semibold text-brand-black underline-offset-2 hover:underline">
              Change
            </button>
          </span>
        )}
      </nav>

      {error && (
        <div className="px-6 pt-5">
          <Notice kind="error">{error}</Notice>
        </div>
      )}

      {step === 0 ? (
        <ServiceStep
          services={services}
          onSelect={(slug) => selectService(slug)}
          busy={busyService}
          stage={stage}
          setStage={setStage}
          family={family}
        />
      ) : service ? (
        <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 p-6 md:p-8">
            {step === 1 && (
              <FilesStep
                service={service}
                uploads={uploads}
                files={files}
                items={items}
                attachments={attachments}
                description={description}
                setDescription={setDescription}
                onFiles={onFiles}
                onRemove={onRemove}
                rejectMessage={reject}
              />
            )}
            {step === 2 && (
              <ConfigureStep
                service={service}
                files={files}
                items={items}
                setItem={setItem}
                patchItems={patchItems}
                removeItem={removeItem}
                duplicateItem={duplicateItem}
                onFiles={onFiles}
                uploads={uploads}
                selected={selected}
                setSelected={setSelected}
                options={options}
                setOptions={setOptions}
                attachments={attachments}
                setAttachmentRole={(fileId, role) => {
                  setAttachments((a) => a.map((x) => (x.fileId === fileId ? { ...x, role } : x)));
                  touch();
                }}
                description={description}
                setDescription={setDescription}
                price={price}
                errors={fieldErrors}
              />
            )}
            {step === 3 && (
              <ReviewStep
                service={service}
                project={projects.find((p) => p.id === projectId)?.name ?? null}
                items={items}
                files={files}
                attachments={attachments}
                options={options}
                description={description}
                instant={outcome?.mode === 'INSTANT'}
                onEdit={goto}
                requestId={requestId}
              />
            )}
            <div className="mt-8 flex items-center justify-between gap-3 border-t border-brand-border pt-5">
              <Button variant="ghost" onClick={() => goto(step - 1)}>
                Back
              </Button>
              <div className="hidden lg:block">{primary}</div>
            </div>
          </div>
          <aside className="border-t border-brand-border bg-brand-surface/60 lg:border-l lg:border-t-0">
            <div className="lg:sticky lg:top-24">
              <Summary service={service} price={price} pricing={pricing} itemCount={items.length} />
              {step === 2 && <Checklist rows={checklist} />}
            </div>
          </aside>
          {primary && (
            <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 border-t border-brand-border bg-brand-white/95 py-3 pl-[84px] pr-[84px] backdrop-blur lg:hidden">
              <span className="font-poppins text-base font-bold text-brand-black">
                {outcome?.mode === 'INSTANT'
                  ? money(outcome.total, outcome.currency)
                  : outcome?.estimateRange
                    ? `≈ ${money(outcome.estimateRange.high, outcome.currency)}`
                    : ''}
              </span>
              {primary}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

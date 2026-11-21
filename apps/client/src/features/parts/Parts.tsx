import { useEffect, useState } from 'react';
import type { PartRow } from '@cadlete/shared';
import { bytes, date, dims, money } from '@cadlete/shared';
import { Button, EmptyState, Input, LinkButton, Loading, Notice, PageHeader, Table, Td, Th } from '@cadlete/ui';
import { Icon } from '@cadlete/ui/shell';
import { api, ApiError, downloadUrl } from '../../lib/api';
import ClientFrame from '../frame';
import RepeatParts from './RepeatParts';

type Page = { total: number; page: number; pageSize: number; parts: PartRow[] };

function Body() {
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    const qs = new URLSearchParams({ page: String(page), ...(applied ? { search: applied } : {}) });
    api<Page>(`/parts?${qs}`)
      .then((r) => live && setData(r))
      .catch((e) => live && setError(e instanceof ApiError ? e.message : 'Could not load your parts.'));
    return () => {
      live = false;
    };
  }, [applied, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <div className="space-y-6">
      <PageHeader
        label="Parts"
        title="Parts library"
        sub="Every part you have sent us for a quotation, with its file and last price. Quote a part again without uploading it a second time."
        actions={
          <form
            className="flex gap-2"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              setPage(1);
              setApplied(search.trim());
            }}
          >
            <Input
              aria-label="Search parts"
              className="!w-[220px] !py-2"
              placeholder="Part name"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button type="submit" variant="dark" className="!px-4 !py-2">
              Search
            </Button>
          </form>
        }
      />

      <RepeatParts />

      {error && <Notice kind="error">{error}</Notice>}
      {!data && !error && <Loading />}
      {data && data.parts.length === 0 && (
        <EmptyState
          title={applied ? `No part matches “${applied}”` : 'No parts yet'}
          action={!applied ? <LinkButton href="/quotes/new/">Get a quote</LinkButton> : undefined}
        >
          {applied ? 'Search looks at the part name you gave when quoting.' : 'Parts appear here once you send your first request.'}
        </EmptyState>
      )}
      {data && data.parts.length > 0 && (
        <>
          <h2 className="font-poppins text-lg font-bold text-brand-black">Everything you have sent us</h2>
          <Table
            minWidth={860}
            head={
              <>
                <Th>Part</Th>
                <Th>Service</Th>
                <Th>Project</Th>
                <Th>Last quoted</Th>
                <Th className="text-right">Last price</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </>
            }
          >
            {data.parts.map((p) => (
              <tr key={p.id} className="hover:bg-brand-surface">
                <Td>
                  <span className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-surface text-brand-muted">
                      <Icon name="cube" className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-poppins text-[14px] font-semibold text-brand-black">{p.name}</span>
                      {p.file ? (
                        <span className="block font-inter text-xs text-brand-hint">
                          <a href={downloadUrl(p.file.id)} className="hover:text-brand-red hover:underline">
                            {p.file.name}
                          </a>
                          {' · '}
                          {bytes(p.file.sizeBytes)}
                          {p.file.sizeMm ? ` · ${dims(p.file.sizeMm)}` : ''}
                        </span>
                      ) : (
                        <span className="block font-inter text-xs text-brand-hint">No file</span>
                      )}
                    </span>
                  </span>
                </Td>
                <Td>{p.service.name}</Td>
                <Td>
                  {p.project ? (
                    <a href={`/project/?id=${p.project.id}`} className="hover:text-brand-red hover:underline">
                      {p.project.name}
                    </a>
                  ) : (
                    <span className="text-brand-hint">No project</span>
                  )}
                </Td>
                <Td>
                  <a
                    href={`/request/?id=${p.request.id}`}
                    className="whitespace-nowrap font-semibold text-brand-black hover:text-brand-red"
                  >
                    {p.request.reference}
                  </a>
                  <span className="block text-xs text-brand-hint">{date(p.quotedAt)}</span>
                </Td>
                <Td className="text-right">
                  {p.lastPrice ? (
                    <>
                      <span className="font-semibold text-brand-black">{money(p.lastPrice.unitPrice, p.lastPrice.currency)}</span>
                      <span className="block text-xs text-brand-hint">each at {Number(p.lastPrice.quantity).toLocaleString('en-GB')}</span>
                    </>
                  ) : (
                    <span className="text-brand-hint">-</span>
                  )}
                </Td>
                <Td className="text-right">
                  {p.file && (
                    <a
                      href={`/quotes/new/?service=${encodeURIComponent(p.service.slug)}&copy=${p.id}${p.project ? `&project=${p.project.id}` : ''}`}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap font-poppins text-[13px] font-bold text-brand-red hover:underline"
                    >
                      <Icon name="refresh" className="h-3.5 w-3.5" />
                      Quote again
                    </a>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
          <div className="flex items-center justify-between gap-3 font-inter text-[13px] text-brand-muted">
            <span>
              {data.total} {data.total === 1 ? 'part' : 'parts'}
              {pages > 1 ? ` · page ${data.page} of ${pages}` : ''}
            </span>
            {pages > 1 && (
              <span className="flex gap-2">
                <Button variant="secondary" className="!px-3 !py-1.5 text-xs" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button variant="secondary" className="!px-3 !py-1.5 text-xs" disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </span>
            )}
          </div>
          <p className="font-inter text-xs leading-relaxed text-brand-hint">
            Prices shown are the last quoted price and are not an offer. Quoting again uses today’s rates.
          </p>
        </>
      )}
    </div>
  );
}

export default function Parts() {
  return <ClientFrame active="Parts">{() => <Body />}</ClientFrame>;
}

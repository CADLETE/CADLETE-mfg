import { isWeighedService, weighJob, weighPart, type JobWeight, type PartWeight } from '@cadlete/shared';
import type { AppContext } from '../context';
import { serviceDefinition } from '../catalog/services';
import { serviceView } from '../catalog/routes';

/** Services whose materials (and densities, infill) come from the part's own options. */
const PART_OPTION_SERVICES = ['3d-printing', 'laser-cutting'];

/**
 * Weighs every part of a job with the same rule the quote flow uses
 * (`weighPart` in the shared package), so the job page, the staff console and
 * the quote flow show the same weight.
 */
export async function weighItems(
  ctx: AppContext,
  slug: string,
  answers: unknown,
  items: { quantity: number; configuration: unknown; file: { status: string; analysis: { metrics: unknown } | null } | null }[],
): Promise<{ items: (PartWeight | null)[]; job: JobWeight | null }> {
  if (!isWeighedService(slug) || items.length === 0) return { items: items.map(() => null), job: null };
  const options = PART_OPTION_SERVICES.includes(slug) ? ((await serviceView(ctx, slug))?.options ?? null) : null;
  const requirements = serviceDefinition(slug)?.requirements ?? [];
  const weights = items.map((i) =>
    weighPart({
      service: slug,
      metrics: (i.file?.analysis?.metrics ?? null) as Record<string, unknown> | null,
      measuring: i.file?.status === 'QUEUED' || i.file?.status === 'PROCESSING',
      config: (i.configuration ?? {}) as Record<string, unknown>,
      answers: (answers ?? {}) as Record<string, unknown>,
      quantity: i.quantity,
      requirements,
      options,
    }),
  );
  return { items: weights, job: weighJob(weights) };
}

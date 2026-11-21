import { z } from 'zod';
import type { DbOrTx } from '../db';
import { serviceDefinition } from '../catalog/services';

/**
 * AI-drafted DFM review. Claude reads a job's measurements and the customer's
 * answers and drafts review findings; the job's engineer chooses which to
 * keep, and kept findings stay private drafts until the engineer shares them.
 *
 * What is sent: the service, the customer's technical answers and brief, each
 * part's name, quantity, options and note, and the numbers our analysers
 * measured from its file (size, volume, surface, watertightness, holes, board
 * layers and so on) with their warnings. What is never sent: the CAD, Gerber
 * or drawing files themselves, the customer's name, company, email or address.
 */

export const DEFAULT_AI_MODEL = 'claude-opus-5-5';

export const dfmFinding = z.object({
  /** The part name exactly as given, or null for the whole job. */
  part: z.string().max(200).nullable(),
  severity: z.enum(['MUST_FIX', 'SUGGESTION']),
  title: z.string().min(3).max(160),
  detail: z.string().min(3).max(2000),
  /** The measurement or answer the finding rests on. */
  basis: z.string().max(400),
  confidence: z.enum(['low', 'medium', 'high']),
});
export const dfmOutput = z.object({
  summary: z.string().max(2000),
  findings: z.array(dfmFinding).max(12),
  /** What the engineer should ask the customer, where the data cannot tell. */
  questions: z.array(z.string().max(400)).max(8),
});
export type DfmOutput = z.infer<typeof dfmOutput>;

export type DfmInput = {
  service: string;
  answers: Record<string, string>;
  brief: string | null;
  parts: {
    name: string;
    quantity: number;
    revision: number;
    options: Record<string, unknown>;
    note: string | null;
    file: { format: string; readiness: string | null; measurements: Record<string, unknown> | null; warnings: string[] } | null;
  }[];
};

export type DfmResult = { output: DfmOutput; model: string; usage: { inputTokens: number; outputTokens: number } };

export interface DfmAi {
  draft(input: DfmInput): Promise<DfmResult>;
}

/** Keeps analyser metrics small: short arrays, no long text. */
export function compactMetrics(m: unknown, depth = 0): unknown {
  if (m === null || typeof m !== 'object') return typeof m === 'string' ? m.slice(0, 200) : m;
  if (Array.isArray(m)) return m.slice(0, 20).map((x) => compactMetrics(x, depth + 1));
  if (depth > 3) return '[...]';
  return Object.fromEntries(Object.entries(m as Record<string, unknown>).map(([k, v]) => [k, compactMetrics(v, depth + 1)]));
}

/** Everything sent to the model for one job. Contact details and files are never included. */
export async function dfmInputFor(db: DbOrTx, requestId: string): Promise<DfmInput> {
  const r = await db.quoteRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: { service: true, items: { orderBy: { sortOrder: 'asc' } } },
  });
  const def = serviceDefinition(r.service.slug);
  const options = (r.options ?? {}) as Record<string, unknown>;
  const answers: Record<string, string> = {};
  for (const q of def?.requirements ?? []) {
    const v = options[q.key];
    if (v === undefined || v === null || v === '') continue;
    answers[q.label] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  const fileIds = r.items.map((i) => i.fileId).filter((f): f is string => !!f);
  const files = fileIds.length
    ? await db.fileAsset.findMany({
        where: { id: { in: fileIds } },
        select: { id: true, formatKey: true, analysis: { select: { readiness: true, metrics: true, issues: true } } },
      })
    : [];
  const byId = new Map(files.map((f) => [f.id, f]));
  return {
    service: r.service.name,
    answers,
    brief: r.description ? r.description.slice(0, 2000) : null,
    parts: r.items.map((i) => {
      const f = i.fileId ? byId.get(i.fileId) : undefined;
      const issues = (f?.analysis?.issues ?? []) as { message?: string }[];
      return {
        name: i.name,
        quantity: i.quantity,
        revision: i.revision,
        options: (i.configuration ?? {}) as Record<string, unknown>,
        note: i.note,
        file: f
          ? {
              format: f.formatKey,
              readiness: f.analysis?.readiness ?? null,
              measurements: f.analysis ? (compactMetrics(f.analysis.metrics) as Record<string, unknown>) : null,
              warnings: issues
                .map((x) => String(x.message ?? ''))
                .filter(Boolean)
                .slice(0, 15),
            }
          : null,
      };
    }),
  };
}

const SYSTEM = `You are a senior design-for-manufacturing (DFM) engineer at CADLETE, a contract manufacturer in India (CNC machining, sheet metal, injection molding, die casting, vacuum casting, 3D printing, PCB fabrication and assembly, box build, packaging).

You draft review findings for a CADLETE engineer, who decides what the customer sees. Rules:
- Use only the measurements, warnings, options and answers you are given. Name the measurement or answer each finding rests on in "basis".
- MUST_FIX only when the part cannot be made, or cannot be made reliably, as described. Everything that would lower cost, lead time or risk is a SUGGESTION.
- Where the data cannot tell (for example wall thickness, draft angles, undercuts, tolerances or text size are not measured), do not guess: add a question for the customer instead, or say what the engineer should check in the file.
- Be specific and practical: what to change, by how much, and why. Use millimetres. Write plainly for an engineer at the customer's company, without filler.
- Never mention prices, costs or CADLETE's rates, and never promise lead times.
- "part" must be a part name exactly as given, or null for the whole job.
- At most 12 findings, most important first. If nothing needs attention, return no findings and say so in the summary.`;

const TOOL = {
  name: 'report_dfm_review',
  description: 'Report the draft DFM review for this job.',
  input_schema: {
    type: 'object',
    properties: {
      summary: { type: 'string', description: 'Two to four sentences: overall manufacturability and the main risks.' },
      findings: {
        type: 'array',
        maxItems: 12,
        items: {
          type: 'object',
          properties: {
            part: { type: ['string', 'null'] },
            severity: { type: 'string', enum: ['MUST_FIX', 'SUGGESTION'] },
            title: { type: 'string', description: 'Short, at most 160 characters.' },
            detail: { type: 'string', description: 'What to change and why, at most 2000 characters.' },
            basis: { type: 'string', description: 'The measurement, warning or answer this rests on.' },
            confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
          },
          required: ['part', 'severity', 'title', 'detail', 'basis', 'confidence'],
        },
      },
      questions: { type: 'array', maxItems: 8, items: { type: 'string' } },
    },
    required: ['summary', 'findings', 'questions'],
  },
} as const;

export class AiUnavailableError extends Error {}

/** Anthropic Messages API over fetch (no SDK dependency). The tool is forced, so the reply is structured. */
export class AnthropicDfm implements DfmAi {
  constructor(
    private apiKey: string,
    private model: string = DEFAULT_AI_MODEL,
    private timeoutMs = 120_000,
  ) {}

  async draft(input: DfmInput): Promise<DfmResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', 'x-api-key': this.apiKey, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 4000,
          system: SYSTEM,
          tools: [TOOL],
          tool_choice: { type: 'tool', name: TOOL.name },
          messages: [{ role: 'user', content: `Review this job.\n\n${JSON.stringify(input, null, 1)}` }],
        }),
      });
    } catch (e) {
      throw new AiUnavailableError(
        (e as Error).name === 'AbortError' ? 'The AI review took too long.' : 'The AI service could not be reached.',
      );
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) throw new AiUnavailableError(`The AI service answered ${res.status}.`);
    const body = (await res.json()) as {
      model?: string;
      content?: { type: string; name?: string; input?: unknown }[];
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    const call = body.content?.find((c) => c.type === 'tool_use' && c.name === TOOL.name);
    const parsed = dfmOutput.safeParse(call?.input);
    if (!parsed.success) throw new AiUnavailableError('The AI review came back in an unexpected shape.');
    return {
      output: parsed.data,
      model: body.model ?? this.model,
      usage: { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 },
    };
  }
}

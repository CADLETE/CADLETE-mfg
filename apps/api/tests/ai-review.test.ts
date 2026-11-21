import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import { BASE, makeApp, resetDb, testContext, type TestCtx } from './helpers';
import { scenario, signUp } from './scenario';
import { AiUnavailableError, AnthropicDfm, type DfmAi, type DfmInput, type DfmOutput } from '../src/ai/dfm';

/**
 * AI-drafted DFM reviews: what is sent (measurements and answers only), how
 * drafts become private findings for the engineer, and the API call itself.
 */
let ctx: TestCtx;
let app: Express;
let s: ReturnType<typeof scenario>;
const C = BASE.client;
const S = BASE.staff;

const draft: DfmOutput = {
  summary: 'The housing can be molded; two points need attention.',
  findings: [
    {
      part: 'Housing',
      severity: 'SUGGESTION',
      title: 'Add 1° draft to the side walls',
      detail: 'Side walls with no draft drag on the mold. Add at least 1° on the 20 mm walls.',
      basis: 'bboxMm 60 x 40 x 20',
      confidence: 'medium',
    },
    {
      part: null,
      severity: 'MUST_FIX',
      title: 'Confirm the material grade',
      detail: 'ABS grade affects shrinkage. Confirm the grade before the mold is cut.',
      basis: 'Material answer: ABS',
      confidence: 'high',
    },
  ],
  questions: ['Which ABS grade do you use?'],
};

class FakeAi implements DfmAi {
  inputs: DfmInput[] = [];
  fail = false;
  async draft(input: DfmInput) {
    this.inputs.push(input);
    if (this.fail) throw new AiUnavailableError('The AI service could not be reached.');
    return { output: draft, model: 'claude-test', usage: { inputTokens: 1200, outputTokens: 300 } };
  }
}

beforeAll(() => {
  ctx = testContext({ ALLOW_GUEST_QUOTES: 'false' });
  app = makeApp(ctx);
  s = scenario(ctx, app);
});
afterAll(() => ctx.db.$disconnect());
beforeEach(async () => {
  await resetDb(ctx);
  ctx.ai = null;
});
afterEach(() => vi.unstubAllGlobals());

describe('AI DFM review', () => {
  it('is off until an API key is set', async () => {
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    expect((await eng.get(`${S}/quote-requests/${job.id}/ai-reviews`).expect(200)).body.enabled).toBe(false);
    await eng.post(`${S}/quote-requests/${job.id}/ai-reviews`).expect(409);
  });

  it('sends measurements and answers, never contact details, and adds chosen findings as private drafts', async () => {
    const ai = new FakeAi();
    ctx.ai = ai;
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');

    const made = (await eng.post(`${S}/quote-requests/${job.id}/ai-reviews`).expect(201)).body;
    expect(made.output.findings).toHaveLength(2);
    const sent = ai.inputs[0]!;
    expect(sent.service).toBeTruthy();
    expect(sent.parts[0]).toMatchObject({ name: 'Housing', quantity: 2000 });
    expect(sent.parts[0]!.file?.measurements).toMatchObject({ bboxMm: { size: [60, 40, 20] } });
    const text = JSON.stringify(sent);
    for (const secret of [signUp.email, signUp.companyName, signUp.firstName, signUp.lastName, signUp.phone])
      expect(text).not.toContain(secret);

    const list = (await eng.get(`${S}/quote-requests/${job.id}/ai-reviews`).expect(200)).body;
    expect(list).toMatchObject({ enabled: true, reviews: [{ model: 'claude-test', applied: [] }] });

    await eng.post(`${S}/quote-requests/${job.id}/ai-reviews/${made.id}/apply`, { indexes: [0, 1] }).expect(201);
    // Applying the same findings again adds nothing.
    expect(
      (await eng.post(`${S}/quote-requests/${job.id}/ai-reviews/${made.id}/apply`, { indexes: [0] }).expect(201)).body.created,
    ).toEqual([]);
    const findings = (await eng.get(`${S}/quote-requests/${job.id}/findings`).expect(200)).body.findings;
    expect(findings).toHaveLength(2);
    const housing = findings.find((f: { title: string }) => f.title.startsWith('Add 1°'));
    expect(housing.itemId).toBe(job.itemIds[0]);
    expect(findings.every((f: { sharedAt: string | null }) => f.sharedAt === null)).toBe(true);

    // The customer sees nothing until the engineer shares the review.
    const mine = (await b.get(`${C}/quote-requests/${job.id}`).expect(200)).body.request;
    expect(mine.review).toEqual([]);
    expect(JSON.stringify(mine)).not.toContain('claude');
  });

  it('reports a failed call plainly, limits drafts per day and needs a role that manages requests', async () => {
    const ai = new FakeAi();
    ctx.ai = ai;
    const b = await s.verifiedCustomer();
    const job = await s.moldingJob(b);
    const eng = await s.staff('ENGINEER');
    ai.fail = true;
    const failed = await eng.post(`${S}/quote-requests/${job.id}/ai-reviews`).expect(409);
    expect(failed.body.error.message).toContain('could not be reached');
    ai.fail = false;
    for (let i = 0; i < 5; i++) await eng.post(`${S}/quote-requests/${job.id}/ai-reviews`).expect(201);
    await eng.post(`${S}/quote-requests/${job.id}/ai-reviews`).expect(409);
    const pm = await s.staff('PRODUCTION_MANAGER');
    await pm.post(`${S}/quote-requests/${job.id}/ai-reviews`).expect(403);
  });
});

describe('Anthropic call', () => {
  const input: DfmInput = { service: 'Injection molding', answers: { Material: 'ABS' }, brief: null, parts: [] };

  it('forces the review tool and reads its answer', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) =>
      Response.json({
        model: 'claude-opus-5-5',
        content: [{ type: 'tool_use', name: 'report_dfm_review', input: draft }],
        usage: { input_tokens: 900, output_tokens: 250 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const r = await new AnthropicDfm('test-key').draft(input);
    expect(r).toMatchObject({ model: 'claude-opus-5-5', usage: { inputTokens: 900, outputTokens: 250 } });
    expect(r.output.findings[0]!.title).toBe('Add 1° draft to the side walls');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    const body = JSON.parse(String(init.body));
    expect(body.tool_choice).toEqual({ type: 'tool', name: 'report_dfm_review' });
    expect((init.headers as Record<string, string>)['x-api-key']).toBe('test-key');
  });

  it('turns errors and unexpected answers into a plain message', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('busy', { status: 529 })),
    );
    await expect(new AnthropicDfm('k').draft(input)).rejects.toThrow('The AI service answered 529.');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ content: [{ type: 'text', text: 'hello' }] })),
    );
    await expect(new AnthropicDfm('k').draft(input)).rejects.toBeInstanceOf(AiUnavailableError);
  });
});

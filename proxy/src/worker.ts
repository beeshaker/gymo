import Anthropic from '@anthropic-ai/sdk';
import { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema.mjs';
import { AIError, estimate, ideas, MODEL, type EstimateInput, type IdeasInput } from '../../src/ai-core';

// Gymo AI proxy: lets friends use AI food logging without their own Claude
// API key. It holds the owner's key and only runs the app's two food calls
// (prompts and model fixed here), so a leaked friend code can log food and
// nothing else. Each code has a daily cap; codes live in KV as
// "code:<code>" → friend's name (see scripts/codes.mjs).

/** The parts of a Workers KV namespace this uses. */
export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export interface Env {
  ANTHROPIC_API_KEY: string;
  GYMO: KV;
  /** Comma-separated origins allowed to call from a browser. */
  ALLOWED_ORIGINS?: string;
  /** AI calls per friend code per day (UTC). */
  DAILY_LIMIT?: string;
  /** Claude model override (e.g. to compare); defaults to the app's. */
  MODEL?: string;
}

export interface Claude {
  estimate(input: EstimateInput): Promise<unknown>;
  ideas(input: IdeasInput): Promise<unknown>;
}

const claude = (env: Env): Claude => {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 90_000 });
  const model = env.MODEL || MODEL;
  return {
    estimate: (input) => estimate(client, betaJSONSchemaOutputFormat, input, model),
    ideas: async (input) => ({ ideas: await ideas(client, betaJSONSchemaOutputFormat, input, model) }),
  };
};

const MAX_BODY = 3_000_000; // a 1280 px JPEG is well under this as base64
const str = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function parseEstimate(b: Record<string, unknown>): EstimateInput {
  const text = str(b.text ?? '', 600);
  const prefs = str(b.prefs ?? '', 300);
  const image = b.image === undefined ? undefined : str(b.image, MAX_BODY);
  if (text === null || prefs === null || image === null) throw new HttpError(400, 'That request was too long. Shorten the description and try again.');
  if (image !== undefined && !/^[A-Za-z0-9+/]+=*$/.test(image)) throw new HttpError(400, 'That photo couldn’t be read. Try another one.');
  if (!text.trim() && !image) throw new HttpError(400, 'Describe the food or add a photo.');
  return { text, prefs, image };
}

function parseIdeas(b: Record<string, unknown>): IdeasInput {
  const l = (b.left ?? {}) as Record<string, unknown>;
  const left = { kcal: num(l.kcal), protein: num(l.protein), carbs: num(l.carbs), fat: num(l.fat) };
  const prefs = str(b.prefs ?? '', 300);
  const time = str(b.time ?? '', 20);
  const usual = Array.isArray(b.usual) ? b.usual.slice(0, 20).map((u) => str(u, 80)) : [];
  if (Object.values(left).some((v) => v === null) || prefs === null || time === null || usual.some((u) => u === null)) {
    throw new HttpError(400, 'Bad request.');
  }
  return { left: left as IdeasInput['left'], prefs, time, usual: usual as string[] };
}

/** Map failures to a status and a message the app can show as-is. */
function failure(e: unknown): HttpError {
  if (e instanceof HttpError) return e;
  if (e instanceof AIError) return new HttpError(422, e.message);
  if (e instanceof Anthropic.RateLimitError) return new HttpError(503, 'The AI is busy right now. Try again in a minute.');
  if (e instanceof Anthropic.APIError) {
    // Key, billing and other account problems are the owner's to fix.
    const billing = /credit|billing|balance/i.test(e.message);
    console.error('anthropic', e.status, e.message);
    return new HttpError(502, billing ? 'The shared AI account is out of credit. Let the person who invited you know.' : 'The AI service had a problem. Try again in a bit.');
  }
  console.error('proxy', e);
  return new HttpError(500, 'Something went wrong on the Gymo AI server.');
}

export async function handle(req: Request, env: Env, ai: Claude = claude(env)): Promise<Response> {
  const origin = req.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const cors: Record<string, string> =
    origin && allowed.includes(origin)
      ? { 'access-control-allow-origin': origin, 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '86400', vary: 'Origin' }
      : { vary: 'Origin' };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...cors } });

  // Browsers on other sites are turned away; scripts without an Origin still
  // need a valid code.
  if (origin && !allowed.includes(origin)) return json(403, { error: 'Not allowed from this site.' });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  const path = new URL(req.url).pathname;
  if (req.method !== 'POST' || !['/check', '/estimate', '/ideas'].includes(path)) return json(404, { error: 'Not found.' });

  try {
    const code = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim().toLowerCase();
    const name = code && /^[\w-]{6,64}$/.test(code) ? await env.GYMO.get(`code:${code}`) : null;
    if (!name) throw new HttpError(401, 'That friend code isn’t valid. Check it, or ask for a new one.');

    const limit = Math.max(1, parseInt(env.DAILY_LIMIT ?? '40', 10) || 40);
    const counter = `use:${code}:${new Date().toISOString().slice(0, 10)}`;
    const used = parseInt((await env.GYMO.get(counter)) ?? '0', 10) || 0;
    if (path === '/check') return json(200, { name, used, limit });
    if (used >= limit) throw new HttpError(429, `That’s today’s ${limit} AI estimates for this code. Quick add and manual entry still work; it resets at midnight UTC.`);

    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) throw new HttpError(413, 'That photo is too large. Try another one.');
    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') throw new HttpError(400, 'Bad request.');
    const input = path === '/estimate' ? parseEstimate(body) : parseIdeas(body);

    // Count before calling, so parallel requests can't slip past the cap.
    await env.GYMO.put(counter, String(used + 1), { expirationTtl: 2 * 86400 });
    const out = path === '/estimate' ? await ai.estimate(input as EstimateInput) : await ai.ideas(input as IdeasInput);
    console.log(JSON.stringify({ friend: name, path, used: used + 1 }));
    return json(200, out);
  } catch (e) {
    const f = failure(e);
    return json(f.status, { error: f.message });
  }
}

export default {
  fetch: (req: Request, env: Env) => handle(req, env),
};

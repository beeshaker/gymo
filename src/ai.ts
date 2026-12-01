import type Anthropic from '@anthropic-ai/sdk';
import { AIError, estimate, ideas, MODEL, type Estimate, type EstimateInput, type Idea, type IdeasInput } from './ai-core';
import type { Macros } from './types';

export { AIError, MODEL, type Estimate, type Idea };

// Two ways to reach Claude:
// - a friend code, through the Gymo proxy (proxy/), which holds the owner's
//   API key — what friends use;
// - your own API key, straight from the phone.
// Both live in this browser's storage only and are never put in backups. An
// own key wins when both are set.

/** Set at build time (GitHub repo variable AI_PROXY_URL); empty = no proxy. */
export const PROXY_URL = String(import.meta.env.VITE_AI_PROXY_URL ?? '').replace(/\/+$/, '');

const KEY = 'gymo.claudeKey';
const CODE = 'gymo.aiCode';

function read(k: string): string {
  try {
    return localStorage.getItem(k) ?? '';
  } catch {
    return '';
  }
}

function write(k: string, v: string) {
  try {
    if (v.trim()) localStorage.setItem(k, v.trim());
    else localStorage.removeItem(k);
  } catch {
    /* storage unavailable */
  }
}

export const getApiKey = () => read(KEY);
export const setApiKey = (key: string) => write(KEY, key);
export const getFriendCode = () => read(CODE);
export const setFriendCode = (code: string) => write(CODE, code.trim().toLowerCase());

/** Whether describing or photographing food can work at all. */
export const aiReady = () => !!getApiKey() || (!!PROXY_URL && !!getFriendCode());

/** Invite links look like …/gymo/#ai=<code>: keep the code, tidy the URL. */
export function claimInvite(): string | null {
  const m = /^#ai=([\w-]{6,64})$/.exec(location.hash);
  if (!m) return null;
  setFriendCode(m[1]);
  history.replaceState(null, '', location.pathname + location.search);
  return m[1].toLowerCase();
}

function offline() {
  if (!navigator.onLine) throw new AIError('You’re offline. Use quick add or enter it manually.');
}

async function direct() {
  offline();
  const [{ default: SDK }, { betaJSONSchemaOutputFormat }] = await Promise.all([
    import('@anthropic-ai/sdk'),
    // Explicit .mjs: Vite 5 doesn't resolve the SDK's extensionless helpers/* export.
    import('@anthropic-ai/sdk/helpers/beta/json-schema.mjs'),
  ]);
  const client = new SDK({ apiKey: getApiKey(), dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 90_000 });
  return { SDK, client, format: betaJSONSchemaOutputFormat };
}

function friendly(e: unknown, SDK: typeof Anthropic): Error {
  if (e instanceof AIError) return e;
  if (e instanceof SDK.AuthenticationError) return new AIError('Claude didn’t accept the API key. Check it in Settings.');
  if (e instanceof SDK.PermissionDeniedError) return new AIError('This API key isn’t allowed to use Claude. Check your account at platform.claude.com.');
  if (e instanceof SDK.RateLimitError) return new AIError('Too many requests just now. Try again in a minute.');
  if (e instanceof SDK.APIConnectionError) return new AIError('Couldn’t reach Claude. Check your connection and try again.');
  if (e instanceof SDK.APIError) {
    const billing = /credit|billing|balance/i.test(e.message);
    return new AIError(billing ? 'Your Claude account is out of credit. Top up at platform.claude.com.' : `Claude error ${e.status ?? ''}: ${e.message}`);
  }
  return e instanceof Error ? e : new Error(String(e));
}

/** Call the proxy with a friend code; its error messages are written for people. */
async function proxy<T>(path: string, body: unknown, code = getFriendCode()): Promise<T> {
  if (!PROXY_URL) throw new AIError('AI food logging isn’t set up in this version of the app.');
  if (!code) throw new AIError('Add a friend code (or your own Claude API key) in Settings → AI food logging first.');
  offline();
  let res: Response;
  try {
    res = await fetch(`${PROXY_URL}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${code}` },
      body: JSON.stringify(body),
    });
  } catch {
    throw new AIError('Couldn’t reach the Gymo AI server. Check your connection and try again.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new AIError(data.error ?? `Gymo AI server error ${res.status}.`);
  return data;
}

async function run<T>(own: (c: Awaited<ReturnType<typeof direct>>) => Promise<T>, viaProxy: () => Promise<T>): Promise<T> {
  if (!getApiKey()) return viaProxy();
  const c = await direct();
  try {
    return await own(c);
  } catch (e) {
    throw friendly(e, c.SDK);
  }
}

/** Foods and macros from a description and/or a photo (base64 JPEG). */
export function estimateFood(input: { text: string; image?: string }, prefs: string): Promise<{ items: Estimate[]; note: string }> {
  const req: EstimateInput = { text: input.text, image: input.image, prefs };
  return run(
    ({ client, format }) => estimate(client, format, req),
    () => proxy('/estimate', req),
  );
}

/** Ideas that fit what's left today, leaning on foods they already log. */
export function foodIdeas(left: Macros, usual: string[], prefs: string): Promise<Idea[]> {
  const req: IdeasInput = { left, usual, prefs, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) };
  return run(
    ({ client, format }) => ideas(client, format, req),
    async () => (await proxy<{ ideas: Idea[] }>('/ideas', req)).ideas,
  );
}

/** Check an own API key without spending anything (model lookup is free). */
export async function testKey(): Promise<void> {
  const { SDK, client } = await direct();
  try {
    await client.models.retrieve(MODEL);
  } catch (e) {
    throw friendly(e, SDK);
  }
}

export interface CodeStatus {
  name: string;
  used: number;
  limit: number;
}

/** Check a friend code and today's allowance (doesn't use any of it). */
export const checkCode = (code: string) => proxy<CodeStatus>('/check', {}, code.trim().toLowerCase());

/** Downscale a photo to a JPEG the API can take quickly; returns base64 and a preview URL. */
export async function shrinkPhoto(file: File, max = 1280): Promise<{ data: string; preview: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const preview = canvas.toDataURL('image/jpeg', 0.8);
    return { preview, data: preview.slice(preview.indexOf(',') + 1) };
  } catch {
    throw new AIError('Couldn’t read that photo. Try another one.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

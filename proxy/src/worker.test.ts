import { describe, expect, it } from 'vitest';
import { AIError } from '../../src/ai-core';
import { handle, type Claude, type Env, type KV } from './worker';

const APP = 'https://beeshaker.github.io';

function env(limit = '2'): Env & { store: Map<string, string> } {
  const store = new Map([['code:raj-abcdefghij', 'Raj']]);
  const kv: KV = {
    get: async (k) => store.get(k) ?? null,
    put: async (k, v) => void store.set(k, v),
  };
  return { ANTHROPIC_API_KEY: 'sk-test', GYMO: kv, ALLOWED_ORIGINS: `${APP},http://localhost:5173`, DAILY_LIMIT: limit, store };
}

const calls: string[] = [];
const fake: Claude = {
  estimate: async (i) => {
    calls.push(`estimate:${i.text}`);
    return { items: [{ name: 'Roti', serving: '1 roti', qty: 2, kcal: 120, protein: 3.5, carbs: 22, fat: 2 }], note: '' };
  },
  ideas: async (i) => {
    calls.push(`ideas:${i.time}`);
    return { ideas: [] };
  },
};

const post = (path: string, body: unknown, { code = 'raj-abcdefghij', origin = APP }: { code?: string; origin?: string | null } = {}) =>
  new Request(`https://gymo-ai.example.workers.dev${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${code}`, ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });

describe('Gymo AI proxy', () => {
  it('estimates for a valid code, with CORS for the app', async () => {
    const res = await handle(post('/estimate', { text: '2 rotis', prefs: '' }), env(), fake);
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(APP);
    expect(((await res.json()) as { items: unknown[] }).items).toHaveLength(1);
  });

  it('answers the CORS preflight', async () => {
    const res = await handle(new Request('https://x/estimate', { method: 'OPTIONS', headers: { origin: APP } }), env(), fake);
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-headers')).toContain('authorization');
  });

  it('turns away unknown codes and other websites, without calling Claude', async () => {
    calls.length = 0;
    const bad = await handle(post('/estimate', { text: 'x' }, { code: 'nobody-123456' }), env(), fake);
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as { error: string }).error).toMatch(/friend code/);
    expect((await handle(post('/estimate', { text: 'x' }, { origin: 'https://evil.example' }), env(), fake)).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('caps each code per day and /check reports it without using any', async () => {
    const e = env('2');
    const check = async () => (await (await handle(post('/check', {}), e, fake)).json()) as { name: string; used: number; limit: number };
    expect(await check()).toEqual({ name: 'Raj', used: 0, limit: 2 });
    expect((await handle(post('/estimate', { text: 'a' }), e, fake)).status).toBe(200);
    expect((await handle(post('/ideas', { left: { kcal: 300, protein: 20, carbs: 30, fat: 10 }, usual: ['Flake'], prefs: '', time: '8:40 pm' }), e, fake)).status).toBe(200);
    const over = await handle(post('/estimate', { text: 'b' }), e, fake);
    expect(over.status).toBe(429);
    expect(((await over.json()) as { error: string }).error).toMatch(/2 AI estimates/);
    expect((await check()).used).toBe(2);
  });

  it('rejects bad input before spending anything', async () => {
    calls.length = 0;
    const e = env('10');
    expect((await handle(post('/estimate', { text: 'x'.repeat(601) }), e, fake)).status).toBe(400);
    expect((await handle(post('/estimate', { text: '', image: 'not base64!' }), e, fake)).status).toBe(400);
    expect((await handle(post('/estimate', { text: '  ' }), e, fake)).status).toBe(400);
    expect((await handle(post('/ideas', { left: { kcal: 'lots' } }), e, fake)).status).toBe(400);
    expect((await handle(post('/admin', {}), e, fake)).status).toBe(404);
    expect(calls).toEqual([]);
    expect([...e.store.keys()].some((k) => k.startsWith('use:'))).toBe(false);
  });

  it('passes Claude’s friendly errors through', async () => {
    const refusing: Claude = { ...fake, estimate: async () => Promise.reject(new AIError('Claude couldn’t help with that one.')) };
    const res = await handle(post('/estimate', { text: 'x' }), env(), refusing);
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: string }).error).toBe('Claude couldn’t help with that one.');
  });
});

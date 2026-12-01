import type Anthropic from '@anthropic-ai/sdk';
import { cleanMacros } from './food';
import type { Macros } from './types';

// Claude runs straight from the phone (there's no server): each person pastes
// their own API key, which stays in this browser's storage only — it's never
// put in backups. The SDK is loaded on first use to keep app start-up light.

export const MODEL = 'claude-opus-5-5';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const KEY = 'gymo.claudeKey';

export function getApiKey(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

export function setApiKey(key: string) {
  try {
    if (key.trim()) localStorage.setItem(KEY, key.trim());
    else localStorage.removeItem(KEY);
  } catch {
    /* storage unavailable */
  }
}

/** An error with a message fit to show as-is. */
export class AIError extends Error {}

export interface Estimate extends Macros {
  name: string;
  serving: string;
  qty: number;
}

export interface Idea extends Macros {
  name: string;
  serving: string;
  why: string;
}

const MACROS = {
  kcal: { type: 'number', description: 'Calories for ONE serving.' },
  protein: { type: 'number', description: 'Grams for ONE serving.' },
  carbs: { type: 'number', description: 'Grams for ONE serving.' },
  fat: { type: 'number', description: 'Grams for ONE serving.' },
} as const;

const ESTIMATE_SCHEMA = {
  type: 'object',
  properties: {
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          serving: { type: 'string' },
          qty: { type: 'number' },
          ...MACROS,
        },
        required: ['name', 'serving', 'qty', 'kcal', 'protein', 'carbs', 'fat'],
        additionalProperties: false,
      },
    },
    note: { type: 'string' },
  },
  required: ['items', 'note'],
  additionalProperties: false,
} as const;

const IDEAS_SCHEMA = {
  type: 'object',
  properties: {
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          serving: { type: 'string' },
          ...MACROS,
          why: { type: 'string' },
        },
        required: ['name', 'serving', 'kcal', 'protein', 'carbs', 'fat', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['ideas'],
  additionalProperties: false,
} as const;

const ESTIMATE_SYSTEM = `You turn what someone ate into food-diary entries with calories and macros.

- Split a meal into its separate foods ("2 rotis and dal" → roti, dal).
- serving is one unit as people count it: "1 roti", "1 katori (150 g)", "1 bar (32 g)", "100 g". qty is how many of those servings were eaten; it can be a fraction.
- kcal, protein, carbs and fat are for ONE serving, macros in grams, with kcal close to 4×protein + 4×carbs + 9×fat.
- When amounts are missing, assume a typical home portion. When a nutrition label or pack is visible, use its numbers; for branded products use the brand's published values if you know them.
- name is short and plain, the way the person would search for it later ("Cadbury Flake", "Dal tadka", "Paneer tikka").
- note is one short sentence on the main assumption (portion size, how it was cooked), or empty.
- If there is no food in the text or photo, return no items and say so in note.`;

const IDEAS_SYSTEM = `You suggest what someone can still eat today within what's left of their calorie and macro targets.

- Give 5 ideas. Each must fit: calories at most what's left; carbs and fat no more than a few grams over what's left; protein may go over.
- If a big protein gap remains, lead with high-protein options. If calories allow, include at least one treat or something sweet.
- Prefer foods they already eat and simple things from home or a corner shop, suited to the time of day.
- serving is one realistic portion; kcal, protein, carbs and fat are for that serving.
- why is a few words, e.g. "closes the protein gap" or "sweet fix that fits".`;

async function sdk() {
  const apiKey = getApiKey();
  if (!apiKey) throw new AIError('Add your Claude API key in Settings → AI food logging first.');
  if (!navigator.onLine) throw new AIError('You’re offline. Use quick add or enter it manually.');
  const [{ default: SDK }, { betaJSONSchemaOutputFormat }] = await Promise.all([
    import('@anthropic-ai/sdk'),
    // Explicit .mjs: Vite 5 doesn't resolve the SDK's extensionless helpers/* export.
    import('@anthropic-ai/sdk/helpers/beta/json-schema.mjs'),
  ]);
  const client = new SDK({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 1, timeout: 90_000 });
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

function result<T>(msg: { stop_reason: string | null; parsed_output: T | null }): T {
  if (msg.stop_reason === 'refusal') throw new AIError('Claude couldn’t help with that one. Try describing it differently, or enter it manually.');
  if (!msg.parsed_output) throw new AIError('Claude’s answer came back incomplete. Try again.');
  return msg.parsed_output;
}

const context = (prefs: string) => (prefs ? `\n\nAbout this person's usual diet (use it for guessing recipes and portions): ${prefs}` : '');

/** Foods and macros from a description and/or a photo (base64 JPEG). */
export async function estimateFood(input: { text: string; image?: string }, prefs: string): Promise<{ items: Estimate[]; note: string }> {
  const { SDK, client, format } = await sdk();
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (input.image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: input.image } });
  content.push({ type: 'text', text: input.text.trim() || 'Log the food in this photo.' });
  try {
    const msg = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      // Photos need more judgement on portion size than typed descriptions.
      output_config: { effort: input.image ? 'medium' : 'low', format: format(ESTIMATE_SCHEMA) },
      system: ESTIMATE_SYSTEM + context(prefs),
      messages: [{ role: 'user', content }],
    });
    const out = result(msg);
    return {
      note: out.note,
      items: out.items.map((i) => ({ name: i.name.trim() || 'Food', serving: i.serving.trim() || '1 serving', qty: i.qty > 0 ? i.qty : 1, ...cleanMacros(i) })),
    };
  } catch (e) {
    throw friendly(e, SDK);
  }
}

/** Ideas that fit what's left today, leaning on foods they already log. */
export async function foodIdeas(left: Macros, usual: string[], prefs: string): Promise<Idea[]> {
  const { SDK, client, format } = await sdk();
  const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const text = [
    `It's ${time}. Left today: ${Math.round(left.kcal)} kcal, ${Math.round(left.protein)} g protein, ${Math.round(left.carbs)} g carbs, ${Math.round(left.fat)} g fat.`,
    usual.length ? `Foods they log often: ${usual.join(', ')}.` : '',
  ].join('\n');
  try {
    const msg = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      betas: [FALLBACK_BETA],
      fallbacks: 'default',
      output_config: { effort: 'low', format: format(IDEAS_SCHEMA) },
      system: IDEAS_SYSTEM + context(prefs),
      messages: [{ role: 'user', content: text }],
    });
    return result(msg).ideas.map((i) => ({ name: i.name.trim(), serving: i.serving.trim(), why: i.why.trim(), ...cleanMacros(i) }));
  } catch (e) {
    throw friendly(e, SDK);
  }
}

/** Check a key without spending anything (model lookup is free). */
export async function testKey(): Promise<void> {
  const { SDK, client } = await sdk();
  try {
    await client.models.retrieve(MODEL);
  } catch (e) {
    throw friendly(e, SDK);
  }
}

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

import type Anthropic from '@anthropic-ai/sdk';
import type { betaJSONSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/beta/json-schema.mjs';
import { cleanMacros } from './food';
import type { Macros } from './types';

// The Claude calls themselves, shared by the app (someone's own API key, from
// the phone) and the proxy worker (friend codes, with the owner's key). Pure:
// no DOM, no storage, so it runs in both places.

/**
 * Haiku: food estimates are short structured answers, and at ~1/40th of
 * Opus's price a friend logging all day costs the owner pennies a month.
 */
export const MODEL = 'claude-haiku-5-5';

/**
 * Retry declined requests on another model where the API offers it. Claude
 * Haiku 5.5 has no server-side fallback (the parameter must be left off), so
 * a refusal there just comes back as a friendly error.
 */
const fallback = (model: string) =>
  model.startsWith('claude-haiku') ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const };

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

export interface EstimateInput {
  text: string;
  /** Base64 JPEG. */
  image?: string;
  prefs: string;
}

export interface IdeasInput {
  left: Macros;
  /** Names of foods they log often. */
  usual: string[];
  prefs: string;
  /** Their local time, e.g. "8:40 pm" (the proxy runs in UTC). */
  time: string;
}

type Format = typeof betaJSONSchemaOutputFormat;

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

function result<T>(msg: { stop_reason: string | null; parsed_output: T | null }): T {
  if (msg.stop_reason === 'refusal') throw new AIError('Claude couldn’t help with that one. Try describing it differently, or enter it manually.');
  if (!msg.parsed_output) throw new AIError('Claude’s answer came back incomplete. Try again.');
  return msg.parsed_output;
}

const context = (prefs: string) => (prefs ? `\n\nAbout this person's usual diet (use it for guessing recipes and portions): ${prefs}` : '');

/** Foods and macros from a description and/or a photo. */
export async function estimate(client: Anthropic, format: Format, input: EstimateInput, model = MODEL): Promise<{ items: Estimate[]; note: string }> {
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (input.image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: input.image } });
  content.push({ type: 'text', text: input.text.trim() || 'Log the food in this photo.' });
  const msg = await client.beta.messages.parse({
    model,
    max_tokens: 16000,
    ...fallback(model),
    // Photos need more judgement on portion size than typed descriptions.
    output_config: { effort: input.image ? 'medium' : 'low', format: format(ESTIMATE_SCHEMA) },
    system: ESTIMATE_SYSTEM + context(input.prefs),
    messages: [{ role: 'user', content }],
  });
  const out = result(msg);
  return {
    note: out.note,
    items: out.items.map((i) => ({ name: i.name.trim() || 'Food', serving: i.serving.trim() || '1 serving', qty: i.qty > 0 ? i.qty : 1, ...cleanMacros(i) })),
  };
}

/** Ideas that fit what's left today, leaning on foods they already log. */
export async function ideas(client: Anthropic, format: Format, input: IdeasInput, model = MODEL): Promise<Idea[]> {
  const { left, usual, time } = input;
  const text = [
    `It's ${time}. Left today: ${Math.round(left.kcal)} kcal, ${Math.round(left.protein)} g protein, ${Math.round(left.carbs)} g carbs, ${Math.round(left.fat)} g fat.`,
    usual.length ? `Foods they log often: ${usual.join(', ')}.` : '',
  ].join('\n');
  const msg = await client.beta.messages.parse({
    model,
    max_tokens: 16000,
    ...fallback(model),
    output_config: { effort: 'low', format: format(IDEAS_SCHEMA) },
    system: IDEAS_SYSTEM + context(input.prefs),
    messages: [{ role: 'user', content: text }],
  });
  return result(msg).ideas.map((i) => ({ name: i.name.trim(), serving: i.serving.trim(), why: i.why.trim(), ...cleanMacros(i) }));
}

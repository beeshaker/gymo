# Gymo AI proxy

A Cloudflare Worker that lets friends use Gymo's AI food logging without their
own Claude API key. It holds your Anthropic key and only runs the app's two
food calls (estimate a meal, suggest what fits), with the model and prompts
fixed here — so a friend code can log food and nothing else.

- **Friend codes**: one per friend, stored in Workers KV; revoke any time.
- **Daily cap**: 40 AI calls per code per day (`DAILY_LIMIT` in `wrangler.jsonc`).
- **Browsers**: only the origins in `ALLOWED_ORIGINS` (the GitHub Pages app and localhost).
- Shares `src/ai-core.ts` and the Anthropic SDK with the app, so run `npm install` at the repo root first.
- **Model**: Claude Haiku 5.5 (`MODEL` in `src/ai-core.ts`) — about 3 s per estimate and a
  fraction of a cent. To try another model on the live Worker:
  `npx wrangler deploy --var MODEL:claude-opus-5-5`; a plain `npm run deploy` goes back.

## Set up (once) — already done

Live at **https://gymo-ai.gymo-ai-proxy.workers.dev** on the personal Cloudflare
account. The `personal` Wrangler profile is bound to this folder, so every
command here uses that account while other folders keep the default login.

```sh
cd proxy
npm install
npx wrangler auth create personal --browser=false     # open the link in a private window
npx wrangler auth activate personal .
npx wrangler kv namespace create gymo-ai --binding GYMO --update-config
npx wrangler deploy
npx wrangler secret put ANTHROPIC_API_KEY             # a dedicated key with a spend limit is safest
gh variable set AI_PROXY_URL --body https://gymo-ai.gymo-ai-proxy.workers.dev
```

The app reads `AI_PROXY_URL` at build time (Pages workflow). After changing
the Worker, `npm run deploy` here; the app doesn't need redeploying.

## Friend codes

```sh
npm run code:add -- Raj        # prints Raj's code and an invite link
npm run code:list
npm run code:revoke -- raj-k3f9x2m7qp
```

Send the invite link; it switches AI on when opened. On iPhone, a Home Screen
app has its own storage, so friends add Gymo to the Home Screen first and type
the code in **Settings → AI food logging**.

## Logs and tests

```sh
npm run logs      # live: which friend, which call, today's count (never what they ate)
```

Tests run with the app's: `npm test` at the repo root (`proxy/src/worker.test.ts`).

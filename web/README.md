# Ethrayi Web

Ethrayi as a web app. Each person signs in with their own ChatGPT; their ChatGPT reads the bill
photo and does the split. No API key — splits count toward the user's ChatGPT Plus/Pro plan.

Cloudflare Workers (Hono) + D1, React SPA served as static assets from the same Worker.

## How a split works

1. Pick who's at the table (saved people, groups, or add someone).
2. Say who had what — tap several people for shared dishes. Anything left out, ChatGPT still reads off the bill and reports as unassigned.
3. Optional note ("drinks split equally").
4. Photo of the bill → **Split with ChatGPT**.

The Worker sends the photo, the table and strict instructions (`src/worker/splitPrompt.ts`) to the
user's ChatGPT and asks for one JSON format, in integer paise. ChatGPT does the arithmetic. The app
then checks the answer adds up to the paisa (`src/shared/splitResult.ts → validateSplit`); if it
doesn't, it says so on screen instead of showing silently wrong numbers. "Ask again" sends the
previous answer plus the user's correction. Saved splits are read-only.

## Run locally

```bash
cd web
npm install
cp .dev.vars.example .dev.vars          # then: TOKEN_KEY=$(openssl rand -base64 32)
npm run db:migrate:local
npm run dev                              # http://127.0.0.1:1455
```

Open **http://127.0.0.1:1455** (not `localhost` — the sign-in redirect is the 127.0.0.1 loopback).
Sign in works exactly like Perfy: dynamic registration, nothing to configure.

## Verify a change

```bash
npm run typecheck && npm test && npm run build
```

## Deploy (Cloudflare)

```bash
npx wrangler login
npx wrangler d1 create ethrayi                  # paste the database_id into wrangler.jsonc
npm run db:migrate:remote
openssl rand -base64 32 | npx wrangler secret put TOKEN_KEY
npm run deploy
```

### Before friends can sign in on the hosted site

OpenAI's plan-usage sign-in is open to open-source and locally run apps; a **hosted** app needs a
client ID from OpenAI. Submit the interest form at
https://openai.com/form/sign-in-with-chatgpt-interest/ with the redirect URI
`https://<your-worker-domain>/auth/callback`. When OpenAI issues the client ID, set it in
`wrangler.jsonc → vars.CHATGPT_CLIENT_ID` and redeploy. No code changes.

Until then the deployed site will reach OpenAI's sign-in page but OpenAI will refuse the redirect;
running locally (above) keeps working.

## Layout

```
src/worker/   index.ts (routes) · auth.ts (Sign in with ChatGPT, port of Perfy's ChatGPTAuth.swift)
              chatgpt.ts (Responses API on the plan route, port of Perfy's ChatGPTClient.swift)
              splitPrompt.ts (instructions + JSON schema) · api.ts (people, groups, splits) · crypto.ts
src/shared/   money.ts (Int paise, port of Money.swift) · splitResult.ts (format + validator)
              meal.ts · shareText.ts · types.ts
src/app/      React SPA: screens/, components/, theme.css (AppTheme tokens, till-roll look)
migrations/   D1 schema
tests/        Vitest
```

ChatGPT tokens are stored in D1 encrypted with `TOKEN_KEY` (AES-GCM) and never sent to the
browser; the browser holds only an httpOnly session cookie. Bill photos are never stored.

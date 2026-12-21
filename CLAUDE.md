# Working on Ethrayi

**The product is now the web app in `web/`** (Cloudflare Workers + D1 + React). The native iOS app
below is frozen: it still builds, but gets no new work unless Amjad asks. See `web/README.md`.

## Web app (`web/`)

Live at https://ethrayi.amjadk.workers.dev (`npm run deploy`; D1 `ethrayi`, migrations via
`npm run db:migrate:remote`). Stack: Cloudflare Workers (Hono) + D1 + Workers AI, React + Vite + Motion,
Phosphor icons. Stack stays as is: it already gives full creative control.

```bash
cd web && npm run typecheck && npm test && npm run build   # verify a change
npm run dev                                                # http://127.0.0.1:1455 — use 127.0.0.1, not localhost
```

**How to check UI work:** run `npm run dev`, open the browser pane at 127.0.0.1:1455 with the mobile
viewport (light and dark), and sign in by seeding a local test account (insert a `users` row with any
`access_token`, a `sessions` row, set the `ethrayi_session` cookie; `kind='gemini'`). Clean up the rows,
browser storage and the dev server afterwards. Animations pause in a hidden pane. Sounds, haptics,
camera and mic can only be checked on Amjad's phone, so say so.

### Accounts, storage, AI
- **Sign-in is an API key** (`/auth/apikey`; afterwards Face ID, see below): Gemini (default, free), OpenAI, Claude, OpenRouter,
  auto-detected from the key prefix and checked with the provider. Account id = hash of the key; the key
  is sealed in `users.access_token`. No ChatGPT sign-in button (removed 2026-10-27 at Amjad's request): it
  only worked on 127.0.0.1 because OpenAI's dynamic registration requires a loopback redirect, and a
  hosted domain needs an OpenAI-issued client ID (`CHATGPT_CLIENT_ID`). The OAuth code (`auth.ts`, port of
  Perfy's `ChatGPTAuth.swift`; plan route: Responses API, `store:false`, `stream:true`, prompt in
  `instructions`, no temperature) stays for when OpenAI approves the client ID. Amjad asked twice for a
  bypass of that gate; it was declined (it can't work on a phone anyway: 127.0.0.1 is the phone itself).
- **Face ID sign-in** (passkeys, 2026-11-10, Amjad's pick over Google/email: no setup, works on
  workers.dev): Account › Face ID sign-in registers one; the welcome screen's "Sign in with Face ID"
  finds the account, whose key is already sealed in D1 (`worker/passkeys.ts`, `@simplewebauthn`,
  table `passkeys`, challenge in a sealed cookie). WebAuthn refuses IP hosts, so test it on
  `localhost:1455`, not 127.0.0.1. Sessions slide (180 days, renewed daily on use): Amjad's logout
  was the old fixed 30-day session (signed in Oct 9, expired Nov 8; his key was never wiped). Sign-out
  of an API-key account ends only this phone's session and keeps the key, and a provider 401/403 no
  longer wipes the key and every session.
- **Home Screen app updates itself** (`main.tsx`): back in the app after a minute away, it compares the
  live build's script with the running one and reloads (never mid-recording). Suspected cause of voice
  still failing after the Oct 31 fix ("can't record here" only came from the old code); unconfirmed.
  Account shows `Version <build time>` so a phone test can name its build.
- **Owner vs everyone else** (2026-10-26): only `OWNER_ACCOUNTS` (wrangler var, Amjad's account id) keeps
  people/groups/history in D1 and gets Whisper + the backup reader. Everyone else's data lives on their
  phone (`app/localdb.ts`, IndexedDB per account; `store.tsx` switches on `me.storage`); the server
  refuses `/api/people|groups|splits` for them (403). Account › Export / Restore backup
  (`shared/backup.ts`, merge by id). If Amjad changes his key, his account id changes: add the new id to
  `OWNER_ACCOUNTS` and move his rows.
- **Providers** (`worker/providers.ts`, `app/providers.ts`): Gemini `gemini-3.5-flash-lite` (Amjad's pick
  for speed), Claude via the official `@anthropic-ai/sdk` (default `claude-opus-5-5`, low effort,
  structured output, refusal fallback where supported), OpenRouter (`google/gemini-3.5-flash-lite`),
  OpenAI (first available of `OPENAI_MODELS`). Model editable in Account. No limits added on others' keys.
- **The AI only reads the bill and maps orders to lines** (`/api/scan`, `/api/match`, `scanPrompt.ts`).
  The split is `shared/billCalculator.ts` (port of `BillCalculator.swift`), so totals update instantly.
- **Reading never depends on one service:** for the owner, a failed read retries on Workers AI Llama 4
  Scout (`backup.ts`, ~70 neurons a bill). `shared/repair.ts` proves every reading with arithmetic.
  Unreadable-now bills go to the IndexedDB queue (`pending.tsx`) and are read on reconnect ("Waiting to be
  read" on Home). `public/sw.js` = offline shell (bump `CACHE` when precached files change).
- **Money** is integer paise end to end; `formatPaise` never divides into a float. Charges are rounded
  **cumulatively** in `billCalculator` (rounding each charge separately gave equal food ₹130.01 vs ₹129.99).
- **Voice orders** ("Say the orders", modelled on Amjad's Oyal app): the phone records 16 kHz WAV
  (`recorder.ts`), app-level so a tap can start it (`voiceInput.tsx`). Owner → Whisper
  (`whisper-large-v3-turbo`, names + dishes as `initial_prompt`); Gemini/OpenRouter hear the audio
  directly; OpenAI transcribes first (`gpt-4o-mini-transcribe`); Claude uses the phone's dictation
  (`dictation.ts`). Names matched in `shared/voice.ts` by spelling and sound (Najeem = Najim); unclear ones
  marked "Check"; unknown names become new people. Preview sheet (`VoiceOrders.tsx`), then scan or recap;
  on the bill screen (mic beside Finish) it's "Add to the bill", which re-runs matching. The preview's
  buttons sit in the `Sheet` `footer` prop (pinned, outside the scroll). The recorder keeps the mic
  open 45 s after a recording and reuses it (iPhone Home Screen apps failed on a second request, which
  made voice work once per launch); a failed start is state `failed` (retryable, shows the error name),
  never the sticky `unsupported`. A hidden browser pane can't test recording (timers pause).
  **Audio session** (2026-11-11): `sound.ts` sets `navigator.audioSession.type = "ambient"` for the
  silent switch, and an ambient session can't record, so voice failed after using the app a while
  (once the 45 s kept-open mic had closed). `setMicInUse()` switches to "play-and-record" while the
  mic (recorder or dictation) is open and back to ambient after; sounds don't touch it meanwhile.
  "Didn't catch anything" now shows size, new/reused mic and track state.
- **Ethrayi inside ChatGPT** (`worker/mcp.ts`, `mcpWidget.ts`): stateless MCP server at `/mcp`, added in
  ChatGPT (Developer mode → Plugins → Add custom MCP server, "No authentication"). Runs on the user's own
  ChatGPT plan; `split_bill` computes with `billCalculator`, `show_split` renders the receipt card.
  Changing tool names/schemas needs **Refresh** in ChatGPT; changing the card's HTML needs a new
  `WIDGET_URI` version. It has no access to saved people (that needs OAuth on the MCP server; deferred).
- **Never mention ChatGPT/GPT in the app UI.** Copy says "Scan Bill", "Reading the bill", "Finish split".

### Design (full revamp 2026-10-26, Amjad's fintech/wallet mood board)
- **Design system** in `src/app/styles/`: `tokens.css` is the ONLY place raw values live (brand gradient
  raspberry → coral → amber, neutrals, tile tones, `--sp-*` 4px scale, `--r-*`, `--fs-*`, `--sh-*`,
  motion); `base.css` (type + layout utilities: `stack-*`, `row-flex`, `mt-*`…), `components.css`,
  `screens.css`. Markup uses utilities, never one-off inline styles; inline `style` only for live data
  (avatar size/colour, progress widths, physics). Font: Satoshi (Fontshare link in index.html).
  Light and dark follow the phone. Earlier palettes (lime, olive/beige, persimmon "Ember") were rejected
  or superseded.
- **Class collisions bite:** generic names already exist (`.row.action`, `.group`, people-row `.person`).
  Quick actions are `.qa`; people-row styles are scoped `.people-row .person`. Check before naming.
- **Readability:** avatar `PALETTE` (ui.tsx) is ≥ 4.5:1 against white text; keep it that way.
- **Avatars are clay faces, not initials** (2026-10-27): `Avatar` = the pile's clay ball + `ClayFace` +
  `ClayTrim` (sprout, bow, crown… SVG), all picked from the name hash in `ui.tsx`, so a person looks the
  same in the pile, lists, splits and the Home account button.
- **iOS feel:** inset grouped lists, sheets that drag to dismiss, large titles with no top bar (the title
  showed twice otherwise; buttons sit in a row above it), Phosphor icons only, installable PWA.
  Every field ≥ 16px and `maximum-scale=1` (iOS zooms into smaller fields); all controls
  `appearance: none` (iOS 26 draws its own blue buttons otherwise). Nothing scrolls sideways.
- **Home:** greeting + gradient "this month" card (`.wallet`; `gl/AmbientGlow.tsx` = faint moving white
  dots, kept subtle at Amjad's request) with streak badge and level pill → Awards; quick actions (Take
  orders, Say orders, Scan bill, Photo); "Next badge" nudge; Recent activity rows (meal tile, venue, your
  share). Account = your clay face. Tab bar: Home, History, raised Scan, People, Awards.
- **Taking orders is the main path:** `people` (PeopleStep) → `order` (OrderStep, one person at a time,
  "their usual", "Same as…", shared dish = one pre-order per sharer) → scan → review → done.
- **Who's eating:** `components/PeoplePit.tsx`, a hand-written circle-physics pile. Friends are clay balls
  with faces chosen from the name (blink, surprised while held), name on a tag; bigger = eat together
  more. Tap → whoosh → flies to a seat. Gravity is straight down: tilt was
  removed 2026-10-27 because iPhone asks for motion on every launch of the Home Screen app. Adding someone new is the always-visible "Add new
  person" field (no "+" circle). The step is sized so the pile ends above the bottom bar.
- **Mic** is a round button beside the bottom action (thumb reach) on Who's eating and the order step.
- **Split screen:** every dish shows everyone as tap-to-toggle avatars; live totals in the bottom bar
  (expands to a breakdown); Dish sheet for uneven shares/prices. Updates go through `store.updateFlow`
  (functional), never `setFlow({...flow})` from a render snapshot (that dropped rapid taps).
  **Never** create "Person 1 / Person 2" placeholders; "You" joins every split automatically.
- **Scanning:** after capture the photo stays on screen under the `ScanCanvas` shader while it reads.
- **Finale** (`components/ReceiptPrinter.tsx`, 2026-11-10; replaced the vending machine, which
  colleagues found slow and boring): a printer feeds out a slip with everyone's share (0.9 s, buzz +
  haptic ticks), it tears off, the printer drops away and a "Split" stamp lands.
- **Summary = one bill** (2026-11-10, Amjad: the three sections repeated names, prices and venue):
  the slip is the whole summary, in History too (already printed there): venue · date · people, each
  share (tap for their dishes and charges), Unclaimed, Food/Taxes/…, Total, "adds up" check. Only the
  Share buttons and new badges sit outside it. No gradient total card or separate receipt. ~1.6 s in all, any tap skips, instant under
  reduced motion. Sounds: printer buzz and tear synthesised in `sound.ts`, `public/sfx/done.mp3` for
  the end. Toggle in Account; follows the silent switch.
- **Gamification** (`shared/achievements.ts`, tested): XP/levels, weekly streak, 12 badges, all derived
  from history (no extra state). Awards screen.
- **Illustrations:** Runway soft-3D clay art in `public/art/*.webp` (welcome, receipt, people, trophy).
  Generate on a pure white, shadowless background, cut out locally (flood fill from the edges), keep
  ~20–30 KB. Runway's own background removal failed on these.
- **WebGL is raw** (no three.js): `gl/glsl.ts` runs one fragment shader, pausing off screen; both shaders
  hold still under reduced motion.

### Where we left off (2026-11-10)
- Done and live: everything above (Face ID sign-in and the self-update deployed 2026-11-10, migration
  0004 applied). 65 tests pass. The Oct 31 voice fix only went live on Nov 1, 20:08 UTC.
- Not yet checked on a real iPhone: the finale's sounds/haptics, voice on non-owner keys (Claude
  dictation in a Home Screen app is unconfirmed), real Claude/OpenAI/OpenRouter keys.
- Waiting on OpenAI: a client ID for hosted ChatGPT sign-in (they said next quarter).
- Deferred by Amjad: saved people in the ChatGPT plugin (needs OAuth on `/mcp`).
- `web/README.md` is out of date; rewrite it when Amjad calls the app production ready.

# The iOS app (frozen)

Native iOS bill splitter. SwiftUI, iOS 18 target, Swift 6 strict concurrency, offline.
Read `README.md` for the money rules and project layout — they are the contract, not suggestions.

## How to verify a change (important)

```bash
# 1. real build — typecheck is NOT enough, it misses Swift 6 concurrency errors
xcodebuild -project Ethrayi.xcodeproj -scheme Ethrayi \
  -destination 'platform=iOS Simulator,id=<udid>' \
  -derivedDataPath build build CODE_SIGNING_ALLOWED=NO

# 2. the core suite — plain text, cheap, and what actually catches parser bugs
./Scripts/run-core-tests.sh
```

Then hand it to Amjad to test on his phone.

**Never** drive the simulator or take screenshots to check UI work. One screenshot walkthrough
costs more tokens than all the code around it, and he can check the same thing on his phone in
seconds. Prefer one combined shell command over many round-trips.

Device build (free Personal Team `YB2A8GM452`, so the app expires after 7 days):

```bash
xcodebuild -project Ethrayi.xcodeproj -scheme Ethrayi \
  -destination 'platform=iOS,id=<device-udid>' \
  -derivedDataPath build-device -allowProvisioningUpdates \
  DEVELOPMENT_TEAM=YB2A8GM452 build
```

QBurst networks block Apple's MobileAsset hosts (`mesu.apple.com`, `gdmf.apple.com`). The iOS
26.5 runtime here was installed from a manually downloaded DMG via `xcodebuild -importPlatform`.

New files under `Ethrayi/` are picked up automatically (file-system-synchronized group) — no
`.pbxproj` edits. `Tests/` and `Scripts/` sit outside the target; **add new core files to
`Scripts/run-core-tests.sh`** or the suite won't link them.

## Design rules that keep getting rediscovered

**Money is always `Int` paise.** No `Double` ever touches a currency value. Distribution goes
through `Allocator` (largest remainder), so shares sum to the amount exactly, for negative
amounts and all-zero weights too. Results must be deterministic: ties break on index, and
nothing may depend on dictionary iteration order.

**The parser proves itself with arithmetic, not with per-printer patches.** This was an explicit
course correction from Amjad: *"this is not a permanent solution... you need to make your
algorithm smarter."* So:
- `solveRow` works out which figure is quantity / rate / amount by trying role permutations and
  keeping the ones where `rate × qty == amount` exactly — it does not assume a column order.
- `reconcile` treats the printed grand total as a **constraint**. OCR decimal slips (CGST ₹7.50
  read as ₹750) are found by enumerating charge scalings by 1/10/100 and accepting only exact
  matches, ranked by fewest repairs.
- When it cannot be made to add up, the failure is made **visible** — a "Not recognised" line for
  the shortfall, `suspectPrintedTotal` set — never silently wrong.
Before reaching for a keyword or a printer-specific branch, ask what arithmetic invariant would
have caught it.

**Row stitching must be deterministic.** `ReceiptLineStitcher` anchors on the *median* baseline
height, not a running average (which drifted and gave different results for the same photo).
`ReceiptDeskew` runs first. Both are CoreImage+Vision only so the macOS harness runs identical code.

**Everything stays editable.** OCR is heuristic by necessity; the user is never locked into an
automatic decision. A finished split, however, is a read-only record.

## UI gotchas already paid for

- `.buttonStyle(.plain)` derives its hit shape from the label — `.contentShape(Rectangle())` must
  go **inside** the label, not outside, or the tap target is dead.
- A `confirmationDialog` with only destructive buttons drops its Cancel. Use `.alert`.
- Receipt text fields need `.autocorrectionDisabled()` and `.textInputAutocapitalization(.never)`
  — autocorrect turned "Coca Cola" into "Cocoa Cola".
- Conditional blocks inside a form re-identify sibling `TextField`s and steal focus. Emit the
  block unconditionally.
- Don't name a type `Tab` or `Section` carelessly — SwiftUI owns `Tab` on iOS 18.
- No white surfaces anywhere: use `AppTheme.canvas` / `paper` / `paperSunken`.

## Brand (iOS app)

From Amjad's logo: lime `#C9CB2B`, cream `#FDF4E6`, ink `#323922`. The aesthetic is a real till
roll — torn edges, perforations, centred header, monospaced figures, leader dots. `AppTheme`
holds the tokens and the `TornEdge` / `Perforation` / `LeaderRow` / `receiptCard()` primitives.

## Not built (discussed, never approved)

Settlement tracking / local ledger, MultipeerConnectivity live claiming (or its web equivalent —
friends claiming items on one shared link), iCloud sync, in-app UPI transfer. (Ethrayi inside ChatGPT
was later built as the `/mcp` plugin.) The UPI deep-link QR mechanism was built and then **removed** at his request — don't
reintroduce it.

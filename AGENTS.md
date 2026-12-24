# plan

2D apartment planner: an OUTLINE, WALLS, furniture, and ROOMS COMPUTED from the walls.
Drag-and-drop furniture, distance guides, openings configured on their wall, a "Circulation"
engine (clearances, paths, score), JSON export/import, shared plan with live sync.

Why it is built this way: `docs/decisions/`. The guarantees, rule by rule: `docs/invariants.md`.
The client module map: `src/README.md`.

## The model: walls only
- `state = {plan, opts, setupDone, model:"v5"}`, `plan = {outline, walls[], openings[], pieces[], cells[]}`,
  everything in apartment centimetres.
- A **cell** (a room) is DERIVED from the subdivision of the outline by the walls. It owns nothing;
  its name and floor survive recomputation through area matching.
- A **wall** is one object shared by the two cells it separates. It goes from `a` to `b` and stays
  there (0012); only the OUTLINE moves an end by itself, to bring it back inside.
- An **opening** belongs to its wall: `{wallId, t0, side}`. A **piece** has apartment coordinates, period.
- **One model is read, no other** (0021). `migrate()` refuses every other shape: the blob is set
  aside verbatim under `room-planner-v4-backup-illisible`, `setupDone` falls back to false so
  nothing is published, and a banner offers it for download. The server does the same
  (`sanitizeState` refuses, `coldLoad` serves raw bytes, only `plan5.replace` applies).

## Architecture
- **The deliverable is ONE file**, `index.html`: CSS + HTML + one inline script, no `<script src>`,
  no CDN, no network beyond its own `/api` and `/ws`. It is BUILT from `src/` by `node build.ts`
  and COMMITTED (Pages serves the root statically). Never edit it by hand (0001).
- `localStorage`: `room-planner-v4` is THE PLAN (the PUT body and the export); `room-planner-opts`
  holds personal settings and never crosses the network in either direction;
  `room-planner-v4-backup-illisible` and `room-planner-v4-conflit` (last 5 versions rejected by a
  409) are rescue copies.

```
index.html        THE DELIVERABLE, produced by build.ts
build.ts          builds index.html · --check · --dev · --out X.html
src/              manifest.json (order of head, CSS, HTML), css/, html/, ts/ (main.ts boots)
functions/        Pages Functions: D1 plan, errors, invitations, WebSocket upgrade
live-worker/      realtime Worker (PlanRoom Durable Object), server validator, its tests, DEPLOY.md
tests/            the barrier; see tests/README.md
docs/             decisions/, invariants.md, collab-etat-de-l-art.md (known collaboration gaps)
```

## Work loop
```
edit src/…
node build.ts            # rebuilds index.html
node tests/all.ts        # THE BARRIER: two tsc passes + six suites, ~30 s, no browser
```
- `node build.ts --check` rewrites nothing and exits 1 if `index.html` no longer matches `src/`.
  Run it before committing: Pages serves the committed file, a stale one deploys silently.
- `src/manifest.json` orders the head, CSS and HTML by hand; `build.ts` rejects an orphan fragment.
  `src/ts/` has no manifest, the import graph is the order.
- The build compacts CSS/HTML and minifies the JS (esbuild, `es2020`); guards fail it on a `url(...)`
  in CSS, whitespace-sensitive HTML in a fragment, or any module outside `src/ts` (0017, 0018).
- Build tools only: `typescript@7.0.2`, `esbuild@0.28.1`. Node runs `.ts` directly.
- The FULL check (gestures, rendering, two devices) is the owner's, by hand in Chrome. No agent
  runs a browser here (0023).

### Rules that cost an afternoon each
- **No new test by default.** The exception is what damages or loses a plan without the screen
  showing it (model, storage, sync, migration). A test red because a screen or a label changed is
  deleted, not repaired.
- **Never author source through a shell heredoc**: escapes do not survive. Heredocs are for data.
- **This repository is PUBLIC.** No real hostname, address, e-mail or apartment, least of all
  disguised as a test fixture. Hosts come from environment variables; docs write `plan.example.com`.
- **Blank startup**: three temporal-dead-zone boot errors so far. After moving modules, open
  `index.html` with an empty `localStorage`: the outline wizard must open with zero JS errors.
  No suite covers this, they all seed storage.
- `core.autocrlf=true`: `M index.html` with no content diff is line endings; `--check` normalizes.

## Deployment
- Cloudflare Pages project `plan-app`, git-connected, branch `main`, no build step. Deploy = `git push`.
  Access-protected (allowed e-mails set in the dashboard): never assume the service is public.
- **Never add `wrangler.toml`** (0002): `DB` (D1) and `ROOM` (Durable Object) are bound on the Pages
  project, and a `wrangler.toml` would become authoritative and drop both. `/ws` would 503 and every
  client fall back to REST while looking fine. `_headers` (CSP, nosniff, no-referrer) is unrelated
  and safe.
- **`HOUSEHOLD_HOSTS`** (Pages project AND `plan-live` Worker): comma-separated hosts Access protects
  (`*.` allowed). Unset = every host is the household door; set it BEFORE adding any hostname.
- **`GUEST_HOST`**: the one host of the guest door, outside Access (0004). Unset = no guest door,
  which is the current state (closed 30/10/2026). Checked only after the household list misses.
- No `wrangler` here for deploys: Cloudflare API calls go through REST with `CLOUDFLARE_API_TOKEN`.
  The realtime Worker: `live-worker/DEPLOY.md`.

## Backend
- D1 `plan`, binding `DB`, table `plans` (`data`, increasing `rev`, `updated_at`, `updated_by`).
- Routes: `/api/plan` GET/PUT, `/api/plans`, `/api/err` (5/h per author), `/api/orphans`, `/ws`,
  and the guest pair `/api/invite`, `/api/invites`. `functions/_middleware.ts` picks the door, AND
  every route refuses an unknown door itself (direct-import tests bypass the middleware). Identity =
  `Cf-Access-Authenticated-User-Email`, fallback the Access JWT payload.
- **`rev` is the lock** (0003): the fallback PUT carries the revision it read; one atomic
  `INSERT … ON CONFLICT DO UPDATE … WHERE rev=?` decides, 409 returns the winning state. A rejected
  version is set aside and offered back, never overwritten. Nothing is PUT before the first read
  succeeded (`bootReconciled`).
- **The sync chip never lies**: `live ✓`, `slow sync`, `not saved`, `offline`, `local`.

## The realtime wire
- `fp` is the content fingerprint and the only identity compared; the Durable Object's `opCount` and
  D1's `rev` are unrelated counters.
- The echo is the acknowledgement (`tag`, `n`): a lost outbound op is re-sent by re-diffing from the
  acknowledged mirror (`gap` message or a 2.5 s guard). A rejected op is undone on screen through
  the ordinary receive path.
- The technical identity is the DEVICE (`tag`), e-mail the human one: one person, several devices.
- An op is a field-by-field diff: every receive path merges present keys, never replaces the entity.
- If the Durable Object `hello` arrives first, the boot REST read is stale: it is not adopted.
- **Bounds belong to the gesture's author**: the receiver recomputes cells but bounds nothing.
- An outline wall cannot be deleted from any path (`v5WallDeleteVerdict`).
- **The app is silent** (0014) unless a gesture had no effect or something unseen happened to your
  work. A refusal is `toast(msg, {geste:true})`, repeated on every attempt.
- **Ctrl+Z undoes only its author's work**: peers' ops are replayed over the snapshot, the undo is
  published as a diff.
- Server bounds live in `live-worker/ops.ts`, the single reference; the client may be stricter,
  never wider. The server bounds the dangerous, the client the reasonable.

## Gestures
- Every gesture is armed through `armGesture(finish[, onUp])` (`src/ts/gestes/sortie.ts`), never its
  own `pointerup`: one exit on up, cancel, lost capture, blur, or an 8 s watchdog. A gesture that
  never ends mutes `save()`.
- The VIEW is not the plan: pan/zoom/fit go through `renderView()`, which persists nothing.
- A full replacement received mid-gesture is queued, never dropped.
- The floor follows the hand (cells rebuilt every frame), but names are matched from a photo of the
  cells taken at gesture start (`modele/photo-cellules.ts`), and an intermediate frame cleans nothing.
- Selecting never writes; a press-release without movement writes nothing, anywhere.
- No grid, magnets only, Alt suspends them all (0011). One path per action (0013). Wall tool and
  lasso (0010). A follower never tilts (0005). Seven toolbar buttons (0015). Detaching from a wall
  restores the rotation (0016).

## Design
Own "warm paper" look (tokens in `src/css`: `#e9eae7` background, `#1f6f78` accent, mono +
tabular-nums for every measurement). No name on wall-mounted objects; on furniture only a CHOSEN
name is written (`isChosenName`, with `LEGACY_TYPE_NAMES`: renaming a catalogue entry without
adding the old label there makes every existing name reappear). Names are always horizontal.

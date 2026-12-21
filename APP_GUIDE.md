# Appcreator Playbook — read before every run

Build/upgrade exactly one app in `apps/<slug>/` per Issue. Never touch `.github/workflows/`, `scripts/`, `gallery/`, `opencode.json`, `APP_GUIDE.md`, or `FREE_APIS.md`. Never commit `node_modules/` or `dist/`. Zero secrets in frontend code; never embed `NVIDIA_API_KEY` or any private key.

## Stacks (pick best fit; Issue labels `vanilla`/`react` override)
1. **vanilla**: zero-build `index.html` + `styles.css` + `app.js` (ES modules).
2. **vite-react-ts**: `package.json`, `vite.config.*` with `base: './'`, `src/...`; CI runs npm install + build into `_site/apps/<slug>/`.

Every app: `app.json` with `slug,title,description,language,direction,stack,tags,apis,icon,issue_number,updated_at`; optional `manifest.json` (relative `start_url`/`scope`: `./`) for standalone PWA. All paths relative (`./...`), never root-absolute — Pages serves under `/Appcreator/`, apps under `/Appcreator/apps/<slug>/`.

## Library arsenal (install per app only if useful; no root bloat)
- UI/icons: `tailwindcss`, `lucide-react`, `framer-motion`
- 3D/canvas: `three`, `@types/three`, `pixi.js`, `matter-js`, `canvas-confetti`
- Data/maps: `recharts`, `chart.js`, `d3`, `leaflet`, `@types/leaflet`
- Audio: `tone`
- Files/media/utils: `pdf-lib`, `jszip`, `qrcode`, `html2canvas`, `marked`, `dompurify`, `dexie`, `zod`

Prefer bundled packages or self-contained code over brittle CDNs.

## Craft bar
Bold original aesthetics per app (no generic cookie-cutter cards), smooth micro-interactions, real working state/persistence (`localStorage`/`IndexedDB`), zero dead buttons, graceful loading/error states. Hebrew apps `dir="rtl"`, English `dir="ltr"`. Responsive: iPhone Safari 390x844 + desktop 1440x900, safe-area insets, tap targets >=44px, zero horizontal overflow, zero `pageerror`/severe `console.error`.

Live data: use keyless APIs from `FREE_APIS.md` only, always with graceful error handling + sample/offline fallback. Never upload user files to a server.

Before finishing: `python scripts/build_site.py && python scripts/qa_app.py --slug <slug>`
ONCE, fix real failures, re-run at most once more, then finish either way.

## Speed rules (every run is timed; wasted turns = failed builds)
- **New vite-react-ts app: copy the template, never scaffold from scratch.**
  `cp -r templates/vite-react-ts apps/<slug>` then replace `APP_SLUG`/`APP_TITLE`,
  add only the extra deps you need (e.g. `three` + `@types/three`), `cd apps/<slug> && npm install`.
  The template tsconfig already has `skipLibCheck` and DOM libs — do not rewrite it,
  do not add `tsconfig.node.json`, do not enable `noUnusedLocals`.
- **Fixing/upgrading an existing app: smallest possible diff.** Read only the files
  named in the Issue or found by grep. Edit lines, never rewrite a whole file unless
  it is under ~80 lines or the Issue asks for a rewrite. Preserve architecture,
  file names, and working features. Do not reformat untouched code.
- Batch independent file writes/edits in one turn. Do not re-read files you just wrote.
- Run `npm run build` once after writing all code, fix ALL reported errors in one
  pass, then rebuild. Never build after every small edit.
- Prefer fewer, larger files over many tiny ones; each file costs turns.
- Keep explanations in your final message to 3 lines max.
- **Anti-loop (learned 2026-12-21, around-me burned 24 min):** if an external
  API returns 4xx/5xx or times out, that is NOT your bug. Keep the
  fallback/sample data and finish — do not debug mirrors, encodings, or
  origins, do not write probe scripts, max 3 live-API probes total, max 2
  self-QA runs. Repeated probing rate-limits you and the run gets killed.
  QA ignores external-API network errors; only local assets/pageerrors count.
- Your OpenCode run is hard-capped (25 min build, 7 min repair). Write the
  code first, verify once, finish. A finished imperfect app beats a killed
  perfect investigation.

## 3D side-view camera sanity (learned the hard way)
World units are meters. For a side view the camera sits on +Z looking at the subject:
`camera.position.set(subject.x + lead, subject.y + h, dist)` and
`camera.lookAt(subject.x + lead, subject.y + h2, 0)` — the lookAt X must be within
~2m of the camera X, never tens of meters ahead (that tilts the whole world diagonal
and pushes the subject off-screen). Choose `dist` so the subject is clearly visible:
dist ≈ visibleWidth / (2 * tan(fov/2) * aspect). Verify numerically before finishing:
subject must project near screen center.

## Polyfork 3D assets (ONLY when the Issue has the `3d` label)
Without the `3d` label: no three.js, no Polyfork, no 3D — keep the app 2D/light.
The workflow also disables the Polyfork MCP server unless the label is present.
Polyfork (polyfork.dev) is connected as an MCP server named `polyfork` in opencode.json:
thousands of free low-poly 3D models (vehicles, characters, buildings, trees, props),
real-world scale, built for three.js. Prefer a ready Polyfork model over hand-building
meshes from boxes when the Issue needs recognizable 3D objects — it is faster and looks better.
- Use the polyfork MCP tools to search and get asset details/URLs. No API key needed for free models.
- Load models at runtime from their Polyfork CDN URLs (GLB via three.js GLTFLoader, or the
  ES module) with graceful fallback if the CDN fails. Do NOT commit downloaded model files
  into the repo (license forbids redistribution of the files).
- Free models are CC BY 4.0: add a small credit line in the app (footer/about): "3D models: Polyfork (polyfork.dev)".
- Never use any purchase/buy tool. Free tier only.
- Keep total model count and triangle budget sane for iPhone Safari; reuse geometries/materials.

## Canvas / virtual-resolution rules (learned the hard way)
- If you draw in a fixed virtual space (e.g. 960x540), you MUST scale the context:
  `ctx.setTransform(dpr*cssW/VW, 0, 0, dpr*cssH/VH, 0, 0)`. Resizing the canvas
  element without scaling the transform crops the scene to the top-left corner —
  the subject ends up off-canvas and only sky/background shows. This shipped twice.
- Canvas fills the full viewport in BOTH portrait (390x844) and landscape
  (844x390). No letterboxed strip. Prefer a dynamic virtual height
  (VH = VW * h / w) over fixed 16:9 in portrait.
- A start menu must be VISIBLE on load if the app starts in a menu state
  (never ship a `hidden` start screen). QA clicks start and screenshots the
  RUNNING app in both orientations; a blank/sky-only screenshot fails QA.
- Rotate prompts must never block play; the scene stays visible and playable
  in portrait.

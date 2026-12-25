# AGENTS.local

Project rules for this DSH plugin bundle.
This file supplements [AGENTS.md](AGENTS.md) and takes precedence where the two conflict.
Inside `default-workspace`, shared plugin development, UI, Atlas, and release rules live
in the workspace root's `AGENTS.local.md` and `.agents/skills/`; keep only rules specific to this bundle here.

## Documentation and locales

- Keep `README.md` (English) and `README.zh.md` (Chinese) for users; read [DESIGN.md](DESIGN.md)
  before changing product behavior, and index implementation notes and verification records
  in [docs/README.md](docs/README.md).
- Maintain all eight locales (`en`, `zh`, `ja`, `de`, `es`, `fr`, `pt`, `ru`) together
  across `locale/*.json` and runtime labels.
- Keep the plugin page to a short `meta.description` plus one image and a guide link in `docs/DETAIL.md` (English)
  and `docs/DETAIL.zh.md` (Chinese); other locales fall back to English.

## Structure and boundaries

- Keep this bundle independently installable and toggleable,
  using supported DSH plugin APIs only (do not modify DSH or patch its internals).
  Keep the factory side-effect-free and release resources in `apply` via `ctx.effect` or `ctx.on`.
- Keep Host lifecycle code in `src/host/`, portable editor code in `src/panel/`,
  and system integration in `native/<platform>/`.
  The helper owns the destination.
  Keep application identity, selection and surrounding draft out of Host IPC.
  Write only through the original writable selection after rechecking focus.
  The one exception is insertion without a detected text field (`compatInsert`),
  defined in [DESIGN.md](DESIGN.md), which can only recheck the window.
  It is on by default and users can turn it off.
  Select it by what the window exposes rather than by application name.
  Never simulate a send key or retry an uncertain write.
  Allow only the requested recording or refinement passage to reach the configured service.
  Keep content, recordings and service diagnostics out of logs.
  `index.js`, `bin/`, and compiled `scripts/*.mjs` are build outputs ignored by Git.

## Build, check, and format

- Run `pnpm install` once to create `pnpm-lock.yaml`, then `pnpm install --frozen-lockfile` on checkout.
  Run `npm test`, `npm run check`, and `npm pack --dry-run --json` to verify.
- Format edited Markdown with `docs/scripts/reflow md <path>`, and run `prek install` once
  after cloning, because Git does not copy hooks (in the DSH sandbox,
  commit with `PREK_HOME="${TMPDIR:?}/prek-dsh" git commit -m "..."`).

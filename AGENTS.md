# Agent Guidelines

Bundle-specific rules for `@miorin/dsh-desktop-input`, supplementing the enclosing workspace `AGENTS.md`,
`AGENTS.local.md`, `plugins/AGENTS.md`, and `.agents/skills/`.

## Documentation and locales

- Read [DESIGN.md](DESIGN.md) before changing product behavior, and index implementation notes
  and verification records in [docs/README.md](docs/README.md).

## Structure and boundaries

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

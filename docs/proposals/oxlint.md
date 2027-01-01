# Opt-in Pilot: Oxlint

This PR is an independent, **opt-in** pilot for **Oxlint** against `dev` (split from #141 as requested in #125 and #141).

- **No CI changes.** `.github/workflows/ci.yml` is untouched while Oxlint is evaluated.
- **No Vitest files or test changes.** Existing `node --test` scripts and tests are untouched.
- **No bulk edits to `src/`.** Pre-existing baseline rules are temporarily set to `"warn"` while new violations of other correctness rules remain errors.

## Example finding on current `dev`

Running Oxlint with `oxc/const-comparisons` and `getter-return` promoted to errors flags two concrete issues on `origin/dev`:

1. **Redundant condition — `src/survey/slices.js:36` (`oxc/const-comparisons`):**
   ```js
   x > 0 && y < 1.11 && x > 0.31 && arm && !name.startsWith('thumb'),
   ```
   When `x > 0.31` is `true`, `x > 0` is always `true`, so the left-hand check has no effect.

2. **Implicit `undefined` return in getter — `src/automation/session.js:389` (`eslint(getter-return)`):**
   ```js
   get scanSignal(){
     if(active?.paired&&active.access==='control'&&active.capture&&active.files)return active.scans.signal
   },
   ```
   When pairing/permissions are inactive, the getter falls off the end instead of explicitly returning `undefined` (or `null`).

Reproduce either check directly with:

```sh
npx oxlint -D oxc/const-comparisons -D getter-return src/survey/slices.js src/automation/session.js
```

## Baseline on `dev` at `c7f6d91b`

The opt-in run checked **2,884 files** with **96 rules** and reported **387 warnings and 0 errors**. I used Oxlint 1.99.0 and Node 24.3.0 on macOS.

```sh
npm run lint -- --quiet -f default --threads=1
```

The earlier `no-cond-assign` findings were fixed separately. #229 and #261 are on `dev`, along with the imported hair binding fix in `ff5a7480`. This pilot leaves application code and CI unchanged.

The Vitest pilot, `npm run licenses:check` and `npm run packages:audit -- --source-only` also passed. Development dependencies stay outside the web dependency notices.

## Scope & configuration

- **`.oxlintrc.json`:** Correctness-first config (`categories.correctness: "error"`, `env`: `browser`, `es2022`, `node`). Ignores `dist/**`, `output/**`, `node_modules/**`, and the generated Emscripten solver bundles `public/hair-solver/mesh_to_groom.js` and `public/hair-solver/mesh_to_groom_64.js`.
- **`package.json` / `package-lock.json`:** Adds `oxlint` (`^1.99.0`) as a `devDependency` and two opt-in scripts:
  - `npm run lint` — run Oxlint across the repo.
  - `npm run lint:fix` — apply safe autofixes locally.

## Follow-up (if adopted)

1. Decide which warnings to fix and promote back to `"error"` (starting with `oxc/const-comparisons`, `getter-return`, and `no-sparse-arrays`).
2. Add `npm run lint -- --quiet` to `.github/workflows/ci.yml` in a separate PR.

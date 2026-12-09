# Epicurrents builder

This repository is the **builder** for [Epicurrents](https://github.com/epicurrents) — a browser-based viewer for biomedical signal and imaging data (EEG, EMG, nerve conduction studies, DICOM, PDF, tabular data and more), built as a set of independently versioned `@epicurrents/*` packages. The builder assembles those packages into an *edition*: a ready-to-run application bundling exactly the modalities and readers you choose.

You do not edit signal-processing or UI code here — that lives in each package's own repository. The builder is the orchestration layer: a small set of Node.js scripts plus an npm workspace that clone the packages, build them in dependency order, and bundle a chosen edition into an embeddable library and a self-contained standalone app. Releases are editions, tagged `<edition>-v<major>.<minor>.<patch>` (`eeg-v1.2.3`, `full-v1.4.0`, …).

For end-user and API documentation, see the [Epicurrents documentation site](https://docs.epicurrents.io). This README covers building editions from source.

## What this repository contains

Only the orchestration lives in this repository. The actual packages are cloned into subdirectories (which are git-ignored) by the setup script:

```
builder/
  scripts/            build / install / clone / copy / update / profile / manifest helpers
  setup/              config-driven consumer setup — the edition build entry
  profiles/           edition definitions (package subset + SETUP); profiles/local/ is git-ignored
  vite.config.lib.ts  per-edition library build
  .github/workflows/  the release workflow
  package.json        npm workspace definition + build commands
  README.md           this file
  AGENTS.md           architecture and conventions for AI coding assistants
  ROADMAP.md          planned and deferred work
  LICENSE             Apache License 2.0
  epicurrents/        cloned @epicurrents/* packages (git-ignored)
  interface/          cloned Vue 3 interface application (git-ignored)
  util/               cloned standalone utility packages (git-ignored)
```

After a successful setup the `epicurrents/`, `interface/` and `util/` directories are populated with independent git checkouts. Because they are git-ignored, this repository stays small and only tracks the tooling that assembles them.

## Architecture in brief

Epicurrents is a pseudo-monorepo: each package is an independently versioned repository under the `@epicurrents` scope, cloned and built by the setup script and included in an edition only if that edition needs it.

| Layer | Packages | Role |
|---|---|---|
| **Core** | `core` | Shared runtime, base classes, state manager, worker infrastructure. Everything depends on it. |
| **File readers** | `edf-reader`, `dicom-reader`, `csv-reader`, `wav-reader`, `htm-reader`, `pdf-reader` | Parse a specific file format into a structured signal/document representation, each in its own web worker. |
| **Study modules** | `eeg-module`, `acc-module`, `emg-module`, `ncs-module`, `doc-module`, `tab-module` | Add display and interaction for one modality (Vue components, actions, settings). |
| **Services** | `pyodide-service`, `onnx-service` | Optional capabilities in a separate worker — Python (scipy/MNE) analysis, ONNX inference. |
| **Interface** | `interface` | The Vue 3 application the builder mounts the chosen modules into. |
| **Utilities** | `asymmetric-io-mutex`, `scoped-event-bus`, `scoped-event-log` | Standalone helpers with no dependency on the core runtime, published unscoped. |

The registry in `scripts/env.mjs` also lists packages marked `public: false` — readers and modules whose repositories are not published. They are skipped by the default setup and may only be named by a local profile; see [Public and local editions](#defining-an-edition).

A more detailed package catalogue is in the [library structure](https://docs.epicurrents.io) documentation.

## Prerequisites

- **Node.js** 22.12 or newer (Active LTS) and **npm** 11 or newer. Required by Vite 7 (`engines: ^20.19.0 || >=22.12.0`) and by the build scripts' use of `import.meta.dirname` (Node 20.11+). Older Node fails in confusing ways — an undefined `rootDir` rather than a clear version error — so the root `package.json` pins `engines.node` to `>=22.12.0`.
- **git** with access to the package repositories.
- A modern **Chromium-based browser** to run the viewer (the interface requires Chromium APIs).

## Quick start

```bash
git clone https://github.com/epicurrents/builder.git && cd builder
npm run setup                          # clone + build every public package
npm run build:edition -- --profile eeg # build the EEG edition → dist/eeg/
```

`npm run setup` clones each package, installs its dependencies, strips duplicated shared packages (see [Why cleaning matters](#why-cleaning-matters)), builds it in dependency order, and finally links everything into the workspace. To work on the viewer with a live dev server instead, use `npm run start` — it copies the worker bundles into the interface and launches Vite.

## Building an edition

An *edition* is a named selection of packages — the modalities and readers a build bundles — defined by a profile in `profiles/`. Build one with either form:

```bash
npm run build:edition -- --profile eeg   # → dist/eeg/
EPI_PROFILE=eeg npm run build:edition    # equivalent
```

This produces, under `dist/<edition>/`, a trimmed embeddable **library** (`epicurrents-lib.*`, for mounting into a host page) plus an `index.html` that makes the same directory servable as a **standalone** viewer. Only the chosen edition's packages are bundled; the rest are trimmed out.

The directory is everything the viewer needs. Workers are inlined into the library and constructed from `blob:` URLs, so nothing has to be served alongside it — but a host whose content security policy forbids `blob:` workers has to serve each package's standalone worker bundle and register it (see the package's own notes, e.g. `epicurrents/core/AGENTS.md`).

<a name="defining-an-edition"></a>

**Defining an edition.** Copy a profile in `profiles/` (`eeg`, `full`, …) and edit its package list. Keep it in `profiles/` if it uses only public packages, or in the git-ignored `profiles/local/` if it pulls a non-public one — a public profile that names a package marked `public: false` refuses to load. See [profiles/README.md](profiles/README.md) for the full format.

A profile also names the modalities its edition registers (`setup.activeModules`). List them explicitly: an empty list means "every registrar in `setup/`", and some registrars compose non-public packages, so it only builds in a tree that has them all.

**Reproducible releases.** `scripts/manifest.mjs` records each package's exact commit for an edition, and `npm run setup -- --manifest <file>` rebuilds from those pins — no npm version bumps needed. Tagging `<edition>-v<major>.<minor>.<patch>` on `main` triggers the release workflow, which builds the (public) edition and attaches it plus its manifest to a GitHub release.

The manifest pins *sources*; the committed root `package-lock.json` pins the dependency graph, and the manifest records the builder commit the lock came from. The release workflow installs with `npm ci` so it cannot resolve anything the lock does not already name. Reproducing from a manifest alone is close but not guaranteed byte for byte, because the selection is wider than the manifest and leaves the packages it does not name at a branch head.

**Before tagging**, two steps, in this order:

1. `npm run release:check`. It refuses unless the builder and every public package are checked out from the repository the workflow clones, are on their release branch, hold no uncommitted change and are level with their remote, and the lock describes the public workspace. When it names the lock, `npm run lock:public` rewrites it from the public packages' manifests alone, in a temporary directory, so it works in a maintainer's tree that also carries private packages; commit and push the result. `lock:public` refuses a lock that nests a registry copy of a workspace package, which means a package declares a range its checked-out sibling does not satisfy.
2. A dry run of the release workflow, from `main`: `gh workflow run release.yml -f edition=<name>`, or *Run workflow* on the Actions page. It clones, installs and builds exactly as a tag would and keeps the edition as a workflow artifact without creating a release. The check in step 1 confirms which commits and which lock a tag builds; only this build, in a tree without the private packages, confirms that they build.

Tag when both pass.

> `npm run build:app` builds the interface's *own* standalone app with every module, rather than a profile-selected edition, for quick demos. Editions are built with `build:edition`.

## Choosing which packages to build

The package registry is defined in **`scripts/env.mjs`** as the exported `packages` map. Each top-level key is a logical group (`util`, `epicurrents`, `interface`) and also the directory the group is cloned into. Edit this map to add, remove, or pin packages; profiles then select from it.

```js
export const packages = new Map([
    ['util', {
        packages: [
            { name: 'scoped-event-log' },
            { name: 'scoped-event-bus' },
            { name: 'asymmetric-io-mutex' },
        ],
        repository: 'https://github.com/sam-19',
    }],
    ['epicurrents', {
        packages: [
            { name: 'core' },                        // must be first
            { name: 'eeg-module' },
            { name: 'edf-reader', branch: 'feat/dev' }, // pin a branch
            // ...
        ],
        repository: 'https://github.com/epicurrents',
    }],
    // ...
])
```

Each package descriptor supports:

| Field | Type | Meaning |
|---|---|---|
| `name` | string (required) | Folder / package name to clone. |
| `branch` | string | Git branch to check out (defaults to `main`). |
| `repository` | string | Override the group's base repository URL for this one package. |
| `prebuild` | string[] | Shell commands run inside the package folder before building it. |
| `rename` | boolean | Rename the cloned folder to the map key (used when the repo name differs). |
| `external` | boolean | The package is not part of the workspace and is installed at the repository root; setup clones it but leaves install and build to you. |
| `public` | boolean | Whether the package is published from a public source (default true). A public profile may not name a `public: false` package, and the default setup skips them, so a fresh clone builds without access to any private repository. Pass `--include-private` to include them in a maintainer's full working tree. |

Ordering matters: `util` packages are built before `epicurrents`, and within `epicurrents`, `core` must come first because every other package depends on it.

### Scoping commands to a group, package, or edition

Every workflow command accepts an optional scope after `--`, and `--profile <name>` restricts it to an edition's packages:

```bash
npm run setup -- util                    # only the util group
npm run setup -- epicurrents/edf-reader  # a single package
npm run setup -- --profile eeg           # only the EEG edition's packages
npm run setup -- --include-private       # every package, including non-public ones
```

The same scoping works for `update`, `instl`, `clean`, `build:asset` and `build:edition`. `--profile=<name>` is accepted everywhere `--profile <name>` is.

## Command reference

| Command | Script | What it does |
|---|---|---|
| `npm run setup` | `scripts/setup.mjs` | Clone (or fetch) each package, check out its branch (or a manifest's pinned commit), install, clean, build, then link them into the workspace. |
| `npm run build:edition` | `scripts/edition.mjs` | Build the active edition (profile) → `dist/<edition>/` (trimmed lib + standalone folder). |
| `npm run build:release` | `scripts/edition.mjs --release` | `build:edition` plus the reproducibility manifest. What the release workflow runs. |
| `npm run instl` | `scripts/install.mjs` | Run `npm install` in each already-cloned package. |
| `npm run clean` | `scripts/clean.mjs` | Remove duplicated shared packages nested inside each package's `node_modules`. |
| `npm run build:asset` | `scripts/build.mjs` | Build already-cloned packages (accepts a scope / `--profile`). |
| `npm run build:assets` | `scripts/build.mjs util interface epicurrents` | Build util, interface and all epicurrents packages. |
| `npm run update` | `scripts/update.mjs` | `git pull` each package and re-check out its pinned branch. |
| `npm run copy:workers` | `scripts/copy.mjs workers` | Copy compiled UMD worker bundles into the interface. |
| `npm run typecheck` | `scripts/typecheck.mjs` | Run `tsc --noEmit` over every library package and print a ✓/✗ summary. |
| `npm run start` | — | Copy workers, then launch the interface Vite dev server. |
| `npm run build:app` | — | Build the interface's own standalone app with every module (quick demos). |
| `npm run build:dev` | — | Full development stack: assets + copy + app. |
| `npm run test` | — | Run every package's test suite (`vitest`). |
| `npm run test:e2e` | `e2e/` | Run the browser tests against a built edition; see [e2e/README.md](e2e/README.md). |

## Why cleaning matters

Every package declares `@epicurrents/core` and the shared utility packages as dependencies. When each package is installed on its own, npm places a private copy of those shared packages inside that package's `node_modules`. If those copies are allowed to remain, the worker bundle and the main-thread code can end up built against **different versions of the same shared code** — which type-checks locally but silently corrupts data at runtime (mismatched buffer layouts, a `Log` object missing methods, and similar).

`npm run clean` deletes the nested `@epicurrents`, `asymmetric-io-mutex`, `scoped-event-bus`, and `scoped-event-log` copies from each package so that every package resolves the single workspace-level version. `setup` performs the same deletions itself, per package, between installing and building it — so a fresh setup needs no separate clean. **Run `npm run clean` any time you install or remove packages inside a package checkout afterwards.**

Releasing one of the shared packages needs the same clean, and a correction before it. Raising a shared package's version leaves every consumer declaring a range that no longer admits it, and below version 1.0 a minor release is enough to do that, because `^0.3.0` stops at `0.4.0`. The next install then nests a registry copy of the superseded version in each consumer, which is the state the clean exists to undo — so bump the consumers' ranges first, or the copies return with the install that follows.

See [AGENTS.md](AGENTS.md) for the full rationale behind the version-compliance rules.

## Type-checking after shared-code changes

After changing anything in `epicurrents/core/` (types, base classes, method signatures), run the full sweep to catch cross-package regressions before building:

```bash
npm run typecheck                   # every library package
npm run typecheck epicurrents/core  # scope to one package
```

`scripts/typecheck.mjs` runs `tsc --noEmit` over every `util/*` and `epicurrents/*` package that is present, prints a ✓/✗ per package, and exits non-zero if any failed — so it reports every regression in one pass and can gate CI.

## Optional: source localisation lead fields

The EEG edition's source-localisation tool needs a pre-computed lead field, and editions ship without one — the tool reports every montage as unavailable until a lead field is served, which is the correct state for a deployment that does not want the feature.

Enabling it is one download and no configuration. Take the `leadfields-*.zip` asset from the release and unpack it inside the edition directory, beside `index.html`:

```bash
unzip leadfields-standard_1020-free-7.5mm.zip -d dist/eeg/
```

That produces `dist/eeg/leadfields/` holding a `manifest.json` and one content-hashed `.bin`. The tool finds them by itself; delete the folder to turn the feature back off.

A page that embeds the edition can serve lead fields from somewhere else by passing its own `leadFieldProvider` in `SETUP.modules.eeg` before the lib loads. A provider given that way is used instead of the bundle, which is only consulted when the page supplies none.

The bundle is a separate asset rather than part of the edition zip because it is close to incompressible — 9.4 MB of float64 that gzip barely touches — and most deployments will not serve it. It also changes on its own schedule: the blob is addressed by a hash of the arrays and the parameters that produced them, so it is regenerated when the head model, the montage, the grid or MNE changes, not when the viewer does.

**Regenerating it** is a platform job, not a builder one, because the forward solution needs MNE: `manage.py generate_static_leadfields` in an Epicurrents platform checkout writes the pair into `frontend/vendor/leadfields/`. Zip that folder and attach it to the long-lived lead-field release. Keep the orientation free (three components per source, the generator's default): a fixed-orientation field constrains every dipole to point radially outward from the sphere centre, so a tangential source cannot be represented and comes back as a displaced position instead.

## Notes and tips

- For local Pyodide testing, the interface's `SETUP.pyodideAssetPath` must point at a hosted static path — serving the WASM files over `file://` will not work.
- If you change `workerPaths` in `scripts/env.mjs`, make sure the referenced `umd/` folders exist in the built packages so the copy step succeeds.
- The `scripts/` directory has its own [README](scripts/README.md) with per-script detail.

## Intended use

The applications created using this tool are intended for scientific and educational use. They are not medical devices and may not be used for medical diagnostics or other clinical decision making.

## License

Licensed under the Apache License 2.0 — see [LICENSE](LICENSE).

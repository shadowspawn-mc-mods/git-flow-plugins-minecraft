# git-flow plugins for Minecraft

[git-flow](https://github.com/cpdevtools/git-flow) plugins for releasing Minecraft mods.

Packages live under `packages/`.

## Developing

```sh
pnpm install
pnpm build
pnpm test
```

| Script           | What it does                                                       |
| ---------------- | ------------------------------------------------------------------ |
| `pnpm build`     | Build all packages                                                 |
| `pnpm test`      | Test all packages                                                  |
| `pnpm typecheck` | Typecheck all packages                                             |
| `pnpm lint`      | Lint all packages                                                  |
| `pnpm format`    | syncpack format, prettier, then per-package formatting             |
| `pnpm check`     | Verify dep versions (`.publish/deps.yml`) and syncpack consistency |
| `pnpm fix`       | Fix dep versions and mismatches, remove local tags, format         |

## Releasing

The repo uses git-flow's release flow, set up from
[cpdevtools/git-flow-template](https://github.com/cpdevtools/git-flow-template):

- Pushing a branch opens a `Release from <branch>` draft PR. Merging the one for `main` releases.
- Package versions stay at the `0.0.0-MAIN` placeholder; `.publish/versions.yml` holds the real
  version, and git-flow substitutes it at release time.
- Each package's `release-artifacts.yml` says what it publishes and where;
  `.publish/registries.yml` defines the registries.
- A `.build.*` version (a build of an unmerged release PR) only reaches GitHub Packages.

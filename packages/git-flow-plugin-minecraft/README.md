# @shadowspawn-mc-mods/git-flow-plugin-minecraft

A [git-flow](https://github.com/cpdevtools/git-flow) plugin for releasing Minecraft mods. It adds:

- the `minecraft-mod` artifact type, which attaches the mod jar to the GitHub Release and publishes
  it to Modrinth and CurseForge;
- the `modrinth` and `curseforge` registry types for `.publish/registries.yml`.

It needs git-flow 1.5.0 or later, which lets plugins add registry types.

## Example: a NeoForge mod

A workspace with the mod's Gradle project in `packages/my-mod`.

### 1. Install the plugin

Add it as a devDependency of the workspace root. git-flow finds it by its `git-flow-plugin-*` name.

```sh
pnpm add -D -w @shadowspawn-mc-mods/git-flow-plugin-minecraft
```

### 2. Build the jar

`packages/my-mod/package.json` builds the jar at the release version and lets the plugin pack it:

```json
{
  "name": "@my-org/my-mod",
  "version": "0.0.0-MAIN",
  "private": true,
  "scripts": {
    "github.actions.build": "./gradlew build --no-daemon -Pmod_version=${PROJECT_VERSION}",
    "github.actions.pack": "gitflow pack"
  }
}
```

### 3. Describe the release

`packages/my-mod/release-artifacts.yml`:

```yaml
artifacts:
  - type: minecraft-mod
    name: My Mod # versions are titled "My Mod 1.2.0"
    path: build/libs/my_mod-${PACKAGE_VERSION}.jar
    registries: [modrinth, curseforge]

    minecraft: ['1.21.1']
    loaders: [neoforge]
    java: [21] # CurseForge only
    environments: [client, server] # where the mod must be installed; this is the default

    modrinth:
      project: AbCd1234 # project id or slug
    curseforge:
      project: 123456 # project id

    dependencies:
      - modrinth: ae2 # Modrinth project id or slug
        curseforge: applied-energistics-2 # CurseForge project slug
        type: required
      - modrinth: jei
        curseforge: jei
        type: optional
      - curseforge: some-bundled-library # only on CurseForge
        type: embedded

    changelog: CHANGELOG.md # optional; see "Changelog"
```

`dependencies[].type` is one of `required`, `optional`, `embedded` (bundled in the jar, e.g. with
jarJar) or `incompatible`. A dependency is listed on each site it names, so leave out the key for a
site the mod is not on.

### 4. Define the registries

`.publish/registries.yml`:

```yaml
registries:
  modrinth:
    type: modrinth
    auth: MODRINTH_TOKEN
  curseforge:
    type: curseforge
    auth: CURSEFORGE_TOKEN
```

`auth` names the environment variable holding the token.

### 5. Pass the tokens to the publish step

In `.github/workflows/build-pack-publish.yml`, the `publish-release` job:

```yaml
env:
  GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}
  MODRINTH_TOKEN: ${{ secrets.MODRINTH_TOKEN }}
  CURSEFORGE_TOKEN: ${{ secrets.CURSEFORGE_TOKEN }}
```

The job also needs `permissions: contents: write`, as git-flow's template already gives it: the
plugin reads GitHub's release notes and creates the CurseForge marker tags.

Tokens:

- **Modrinth:** a personal access token (Settings → PATs) with `VERSION_CREATE`, `VERSION_READ`
  and `PROJECT_READ`.
- **CurseForge:** an upload API token from https://authors.curseforge.com/#/settings/api-tokens.

## What a release does

1. **pack** checks the configuration, copies the jar into git-flow's artifact directory, and records
   the release tag. A missing project id, a registry of another type, or a changelog without a
   section for the version fails here, before anything is published.
2. **upload** attaches the jar to the draft GitHub Release.
3. **publish**, for each registry:
   - **Modrinth:** `POST /v2/version` with the jar, the version number, the title, the changelog,
     the Minecraft versions, the loaders, the environment (`client_and_server`, `client_only` or
     `server_only`, from `environments`), the release channel and the dependencies (slugs resolved
     to project ids).
   - **CurseForge:** `POST /api/projects/{id}/upload-file` with the jar, the changelog (markdown),
     the title, the release channel, the game version ids for the Minecraft versions, loaders,
     environments and Java versions (looked up in `/api/game/versions`), and the relations.

The release channel comes from the version: no prerelease is `release`, a prerelease containing
`beta` or `rc` is `beta`, any other prerelease is `alpha`.

## Already published?

git-flow asks each registry type before publishing, and skips a version that is already there.

- **Modrinth:** the project has a version with this version number.
- **CurseForge:** the upload API cannot list a project's files, so the plugin records each upload as
  a git tag in the mod's repository, `curseforge/<project>/v<version>`. The tag is created _before_
  the upload. It is removed only when CurseForge rejects the upload (a 4xx). If the upload gets no
  answer or a 5xx, the file may have arrived, so the tag stays and the release fails with a message:
  check the project's files on CurseForge, delete the tag if the file is not there, and re-run. A
  file is never uploaded twice.

## `.build.*` versions

A `.build.*` version (a build of an unmerged release PR) only goes to GitHub-hosted registries.
Neither registry type here is GitHub-hosted, so git-flow never sends one to Modrinth or CurseForge,
and the plugin refuses one if asked.

## Changelog

By default the changelog is GitHub's generated release notes for the release: the pull requests
merged since the previous release.

With `changelog:` set, it is that file's section for the version, and nothing else from the file.
The section runs from its `##` heading to the next `##` heading. These headings all match `1.2.0`:

```markdown
## 1.2.0

## [1.2.0] - 2026-12-01

## v1.2.0
```

A prerelease needs its own heading, e.g. `## 1.2.0-alpha.1`.

## Testing before the first release

**Modrinth staging.** Point a registry at https://staging-api.modrinth.com, with a token and project
from https://staging.modrinth.com (a separate account). The projects a mod depends on are not on
staging, so `skipDependencies` publishes without them:

```yaml
registries:
  modrinth:
    type: modrinth
    url: https://staging-api.modrinth.com
    auth: MODRINTH_STAGING_TOKEN
    skipDependencies: true
```

Set `modrinth.project` on the artifact to the staging project while testing.

**CurseForge dry run.** CurseForge has no staging server. With `dryRun: true` the plugin resolves
the game versions with the real token, logs the request it would send, and sends nothing. git-flow
then treats the version as published to CurseForge for that run, and finishes the release.

```yaml
registries:
  curseforge:
    type: curseforge
    auth: CURSEFORGE_TOKEN
    dryRun: true
```

## Reference

### `minecraft-mod` artifact

| Field                     | Required | Notes                                                       |
| ------------------------- | -------- | ----------------------------------------------------------- |
| `name`                    | yes      | The mod's name; versions are titled `<name> <version>`      |
| `path`                    | yes      | The built jar, relative to the project                      |
| `registries`              | no       | Registry ids of type `modrinth` or `curseforge`             |
| `minecraft`               | yes      | Minecraft versions                                          |
| `loaders`                 | yes      | e.g. `[neoforge]`                                           |
| `java`                    | no       | Java versions, for CurseForge                               |
| `environments`            | no       | `client`, `server`; defaults to both                        |
| `modrinth.project`        | for Modrinth   | Project id or slug                                    |
| `curseforge.project`      | for CurseForge | Project id                                            |
| `dependencies[].modrinth` | no       | Modrinth project id or slug                                 |
| `dependencies[].curseforge` | no     | CurseForge project slug                                     |
| `dependencies[].type`     | yes      | `required`, `optional`, `embedded` or `incompatible`        |
| `changelog`               | no       | Changelog file, relative to the project                     |

### `modrinth` registry

| Field              | Required | Notes                                          |
| ------------------ | -------- | ---------------------------------------------- |
| `auth`             | yes      | Environment variable holding the token         |
| `url`              | no       | Defaults to `https://api.modrinth.com`         |
| `skipDependencies` | no       | Publish without dependencies (staging)         |

### `curseforge` registry

| Field    | Required | Notes                                                  |
| -------- | -------- | ------------------------------------------------------ |
| `auth`   | yes      | Environment variable holding the upload API token      |
| `url`    | no       | Defaults to `https://minecraft.curseforge.com`         |
| `dryRun` | no       | Log the upload request instead of sending it           |

## How it is built

The package default-exports a git-flow plugin manifest and imports only _types_ from
`@cpdevtools/git-flow`. git-flow imports the plugin from the mod repo's `node_modules` while running
from its own action checkout, so the two never share a copy of git-flow; the manifest is plain data
for that reason (see the header of git-flow's `src/artifacts/plugin.ts`). For the same reason the
plugin makes its own GitHub API calls rather than using git-flow's.

It is built as ESM. git-flow loads plugins with `import()`, and a CommonJS bundle would hand it
`{ default: { default: manifest } }`, which it rejects. `src/index.test.ts` loads the built package
through git-flow's own `loadPlugins` to keep that true.

# @shadowspawn-mc-mods/git-flow-plugin-minecraft

A [git-flow](https://github.com/cpdevtools/git-flow) plugin for releasing Minecraft mods: a
`minecraft-mod` artifact type that attaches the mod jar to the GitHub Release and publishes it to
Modrinth and CurseForge.

**In development.** This version is the plugin skeleton: git-flow loads it, but it supplies no
artifact types yet.

## Install

Add it as a devDependency of the mod's workspace root:

```sh
pnpm add -D -w @shadowspawn-mc-mods/git-flow-plugin-minecraft
```

git-flow discovers it by its `git-flow-plugin-*` name.

## How it is built

The package default-exports a git-flow plugin manifest and imports only _types_ from
`@cpdevtools/git-flow`. git-flow imports the plugin from the mod repo's `node_modules` while running
from its own action checkout, so the two never share a copy of git-flow; the manifest is plain data
for that reason (see the header of git-flow's `src/artifacts/plugin.ts`).

It is built as ESM. git-flow loads plugins with `import()`, and a CommonJS bundle would hand it
`{ default: { default: manifest } }`, which it rejects. `src/index.test.ts` loads the built package
through git-flow's own `loadPlugins` to keep that true.

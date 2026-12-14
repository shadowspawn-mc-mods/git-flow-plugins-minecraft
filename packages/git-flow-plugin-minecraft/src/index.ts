/**
 * A git-flow plugin for releasing Minecraft mods.
 *
 * Only types are imported from @cpdevtools/git-flow: git-flow loads this
 * package from the mod repo's node_modules while running from its own action
 * checkout, so a runtime import would reach a different copy of git-flow than
 * the one dispatching. See the header of git-flow's src/artifacts/plugin.ts.
 */

import type { ArtifactType, GitFlowPlugin, RegistryType } from '@cpdevtools/git-flow/artifacts';
import { curseForgeRegistryType } from './curseforge.js';
import { minecraftMod } from './minecraft-mod.js';
import { modrinthRegistryType } from './modrinth.js';

export type * from './types.js';

const plugin = {
  name: '@shadowspawn-mc-mods/git-flow-plugin-minecraft',
  artifactTypes: { 'minecraft-mod': minecraftMod as unknown as ArtifactType<never> },
  // Neither registry type is GitHub-hosted, so a .build.* version never reaches them.
  registryTypes: {
    modrinth: modrinthRegistryType as RegistryType<never>,
    curseforge: curseForgeRegistryType as RegistryType<never>,
  },
} satisfies GitFlowPlugin;

export default plugin;

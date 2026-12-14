import type { BaseRegistry } from '@cpdevtools/git-flow/artifacts';

export type DependencyType = 'required' | 'optional' | 'embedded' | 'incompatible';

export const DEPENDENCY_TYPES: DependencyType[] = [
  'required',
  'optional',
  'embedded',
  'incompatible',
];

/** Another mod this one relates to, named on each site it is on. */
export interface ModDependency {
  /** Modrinth project id or slug. Leave out if the mod is not on Modrinth. */
  modrinth?: string;
  /** CurseForge project slug. Leave out if the mod is not on CurseForge. */
  curseforge?: string;
  type: DependencyType;
}

/** A `minecraft-mod` entry in release-artifacts.yml. */
export interface MinecraftModArtifact {
  type: 'minecraft-mod';
  /** The mod's name. Each version is titled `<name> <version>`. */
  name: string;
  /** The built jar, relative to the project directory. pack points it at its copy. */
  path: string;
  /** Registry ids from .publish/registries.yml, each of type modrinth or curseforge. */
  registries?: string[];
  /** Minecraft versions, e.g. ['1.21.1']. */
  minecraft: string[];
  /** Mod loaders, e.g. ['neoforge']. */
  loaders: string[];
  /** Java versions, e.g. [21]. CurseForge lists them; Modrinth does not. */
  java?: number[];
  /** Where the mod runs. CurseForge lists them. Defaults to both. */
  environments?: Array<'client' | 'server'>;
  modrinth?: { project: string };
  curseforge?: { project: number | string };
  dependencies?: ModDependency[];
  /**
   * A changelog file, relative to the project directory. Its `## <version>`
   * section is published. Without it, GitHub's generated release notes are.
   */
  changelog?: string;

  /** Set by pack: the jar's file name, which is also its release asset name. */
  fileName?: string;
  /** Set by pack: the GitHub Release tag, `<project>/v<version>`. */
  releaseTag?: string;
  /** Set by pack: `changelog`, relative to the workspace root. */
  changelogPath?: string;

  /** Satisfies git-flow's Artifact union (its CustomArtifact member). */
  [key: string]: unknown;
}

/** A registries.yml entry of type modrinth. */
export interface ModrinthRegistry extends BaseRegistry {
  type: 'modrinth';
  /** API base URL. Defaults to https://api.modrinth.com; staging is https://staging-api.modrinth.com. */
  url?: string;
  /**
   * Publish without dependencies. For a staging server, where the projects a
   * mod depends on do not exist.
   */
  skipDependencies?: boolean;
}

/** A registries.yml entry of type curseforge. */
export interface CurseForgeRegistry extends BaseRegistry {
  type: 'curseforge';
  /** Upload API base URL. Defaults to https://minecraft.curseforge.com. */
  url?: string;
  /** Log the upload request instead of sending it. CurseForge has no staging server. */
  dryRun?: boolean;
}

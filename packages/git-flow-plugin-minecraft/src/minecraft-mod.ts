import type { ArtifactType, BaseRegistry } from '@cpdevtools/git-flow/artifacts';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative } from 'node:path';
import { parse } from 'yaml';
import { curseForgeProject, publishToCurseForge } from './curseforge.js';
import { uploadReleaseAsset } from './github.js';
import { modrinthProject, publishToModrinth } from './modrinth.js';
import { changelogSection, resolveChangelog } from './release.js';
import {
  DEPENDENCY_TYPES,
  type CurseForgeRegistry,
  type MinecraftModArtifact,
  type ModrinthRegistry,
} from './types.js';

/**
 * Check everything publish will need, so a mistake fails the release before
 * anything is published rather than between Modrinth and CurseForge.
 */
async function checkConfig(
  artifact: MinecraftModArtifact,
  projectCwd: string,
  workspaceRoot: string,
  version: string,
): Promise<void> {
  const label = `minecraft-mod '${artifact.name}'`;
  if (!artifact.name) throw new Error(`A minecraft-mod artifact needs a name`);
  if (!artifact.path) throw new Error(`${label} needs path: the built jar`);
  if (!artifact.minecraft?.length) throw new Error(`${label} needs minecraft: its versions`);
  if (!artifact.loaders?.length) throw new Error(`${label} needs loaders, e.g. [neoforge]`);

  for (const dependency of artifact.dependencies ?? []) {
    if (!DEPENDENCY_TYPES.includes(dependency.type)) {
      throw new Error(
        `${label}: dependency type '${dependency.type}' is not one of ${DEPENDENCY_TYPES.join(', ')}`,
      );
    }
    if (!dependency.modrinth && !dependency.curseforge) {
      throw new Error(`${label}: a dependency needs a modrinth project or a curseforge slug`);
    }
  }

  if (artifact.registries?.length) {
    const file = join(workspaceRoot, '.publish', 'registries.yml');
    const { registries } = parse(await readFile(file, 'utf-8')) as {
      registries: Record<string, BaseRegistry>;
    };
    for (const id of artifact.registries) {
      const type = registries?.[id]?.type;
      if (type === 'modrinth') modrinthProject(artifact);
      else if (type === 'curseforge') curseForgeProject(artifact);
      else {
        throw new Error(
          `${label} lists registry '${id}', which is ${type ? `of type '${type}'` : 'not in registries.yml'}; ` +
            `it publishes only to modrinth and curseforge registries`,
        );
      }
    }
  }

  if (artifact.changelog) {
    const text = await readFile(join(projectCwd, artifact.changelog), 'utf-8');
    if (changelogSection(text, version) === undefined) {
      throw new Error(`${label}: ${artifact.changelog} has no '## ${version}' section`);
    }
  }
}

export const minecraftMod: ArtifactType<MinecraftModArtifact> = {
  async pack(artifact, ctx) {
    // A .build.* version never leaves GitHub (git-flow skips non-GitHub
    // registries for it), so its changelog section is not required either.
    const isBuild = ctx.version.includes('.build.');
    await checkConfig(
      isBuild ? { ...artifact, changelog: undefined } : artifact,
      ctx.projectCwd,
      ctx.workspaceRoot,
      ctx.version,
    );

    const source = isAbsolute(artifact.path) ? artifact.path : join(ctx.projectCwd, artifact.path);
    if (!existsSync(source)) {
      throw new Error(
        `minecraft-mod '${artifact.name}': ${artifact.path} not found (resolved to ${source}).\n` +
          `The project's github.actions.build must build it before pack runs.`,
      );
    }

    const fileName = basename(source);
    await mkdir(ctx.artifactOutputDir, { recursive: true });
    const dest = join(ctx.artifactOutputDir, fileName);
    await copyFile(source, dest);

    artifact.path = dest;
    artifact.fileName = fileName;
    artifact.releaseTag = `${ctx.projectName}/v${ctx.version}`;
    if (artifact.changelog) {
      artifact.changelogPath = relative(
        ctx.workspaceRoot,
        join(ctx.projectCwd, artifact.changelog),
      );
    }
    console.log(`  ✓ minecraft-mod: ${fileName}`);
  },

  async packDeploy() {
    // Not deployable.
  },

  async upload(artifact, ctx) {
    if (!artifact.fileName) throw new Error(`minecraft-mod '${artifact.name}': was pack run?`);
    await uploadReleaseAsset(ctx, artifact.path, artifact.fileName, 'application/java-archive');
  },

  async publish(artifact, registry, ctx) {
    const version = ctx.projectVersion;
    // git-flow already keeps .build.* versions off registries that are not
    // GitHub-hosted, which neither of these is. This is the second lock.
    if (version.includes('.build.')) {
      throw new Error(`Refusing to publish build version ${version} to ${registry.type}`);
    }
    if (!artifact.fileName) throw new Error(`minecraft-mod '${artifact.name}': was pack run?`);

    const token = process.env[registry.auth];
    if (!token) throw new Error(`${registry.auth} is not set`);

    const options = {
      version,
      // Where publish-release downloads the release's assets.
      jarPath: join(ctx.workspaceRoot, '.artifacts', artifact.fileName),
      changelog: await resolveChangelog(artifact, version, ctx.workspaceRoot),
    };

    switch (registry.type) {
      case 'modrinth':
        return publishToModrinth(artifact, registry as ModrinthRegistry, token, options);
      case 'curseforge':
        return publishToCurseForge(artifact, registry as CurseForgeRegistry, token, options);
      default:
        throw new Error(`minecraft-mod cannot publish to a '${registry.type}' registry`);
    }
  },

  getRegistries(artifact) {
    return artifact.registries ?? [];
  },

  getVersion(_, projectVersion) {
    return projectVersion;
  },
};

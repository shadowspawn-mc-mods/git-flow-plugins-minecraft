/**
 * CurseForge, through its upload API:
 * https://support.curseforge.com/support/solutions/articles/9000197321-curseforge-api
 *
 * The upload API cannot list a project's files, so it cannot say whether a
 * version is already there. The plugin keeps that record itself, as a git tag
 * in the mod's repository: `curseforge/<project>/v<version>`.
 *
 * The tag is created *before* the upload. It is deleted only when CurseForge
 * answers with a 4xx, a definite rejection. Any other failure (no response, a
 * 5xx) might have left the file uploaded, so the tag stays and the error says
 * to check CurseForge. A re-run then skips CurseForge instead of uploading the
 * same file twice.
 */

import type { RegistryType } from '@cpdevtools/git-flow/artifacts';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { createTag, deleteTag, tagExists } from './github.js';
import { releaseType } from './release.js';
import type { CurseForgeRegistry, MinecraftModArtifact } from './types.js';

function baseUrl(registry: CurseForgeRegistry): string {
  return (registry.url ?? 'https://minecraft.curseforge.com').replace(/\/+$/, '');
}

export function curseForgeProject(artifact: MinecraftModArtifact): string {
  const project = artifact.curseforge?.project;
  if (!project) {
    throw new Error(
      `minecraft-mod '${artifact.name}' needs curseforge.project to publish to CurseForge`,
    );
  }
  return String(project);
}

export function markerTag(project: string, version: string): string {
  return `curseforge/${project}/v${version}`;
}

/** Dry-run "uploads" in this process, so the check after publishing passes. */
const dryRuns = new Set<string>();

export const curseForgeRegistryType: RegistryType<CurseForgeRegistry> = {
  validate(name, registry) {
    if (registry.url !== undefined && !/^https?:\/\//.test(registry.url)) {
      throw new Error(`CurseForge registry "${name}": url must be an http(s) URL`);
    }
    if (registry.dryRun !== undefined && typeof registry.dryRun !== 'boolean') {
      throw new Error(`CurseForge registry "${name}": dryRun must be true or false`);
    }
  },

  async isPublished(artifact, version, registry) {
    const tag = markerTag(curseForgeProject(artifact as MinecraftModArtifact), version);
    if (registry.dryRun && dryRuns.has(tag)) return { published: true, version };
    return (await tagExists(tag)) ? { published: true, version } : { published: false };
  },
};

interface GameVersion {
  id: number;
  gameVersionTypeID: number;
  name: string;
}

async function get<T>(url: string, token: string): Promise<T> {
  const response = await fetch(url, { headers: { 'X-Api-Token': token } });
  if (!response.ok) {
    throw new Error(`GET ${url}: HTTP ${response.status} ${await response.text()}`);
  }
  return (await response.json()) as T;
}

/**
 * The game version ids for the mod's Minecraft versions, loaders, environments
 * and Java versions, matched by name. A name that several version types share
 * (a Minecraft version can) resolves to the one under a `minecraft-*` type.
 */
export async function resolveGameVersions(
  base: string,
  token: string,
  artifact: MinecraftModArtifact,
): Promise<number[]> {
  const [types, versions] = await Promise.all([
    get<Array<{ id: number; slug: string }>>(`${base}/api/game/version-types`, token),
    get<GameVersion[]>(`${base}/api/game/versions`, token),
  ]);
  const typeSlug = new Map(types.map((t) => [t.id, t.slug]));

  const names = [
    ...artifact.minecraft,
    ...artifact.loaders,
    ...(artifact.environments ?? ['client', 'server']),
    ...(artifact.java ?? []).map((v) => `Java ${v}`),
  ];

  return names.map((name) => {
    let matches = versions.filter((v) => v.name.toLowerCase() === name.toLowerCase());
    if (matches.length > 1) {
      matches = matches.filter((v) => typeSlug.get(v.gameVersionTypeID)?.startsWith('minecraft-'));
    }
    if (matches.length !== 1) {
      throw new Error(
        `CurseForge has ${matches.length === 0 ? 'no' : 'more than one'} game version named '${name}'`,
      );
    }
    return matches[0]!.id;
  });
}

const RELATION_TYPES = {
  required: 'requiredDependency',
  optional: 'optionalDependency',
  embedded: 'embeddedLibrary',
  incompatible: 'incompatible',
} as const;

export interface PublishOptions {
  version: string;
  jarPath: string;
  changelog: string;
}

export async function publishToCurseForge(
  artifact: MinecraftModArtifact,
  registry: CurseForgeRegistry,
  token: string,
  { version, jarPath, changelog }: PublishOptions,
): Promise<void> {
  const base = baseUrl(registry);
  const project = curseForgeProject(artifact);
  const tag = markerTag(project, version);

  const relations = (artifact.dependencies ?? [])
    .filter((dependency) => dependency.curseforge)
    .map((dependency) => ({ slug: dependency.curseforge!, type: RELATION_TYPES[dependency.type] }));

  const metadata = {
    changelog,
    changelogType: 'markdown',
    displayName: `${artifact.name} ${version}`,
    gameVersions: await resolveGameVersions(base, token, artifact),
    releaseType: releaseType(version),
    ...(relations.length > 0 ? { relations: { projects: relations } } : {}),
  };

  const url = `${base}/api/projects/${encodeURIComponent(project)}/upload-file`;
  const request = `POST ${url}\nmetadata: ${JSON.stringify(metadata, null, 2)}\nfile: ${basename(jarPath)}`;

  if (registry.dryRun) {
    console.log(`  🧪 CurseForge dry run, not sent:\n${request}`);
    dryRuns.add(tag);
    return;
  }

  console.log(`  📤 ${request}`);
  await createTag(tag);

  const form = new FormData();
  form.append('metadata', JSON.stringify(metadata));
  form.append(
    'file',
    new Blob([await readFile(jarPath)], { type: 'application/java-archive' }),
    basename(jarPath),
  );

  let response: Response;
  try {
    response = await fetch(url, { method: 'POST', headers: { 'X-Api-Token': token }, body: form });
  } catch (error) {
    throw new Error(
      `CurseForge upload of ${artifact.name} ${version} got no response (${(error as Error).message}). ` +
        `It may have been uploaded. Check the project's files on CurseForge: if it is not there, ` +
        `delete the tag ${tag} and re-run; if it is, just re-run.`,
    );
  }

  if (response.status >= 400 && response.status < 500) {
    const body = await response.text();
    await deleteTag(tag);
    throw new Error(
      `CurseForge rejected ${artifact.name} ${version}: HTTP ${response.status} ${body}`,
    );
  }
  if (!response.ok) {
    throw new Error(
      `CurseForge upload of ${artifact.name} ${version} failed: HTTP ${response.status} ` +
        `${await response.text()}. It may have been uploaded. Check the project's files on ` +
        `CurseForge: if it is not there, delete the tag ${tag} and re-run; if it is, just re-run.`,
    );
  }

  const created = (await response.json()) as { id: number };
  console.log(`  ✓ CurseForge file ${created.id}`);
}

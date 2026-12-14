/**
 * Modrinth, through its v2 API: https://docs.modrinth.com/api/
 */

import type { RegistryType } from '@cpdevtools/git-flow/artifacts';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { releaseType } from './release.js';
import type { MinecraftModArtifact, ModrinthRegistry } from './types.js';

// Modrinth requires a User-Agent that identifies the client.
const USER_AGENT =
  'shadowspawn-mc-mods/git-flow-plugin-minecraft (https://github.com/shadowspawn-mc-mods/git-flow-plugins-minecraft)';

function baseUrl(registry: ModrinthRegistry): string {
  return (registry.url ?? 'https://api.modrinth.com').replace(/\/+$/, '');
}

function headers(token?: string): Record<string, string> {
  return { 'User-Agent': USER_AGENT, ...(token ? { Authorization: token } : {}) };
}

export function modrinthProject(artifact: MinecraftModArtifact): string {
  const project = artifact.modrinth?.project;
  if (!project) {
    throw new Error(
      `minecraft-mod '${artifact.name}' needs modrinth.project to publish to Modrinth`,
    );
  }
  return String(project);
}

/** A project's id, from its id or slug. */
async function projectId(base: string, idOrSlug: string, token: string): Promise<string> {
  const response = await fetch(`${base}/v2/project/${encodeURIComponent(idOrSlug)}`, {
    headers: headers(token),
  });
  if (response.status === 404) {
    throw new Error(`Modrinth project '${idOrSlug}' not found on ${base}`);
  }
  if (!response.ok) {
    throw new Error(`Looking up Modrinth project '${idOrSlug}': HTTP ${response.status}`);
  }
  return ((await response.json()) as { id: string }).id;
}

export const modrinthRegistryType: RegistryType<ModrinthRegistry> = {
  validate(name, registry) {
    if (registry.url !== undefined && !/^https?:\/\//.test(registry.url)) {
      throw new Error(`Modrinth registry "${name}": url must be an http(s) URL`);
    }
  },

  async isPublished(artifact, version, registry, token) {
    const base = baseUrl(registry);
    const project = modrinthProject(artifact as MinecraftModArtifact);
    const response = await fetch(
      `${base}/v2/project/${encodeURIComponent(project)}/version/${encodeURIComponent(version)}`,
      { headers: headers(token) },
    );
    if (response.status === 404) return { published: false };
    // Throw rather than answer "not published": Modrinth accepts a second
    // version with the same number, so a wrong answer here uploads it twice.
    if (!response.ok) {
      throw new Error(
        `Looking up ${project} ${version} on ${base}: HTTP ${response.status} ${await response.text()}`,
      );
    }
    const found = (await response.json()) as { version_number: string };
    return found.version_number === version ? { published: true, version } : { published: false };
  },
};

export interface PublishOptions {
  version: string;
  jarPath: string;
  changelog: string;
}

export async function publishToModrinth(
  artifact: MinecraftModArtifact,
  registry: ModrinthRegistry,
  token: string,
  { version, jarPath, changelog }: PublishOptions,
): Promise<void> {
  const base = baseUrl(registry);
  const project = await projectId(base, modrinthProject(artifact), token);

  const dependencies = [];
  if (registry.skipDependencies) {
    console.log(`  ℹ️  Modrinth: skipDependencies is set, publishing without dependencies`);
  } else {
    for (const dependency of artifact.dependencies ?? []) {
      if (!dependency.modrinth) continue;
      dependencies.push({
        project_id: await projectId(base, dependency.modrinth, token),
        dependency_type: dependency.type,
      });
    }
  }

  // Modrinth keeps client/server support on each version; its page shows the latest version's.
  const sides = artifact.environments ?? ['client', 'server'];
  const environment =
    sides.includes('client') && sides.includes('server')
      ? 'client_and_server'
      : sides.includes('client')
        ? 'client_only'
        : 'server_only';

  const data = {
    project_id: project,
    version_number: version,
    name: `${artifact.name} ${version}`,
    changelog,
    game_versions: artifact.minecraft,
    loaders: artifact.loaders,
    environment,
    version_type: releaseType(version),
    featured: false, // required by Modrinth; it shows featured versions on the project page
    dependencies,
    file_parts: ['file'],
    primary_file: 'file',
  };

  const form = new FormData();
  form.append('data', JSON.stringify(data));
  form.append(
    'file',
    new Blob([await readFile(jarPath)], { type: 'application/java-archive' }),
    basename(jarPath),
  );

  console.log(`  📤 POST ${base}/v2/version\n${JSON.stringify(data, null, 2)}`);
  const response = await fetch(`${base}/v2/version`, {
    method: 'POST',
    headers: headers(token),
    body: form,
  });
  if (!response.ok) {
    throw new Error(
      `Modrinth rejected ${artifact.name} ${version}: HTTP ${response.status} ${await response.text()}`,
    );
  }
  const created = (await response.json()) as { id: string };
  console.log(`  ✓ Modrinth version ${created.id}`);
}

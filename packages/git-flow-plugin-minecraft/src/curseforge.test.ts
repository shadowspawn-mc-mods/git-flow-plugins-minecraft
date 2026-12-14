import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { curseForgeRegistryType, publishToCurseForge } from './curseforge.js';
import type { CurseForgeRegistry, MinecraftModArtifact } from './types.js';

type Call = [string, RequestInit];

const artifact: MinecraftModArtifact = {
  type: 'minecraft-mod',
  name: 'My Mod',
  path: 'build/libs/my_mod.jar',
  minecraft: ['1.21.1'],
  loaders: ['neoforge'],
  java: [21],
  curseforge: { project: 123456 },
  dependencies: [
    { modrinth: 'ae2', curseforge: 'applied-energistics-2', type: 'required' },
    { curseforge: 'jei', type: 'optional' },
    { curseforge: 'bundled-lib', type: 'embedded' },
    { modrinth: 'only-on-modrinth', type: 'optional' },
  ],
};

const registry: CurseForgeRegistry = { type: 'curseforge', auth: 'CURSEFORGE_TOKEN' };
const dryRun: CurseForgeRegistry = { ...registry, dryRun: true };

const VERSION_TYPES = [
  { id: 1, slug: 'minecraft-1-21' },
  { id: 2, slug: 'bukkit' },
  { id: 3, slug: 'modloader' },
  { id: 4, slug: 'environment' },
  { id: 5, slug: 'java' },
];
const GAME_VERSIONS = [
  { id: 11211, gameVersionTypeID: 1, name: '1.21.1' },
  { id: 99999, gameVersionTypeID: 2, name: '1.21.1' }, // same name, another type
  { id: 30, gameVersionTypeID: 3, name: 'NeoForge' },
  { id: 31, gameVersionTypeID: 3, name: 'Forge' },
  { id: 40, gameVersionTypeID: 4, name: 'Client' },
  { id: 41, gameVersionTypeID: 4, name: 'Server' },
  { id: 50, gameVersionTypeID: 5, name: 'Java 21' },
];

let dir: string;
let jarPath: string;
let fetch: ReturnType<typeof vi.fn>;
let tags: Set<string>;
let upload: (init: RequestInit) => Response | Promise<Response>;

/** CurseForge's upload API plus the GitHub tag endpoints, over an in-memory tag set. */
async function server(url: string, init: RequestInit = {}): Promise<Response> {
  const method = init.method ?? 'GET';
  if (url === 'https://minecraft.curseforge.com/api/game/version-types') {
    return Response.json(VERSION_TYPES);
  }
  if (url === 'https://minecraft.curseforge.com/api/game/versions') {
    return Response.json(GAME_VERSIONS);
  }
  if (url === 'https://minecraft.curseforge.com/api/projects/123456/upload-file') {
    return upload(init);
  }
  const ref = /^https:\/\/api\.github\.com\/repos\/org\/my-mod\/git\/refs?\/tags\/(.+)$/.exec(url);
  if (ref && method === 'GET') {
    return tags.has(ref[1]!) ? Response.json({}) : new Response('', { status: 404 });
  }
  if (ref && method === 'DELETE') {
    tags.delete(ref[1]!);
    return new Response(null, { status: 204 });
  }
  if (url === 'https://api.github.com/repos/org/my-mod/git/refs' && method === 'POST') {
    const { ref: name, sha } = JSON.parse(init.body as string) as { ref: string; sha: string };
    expect(sha).toBe('abc123');
    tags.add(name.replace('refs/tags/', ''));
    return Response.json({}, { status: 201 });
  }
  throw new Error(`unexpected ${method} ${url}`);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'curseforge-'));
  jarPath = join(dir, 'my_mod-1.2.0.jar');
  await writeFile(jarPath, 'jar bytes');
  tags = new Set();
  upload = () => Response.json({ id: 5550001 });
  fetch = vi.fn(server);
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('GITHUB_TOKEN', 'gh-token');
  vi.stubEnv('GITHUB_REPOSITORY', 'org/my-mod');
  vi.stubEnv('GITHUB_SHA', 'abc123');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const uploads = () => (fetch.mock.calls as Call[]).filter(([url]) => url.endsWith('/upload-file'));

function sentMetadata(): Record<string, unknown> {
  const [, init] = uploads()[0]!;
  return JSON.parse((init.body as FormData).get('metadata') as string) as Record<string, unknown>;
}

const options = (version: string) => ({ version, jarPath, changelog: '- Fixed things.' });

describe('publishToCurseForge', () => {
  it('uploads the file with resolved game versions, release type and relations', async () => {
    await publishToCurseForge(artifact, registry, 'cf-token', options('1.2.0'));

    const [, init] = uploads()[0]!;
    expect(init.headers).toEqual({ 'X-Api-Token': 'cf-token' });
    expect(sentMetadata()).toEqual({
      changelog: '- Fixed things.',
      changelogType: 'markdown',
      displayName: 'My Mod 1.2.0',
      // 1.21.1 under the minecraft-* type, NeoForge, Client, Server, Java 21.
      gameVersions: [11211, 30, 40, 41, 50],
      releaseType: 'release',
      relations: {
        projects: [
          { slug: 'applied-energistics-2', type: 'requiredDependency' },
          { slug: 'jei', type: 'optionalDependency' },
          { slug: 'bundled-lib', type: 'embeddedLibrary' },
        ],
      },
    });
    const file = (init.body as FormData).get('file') as File;
    expect(file.name).toBe('my_mod-1.2.0.jar');
    expect(tags).toEqual(new Set(['curseforge/123456/v1.2.0']));
  });

  it('claims the version with the marker tag before uploading', async () => {
    upload = () => {
      expect(tags.has('curseforge/123456/v1.2.1')).toBe(true);
      return Response.json({ id: 1 });
    };

    await publishToCurseForge(artifact, registry, 'cf-token', options('1.2.1'));
  });

  it('fails, naming it, when a game version does not exist', async () => {
    const forge12 = { ...artifact, minecraft: ['1.12.2'] };

    await expect(
      publishToCurseForge(forge12, registry, 'cf-token', options('1.2.0')),
    ).rejects.toThrow("CurseForge has no game version named '1.12.2'");
    expect(uploads()).toHaveLength(0);
    expect(tags.size).toBe(0);
  });

  it('removes the tag when CurseForge rejects the upload, so a re-run can retry', async () => {
    upload = () => new Response('{"errorMessage":"Invalid game version"}', { status: 400 });

    await expect(
      publishToCurseForge(artifact, registry, 'cf-token', options('1.3.0')),
    ).rejects.toThrow('CurseForge rejected My Mod 1.3.0: HTTP 400');
    expect(tags.size).toBe(0);
  });

  it('keeps the tag when the outcome is unknown, so a re-run cannot upload twice', async () => {
    upload = () => {
      throw new TypeError('fetch failed');
    };
    await expect(
      publishToCurseForge(artifact, registry, 'cf-token', options('1.4.0')),
    ).rejects.toThrow(/got no response .* delete the tag curseforge\/123456\/v1\.4\.0/);

    upload = () => new Response('Bad gateway', { status: 502 });
    await expect(
      publishToCurseForge(artifact, registry, 'cf-token', options('1.5.0')),
    ).rejects.toThrow(/HTTP 502 .* may have been uploaded/);

    expect(tags).toEqual(new Set(['curseforge/123456/v1.4.0', 'curseforge/123456/v1.5.0']));
    await expect(
      curseForgeRegistryType.isPublished(artifact, '1.4.0', registry, 'cf-token'),
    ).resolves.toEqual({ published: true, version: '1.4.0' });
  });

  it('in a dry run, logs the request and sends nothing', async () => {
    const log = vi.mocked(console.log);

    await publishToCurseForge(artifact, dryRun, 'cf-token', options('2.0.0-alpha.1'));

    expect(uploads()).toHaveLength(0);
    expect(tags.size).toBe(0);
    const logged = log.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('CurseForge dry run, not sent');
    expect(logged).toContain(
      'POST https://minecraft.curseforge.com/api/projects/123456/upload-file',
    );
    expect(logged).toContain('"releaseType": "alpha"');
    // git-flow checks after publishing; the dry run must pass that check.
    await expect(
      curseForgeRegistryType.isPublished(artifact, '2.0.0-alpha.1', dryRun, 'cf-token'),
    ).resolves.toEqual({ published: true, version: '2.0.0-alpha.1' });
  });
});

describe('curseForgeRegistryType.isPublished', () => {
  it('is the marker tag', async () => {
    tags.add('curseforge/123456/v3.0.0');

    await expect(
      curseForgeRegistryType.isPublished(artifact, '3.0.0', registry, 'cf-token'),
    ).resolves.toEqual({ published: true, version: '3.0.0' });
    await expect(
      curseForgeRegistryType.isPublished(artifact, '3.0.1', registry, 'cf-token'),
    ).resolves.toEqual({ published: false });
  });
});

describe('curseForgeRegistryType.validate', () => {
  it('checks url and dryRun', () => {
    expect(() => curseForgeRegistryType.validate('curseforge', dryRun)).not.toThrow();
    expect(() =>
      curseForgeRegistryType.validate('curseforge', {
        ...registry,
        dryRun: 'yes' as unknown as boolean,
      }),
    ).toThrow('CurseForge registry "curseforge": dryRun must be true or false');
  });
});

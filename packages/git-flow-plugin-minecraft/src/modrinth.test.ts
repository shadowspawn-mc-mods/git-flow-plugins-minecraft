import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { modrinthRegistryType, publishToModrinth } from './modrinth.js';
import type { MinecraftModArtifact, ModrinthRegistry } from './types.js';

type Call = [string, RequestInit];

const artifact: MinecraftModArtifact = {
  type: 'minecraft-mod',
  name: 'My Mod',
  path: 'build/libs/my_mod-1.2.0.jar',
  minecraft: ['1.21.1'],
  loaders: ['neoforge'],
  modrinth: { project: 'my-mod' },
  dependencies: [
    { modrinth: 'ae2', curseforge: 'applied-energistics-2', type: 'required' },
    { modrinth: 'jei', type: 'optional' },
    { curseforge: 'only-on-curseforge', type: 'embedded' },
  ],
};

const production: ModrinthRegistry = { type: 'modrinth', auth: 'MODRINTH_TOKEN' };

const PROJECT_IDS: Record<string, string> = {
  'my-mod': 'AbCd1234',
  ae2: 'XxWD5pD3',
  jei: 'u6dRKJwZ',
};

let dir: string;
let jarPath: string;
let fetch: ReturnType<typeof vi.fn>;

/** Answers project lookups from PROJECT_IDS and version creation with an id. */
function modrinth(url: string, init: RequestInit = {}): Response {
  const project = /\/v2\/project\/([^/]+)$/.exec(url);
  if (project) {
    const id = PROJECT_IDS[decodeURIComponent(project[1]!)];
    return id ? Response.json({ id }) : new Response('', { status: 404 });
  }
  if (url.endsWith('/v2/version') && init.method === 'POST')
    return Response.json({ id: 'NewVer01' });
  throw new Error(`unexpected request ${url}`);
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'modrinth-'));
  jarPath = join(dir, 'my_mod-1.2.0.jar');
  await writeFile(jarPath, 'jar bytes');
  fetch = vi.fn(async (url: string, init?: RequestInit) => modrinth(url, init));
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function versionRequest(): { url: string; init: RequestInit; data: Record<string, unknown> } {
  const [url, init] = (fetch.mock.calls as Call[]).find(([u]) => u.endsWith('/v2/version'))!;
  const data = JSON.parse((init.body as FormData).get('data') as string) as Record<string, unknown>;
  return { url, init, data };
}

describe('publishToModrinth', () => {
  const options = { version: '1.2.0-beta.1', jarPath: '', changelog: '- Fixed things.' };

  it('creates the version with its metadata, dependencies and file', async () => {
    await publishToModrinth(artifact, production, 'mrp_token', { ...options, jarPath });

    const { url, init, data } = versionRequest();
    expect(url).toBe('https://api.modrinth.com/v2/version');
    expect(init.headers).toMatchObject({
      Authorization: 'mrp_token',
      'User-Agent': expect.stringContaining('git-flow-plugin-minecraft'),
    });
    expect(data).toEqual({
      project_id: 'AbCd1234',
      version_number: '1.2.0-beta.1',
      name: 'My Mod 1.2.0-beta.1',
      changelog: '- Fixed things.',
      game_versions: ['1.21.1'],
      loaders: ['neoforge'],
      environment: 'client_and_server',
      version_type: 'beta',
      featured: false,
      // Slugs resolved to ids; the CurseForge-only dependency is not listed.
      dependencies: [
        { project_id: 'XxWD5pD3', dependency_type: 'required' },
        { project_id: 'u6dRKJwZ', dependency_type: 'optional' },
      ],
      file_parts: ['file'],
      primary_file: 'file',
    });
    const file = (init.body as FormData).get('file') as File;
    expect(file.name).toBe('my_mod-1.2.0.jar');
    expect(await file.text()).toBe('jar bytes');
  });

  it('uses the registry url, and skips dependencies when told to (staging)', async () => {
    const staging: ModrinthRegistry = {
      type: 'modrinth',
      auth: 'MODRINTH_STAGING_TOKEN',
      url: 'https://staging-api.modrinth.com/',
      skipDependencies: true,
    };

    await publishToModrinth(artifact, staging, 'mrp_token', { ...options, jarPath });

    const { url, data } = versionRequest();
    expect(url).toBe('https://staging-api.modrinth.com/v2/version');
    expect(data.dependencies).toEqual([]);
    expect((fetch.mock.calls as Call[]).map(([u]) => u)).not.toContain(
      'https://staging-api.modrinth.com/v2/project/ae2',
    );
  });

  it('fails, naming the server, when a dependency is not on it', async () => {
    const withUnknown = {
      ...artifact,
      dependencies: [{ modrinth: 'not-a-mod', type: 'required' as const }],
    };

    await expect(
      publishToModrinth(withUnknown, production, 'mrp_token', { ...options, jarPath }),
    ).rejects.toThrow("Modrinth project 'not-a-mod' not found on https://api.modrinth.com");
    expect((fetch.mock.calls as Call[]).some(([u]) => u.endsWith('/v2/version'))).toBe(false);
  });

  it("fails with Modrinth's answer when it rejects the version", async () => {
    fetch.mockImplementation(async (url: string, init?: RequestInit) =>
      url.endsWith('/v2/version')
        ? new Response('{"error":"invalid_input"}', { status: 400 })
        : modrinth(url, init),
    );

    await expect(
      publishToModrinth(artifact, production, 'mrp_token', { ...options, jarPath }),
    ).rejects.toThrow('Modrinth rejected My Mod 1.2.0-beta.1: HTTP 400 {"error":"invalid_input"}');
  });
});

describe('modrinthRegistryType.isPublished', () => {
  it("looks the version number up in the artifact's project", async () => {
    fetch.mockResolvedValue(Response.json({ version_number: '1.2.0' }));

    await expect(
      modrinthRegistryType.isPublished(artifact, '1.2.0', production, 'mrp_token'),
    ).resolves.toEqual({ published: true, version: '1.2.0' });
    expect((fetch.mock.calls as Call[])[0]![0]).toBe(
      'https://api.modrinth.com/v2/project/my-mod/version/1.2.0',
    );
  });

  it('is false when Modrinth has no such version', async () => {
    fetch.mockResolvedValue(new Response('', { status: 404 }));

    await expect(
      modrinthRegistryType.isPublished(artifact, '1.2.0', production, 'mrp_token'),
    ).resolves.toEqual({ published: false });
  });

  it('throws on any other answer rather than risk a second upload', async () => {
    fetch.mockResolvedValue(new Response('down', { status: 503 }));

    await expect(
      modrinthRegistryType.isPublished(artifact, '1.2.0', production, 'mrp_token'),
    ).rejects.toThrow('HTTP 503');
  });
});

describe('modrinthRegistryType.validate', () => {
  it('accepts a missing url and rejects one that is not http(s)', () => {
    expect(() => modrinthRegistryType.validate('modrinth', production)).not.toThrow();
    expect(() =>
      modrinthRegistryType.validate('modrinth', { ...production, url: 'staging-api.modrinth.com' }),
    ).toThrow('Modrinth registry "modrinth": url must be an http(s) URL');
  });
});

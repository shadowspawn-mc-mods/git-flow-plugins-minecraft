import type { PackContext, UploadContext } from '@cpdevtools/git-flow/artifacts';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { minecraftMod } from './minecraft-mod.js';
import type { MinecraftModArtifact } from './types.js';

type Call = [string, RequestInit];

let root: string;
let project: string;
let ctx: PackContext;

const REGISTRIES = `registries:
  modrinth:
    type: modrinth
    auth: MODRINTH_TOKEN
  curseforge:
    type: curseforge
    auth: CURSEFORGE_TOKEN
  github-npm:
    type: npm
    url: https://npm.pkg.github.com
    auth: GITHUB_TOKEN
`;

function mod(extra: Partial<MinecraftModArtifact> = {}): MinecraftModArtifact {
  return {
    type: 'minecraft-mod',
    name: 'My Mod',
    path: 'build/libs/my_mod-1.2.0.jar',
    minecraft: ['1.21.1'],
    loaders: ['neoforge'],
    registries: ['modrinth', 'curseforge'],
    modrinth: { project: 'AbCd1234' },
    curseforge: { project: 123456 },
    ...extra,
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'mod-workspace-'));
  project = join(root, 'packages', 'my-mod');
  await mkdir(join(project, 'build', 'libs'), { recursive: true });
  await writeFile(join(project, 'build', 'libs', 'my_mod-1.2.0.jar'), 'jar bytes');
  await mkdir(join(root, '.publish'));
  await writeFile(join(root, '.publish', 'registries.yml'), REGISTRIES);
  ctx = {
    projectCwd: project,
    workspaceRoot: root,
    artifactOutputDir: join(root, 'out'),
    projectName: '@org/my-mod',
    version: '1.2.0',
  };
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('pack', () => {
  it('copies the jar into the output dir and records what publish needs', async () => {
    await writeFile(join(project, 'CHANGELOG.md'), '## 1.2.0\n- New.\n');
    const artifact = mod({ changelog: 'CHANGELOG.md' });

    await minecraftMod.pack(artifact, ctx);

    expect(await readFile(join(root, 'out', 'my_mod-1.2.0.jar'), 'utf-8')).toBe('jar bytes');
    expect(artifact).toMatchObject({
      path: join(root, 'out', 'my_mod-1.2.0.jar'),
      fileName: 'my_mod-1.2.0.jar',
      releaseTag: '@org/my-mod/v1.2.0',
      changelogPath: join('packages', 'my-mod', 'CHANGELOG.md'),
    });
  });

  it('fails when the jar was not built', async () => {
    await expect(minecraftMod.pack(mod({ path: 'build/libs/missing.jar' }), ctx)).rejects.toThrow(
      'build/libs/missing.jar not found',
    );
  });

  it('fails before anything is published when a registry has no project id', async () => {
    await expect(minecraftMod.pack(mod({ curseforge: undefined }), ctx)).rejects.toThrow(
      "minecraft-mod 'My Mod' needs curseforge.project to publish to CurseForge",
    );
  });

  it('fails for a registry that is not modrinth or curseforge', async () => {
    await expect(minecraftMod.pack(mod({ registries: ['github-npm'] }), ctx)).rejects.toThrow(
      "lists registry 'github-npm', which is of type 'npm'",
    );
    await expect(minecraftMod.pack(mod({ registries: ['nowhere'] }), ctx)).rejects.toThrow(
      "lists registry 'nowhere', which is not in registries.yml",
    );
  });

  it('fails when the changelog has no section for the version', async () => {
    await writeFile(join(project, 'CHANGELOG.md'), '## 1.1.0\n- Old.\n');

    await expect(minecraftMod.pack(mod({ changelog: 'CHANGELOG.md' }), ctx)).rejects.toThrow(
      "CHANGELOG.md has no '## 1.2.0' section",
    );
  });

  it('does not need a changelog section for a .build.* version, which stays on GitHub', async () => {
    await writeFile(join(project, 'CHANGELOG.md'), '## 1.1.0\n- Old.\n');

    await expect(
      minecraftMod.pack(mod({ changelog: 'CHANGELOG.md' }), {
        ...ctx,
        version: '1.2.0-feature.x.build.7',
      }),
    ).resolves.toBeUndefined();
  });

  it('rejects an unknown dependency type', async () => {
    const dependencies = [{ modrinth: 'ae2', type: 'needed' as 'required' }];

    await expect(minecraftMod.pack(mod({ dependencies }), ctx)).rejects.toThrow(
      "dependency type 'needed' is not one of required, optional, embedded, incompatible",
    );
  });
});

describe('upload', () => {
  it('attaches the jar to the release, replacing a leftover asset', async () => {
    const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url.endsWith('/releases/77/assets?per_page=100')) {
        return Response.json([{ id: 9, name: 'my_mod-1.2.0.jar' }]);
      }
      if (url.endsWith('/releases/assets/9') && init.method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.startsWith('https://uploads.github.com/')) return Response.json({}, { status: 201 });
      throw new Error(`unexpected ${url}`);
    });
    vi.stubGlobal('fetch', fetch);
    const artifact = mod();
    await minecraftMod.pack(artifact, ctx);
    const uploadCtx: UploadContext = {
      githubToken: 'gh-token',
      owner: 'org',
      repo: 'my-mod',
      releaseId: 77,
      uploadUrl: 'https://uploads.github.com/repos/org/my-mod/releases/77/assets{?name,label}',
      workspaceRoot: root,
    };

    await minecraftMod.upload(artifact, uploadCtx);

    const calls = fetch.mock.calls as unknown as Call[];
    expect(calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)).toEqual([
      'GET https://api.github.com/repos/org/my-mod/releases/77/assets?per_page=100',
      'DELETE https://api.github.com/repos/org/my-mod/releases/assets/9',
      'POST https://uploads.github.com/repos/org/my-mod/releases/77/assets?name=my_mod-1.2.0.jar',
    ]);
    expect(calls[2]![1].headers).toMatchObject({ 'Content-Type': 'application/java-archive' });
  });
});

describe('publish', () => {
  const publishCtx = (projectVersion: string) => ({
    workspaceRoot: root,
    projectVersion,
    floatingTags: [],
  });

  it('publishes the downloaded jar to the registry with the changelog section', async () => {
    await mkdir(join(root, '.artifacts'));
    await writeFile(join(root, '.artifacts', 'my_mod-1.2.0.jar'), 'downloaded jar');
    await writeFile(join(project, 'CHANGELOG.md'), '## 1.2.0\n- New.\n');
    const artifact = mod({ changelog: 'CHANGELOG.md' });
    await minecraftMod.pack(artifact, ctx);
    vi.stubEnv('MODRINTH_TOKEN', 'mrp_token');
    const fetch = vi.fn(async (url: string) =>
      url.endsWith('/v2/project/AbCd1234')
        ? Response.json({ id: 'AbCd1234' })
        : Response.json({ id: 'NewVer01' }),
    );
    vi.stubGlobal('fetch', fetch);

    await minecraftMod.publish(
      artifact,
      { type: 'modrinth', auth: 'MODRINTH_TOKEN' },
      publishCtx('1.2.0'),
    );

    const [, init] = (fetch.mock.calls as unknown as Call[]).at(-1)!;
    const form = init.body as FormData;
    expect(JSON.parse(form.get('data') as string)).toMatchObject({ changelog: '- New.' });
    expect(await (form.get('file') as File).text()).toBe('downloaded jar');
  });

  it('refuses a .build.* version, whatever the registry', async () => {
    await expect(
      minecraftMod.publish(
        mod({ fileName: 'my_mod.jar' }),
        { type: 'modrinth', auth: 'MODRINTH_TOKEN' },
        publishCtx('1.2.0-feature.x.build.7'),
      ),
    ).rejects.toThrow('Refusing to publish build version 1.2.0-feature.x.build.7 to modrinth');
  });
});

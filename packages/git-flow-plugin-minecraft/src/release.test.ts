import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { changelogSection, releaseType, resolveChangelog } from './release.js';
import type { MinecraftModArtifact } from './types.js';

describe('releaseType', () => {
  it.each([
    ['1.2.0', 'release'],
    ['1.2.0+build.5', 'release'],
    ['0.1.0-alpha.0', 'alpha'],
    ['2.0.0-feature.new-ui.alpha.3', 'alpha'],
    ['1.2.0-beta.1', 'beta'],
    ['1.2.0-rc.2', 'beta'],
  ])('%s is %s', (version, type) => {
    expect(releaseType(version)).toBe(type);
  });
});

const CHANGELOG = `# Changelog

## [1.2.0] - 2026-12-01

### Added
- Teleporter pads.

## 1.2.0-alpha.1

- First alpha.

## v1.1.0
- Older.
`;

describe('changelogSection', () => {
  it('returns the body of the version heading, up to the next one', () => {
    expect(changelogSection(CHANGELOG, '1.2.0')).toBe('### Added\n- Teleporter pads.');
  });

  it('matches a prerelease version exactly, and a v-prefixed heading', () => {
    expect(changelogSection(CHANGELOG, '1.2.0-alpha.1')).toBe('- First alpha.');
    expect(changelogSection(CHANGELOG, '1.1.0')).toBe('- Older.');
  });

  it('does not take a longer version for a shorter one', () => {
    expect(changelogSection('## 1.2.0-alpha.1\n- x', '1.2.0')).toBeUndefined();
  });

  it('is undefined when the version has no section', () => {
    expect(changelogSection(CHANGELOG, '9.9.9')).toBeUndefined();
  });
});

describe('resolveChangelog', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
    dir = undefined;
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const artifact = (extra: Partial<MinecraftModArtifact>) =>
    ({ type: 'minecraft-mod', name: 'My Mod', ...extra }) as MinecraftModArtifact;

  it("uses the changelog file's section for the version", async () => {
    dir = await mkdtemp(join(tmpdir(), 'changelog-'));
    await writeFile(join(dir, 'CHANGELOG.md'), CHANGELOG);

    await expect(
      resolveChangelog(artifact({ changelogPath: 'CHANGELOG.md' }), '1.2.0', dir),
    ).resolves.toBe('### Added\n- Teleporter pads.');
  });

  it("defaults to GitHub's generated release notes", async () => {
    vi.stubEnv('GITHUB_TOKEN', 'gh-token');
    vi.stubEnv('GITHUB_REPOSITORY', 'org/my-mod');
    vi.stubEnv('GITHUB_SHA', 'abc123');
    const fetch = vi.fn(async () => Response.json({ name: 'v1.2.0', body: "## What's Changed" }));
    vi.stubGlobal('fetch', fetch);

    await expect(
      resolveChangelog(artifact({ releaseTag: '@org/my-mod/v1.2.0' }), '1.2.0', '/unused'),
    ).resolves.toBe("## What's Changed");

    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.github.com/repos/org/my-mod/releases/generate-notes');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      tag_name: '@org/my-mod/v1.2.0',
      target_commitish: 'abc123',
    });
  });
});

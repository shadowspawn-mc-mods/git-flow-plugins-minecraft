import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { generateReleaseNotes } from './github.js';
import type { MinecraftModArtifact } from './types.js';

/** Modrinth's and CurseForge's release channel for a semver version. */
export function releaseType(version: string): 'alpha' | 'beta' | 'release' {
  const core = version.split('+')[0]!;
  const dash = core.indexOf('-');
  if (dash === -1) return 'release';
  const identifiers = core.slice(dash + 1).split('.');
  return identifiers.includes('beta') || identifiers.includes('rc') ? 'beta' : 'alpha';
}

/**
 * The body of a changelog's `## <version>` section, or undefined. The heading
 * may wrap the version in brackets, prefix it with `v`, or follow it with a date:
 * `## 1.2.0`, `## [1.2.0] - 2026-01-31`, `## v1.2.0`.
 */
export function changelogSection(text: string, version: string): string | undefined {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const heading = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(\\s|$)`);
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return undefined;
  const next = lines.findIndex((line, i) => i > start && /^##\s/.test(line));
  return lines
    .slice(start + 1, next === -1 ? undefined : next)
    .join('\n')
    .trim();
}

/**
 * The changelog to publish: the version's section of the artifact's changelog
 * file, or else GitHub's generated release notes for the release.
 */
export async function resolveChangelog(
  artifact: MinecraftModArtifact,
  version: string,
  workspaceRoot: string,
): Promise<string> {
  if (artifact.changelogPath) {
    const text = await readFile(join(workspaceRoot, artifact.changelogPath), 'utf-8');
    const section = changelogSection(text, version);
    if (section === undefined) {
      throw new Error(`${artifact.changelogPath} has no '## ${version}' section`);
    }
    return section;
  }
  if (!artifact.releaseTag) {
    throw new Error(`minecraft-mod '${artifact.name}' has no releaseTag; was pack run?`);
  }
  return generateReleaseNotes(artifact.releaseTag);
}

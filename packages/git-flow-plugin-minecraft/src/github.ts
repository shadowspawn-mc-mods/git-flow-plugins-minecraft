/**
 * The GitHub API calls the plugin makes. It cannot use git-flow's own helpers:
 * a plugin imports only types from git-flow (see index.ts).
 *
 * Upload runs with git-flow's UploadContext. Everything else runs in the
 * publish job and reads GitHub Actions' environment: GITHUB_TOKEN,
 * GITHUB_REPOSITORY and GITHUB_SHA.
 */

import { readFile } from 'node:fs/promises';
import type { UploadContext } from '@cpdevtools/git-flow/artifacts';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; the publish job must provide it`);
  return value;
}

async function github(path: string, init: RequestInit = {}, token = env('GITHUB_TOKEN')) {
  const api = process.env.GITHUB_API_URL ?? 'https://api.github.com';
  return fetch(`${api}${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      ...init.headers,
    },
  });
}

async function check(response: Response, what: string): Promise<Response> {
  if (!response.ok) {
    throw new Error(`${what} failed: HTTP ${response.status} ${await response.text()}`);
  }
  return response;
}

/** GitHub's generated release notes for a release that has not been tagged yet. */
export async function generateReleaseNotes(tagName: string): Promise<string> {
  const response = await github(`/repos/${env('GITHUB_REPOSITORY')}/releases/generate-notes`, {
    method: 'POST',
    body: JSON.stringify({ tag_name: tagName, target_commitish: env('GITHUB_SHA') }),
  });
  await check(response, `Generating release notes for ${tagName}`);
  return ((await response.json()) as { body: string }).body;
}

export async function tagExists(tag: string): Promise<boolean> {
  const response = await github(`/repos/${env('GITHUB_REPOSITORY')}/git/ref/tags/${tag}`);
  if (response.status === 404) return false;
  await check(response, `Looking up tag ${tag}`);
  return true;
}

/** Create a tag at the commit being released. Fails if the tag exists. */
export async function createTag(tag: string): Promise<void> {
  const response = await github(`/repos/${env('GITHUB_REPOSITORY')}/git/refs`, {
    method: 'POST',
    body: JSON.stringify({ ref: `refs/tags/${tag}`, sha: env('GITHUB_SHA') }),
  });
  await check(response, `Creating tag ${tag}`);
}

export async function deleteTag(tag: string): Promise<void> {
  const response = await github(`/repos/${env('GITHUB_REPOSITORY')}/git/refs/tags/${tag}`, {
    method: 'DELETE',
  });
  await check(response, `Deleting tag ${tag}`);
}

/**
 * Attach a file to the draft release, replacing an asset of the same name left
 * by an earlier attempt (as git-flow's own upload does: the file was rebuilt).
 */
export async function uploadReleaseAsset(
  ctx: UploadContext,
  filePath: string,
  name: string,
  contentType: string,
): Promise<void> {
  const release = `/repos/${ctx.owner}/${ctx.repo}/releases`;
  const listed = await check(
    await github(`${release}/${ctx.releaseId}/assets?per_page=100`, {}, ctx.githubToken),
    `Listing assets of release ${ctx.releaseId}`,
  );
  const stale = ((await listed.json()) as Array<{ id: number; name: string }>).find(
    (asset) => asset.name === name,
  );
  if (stale) {
    console.log(`  ♻️  ${name} exists from a previous attempt — replacing`);
    await check(
      await github(`${release}/assets/${stale.id}`, { method: 'DELETE' }, ctx.githubToken),
      `Deleting asset ${name}`,
    );
  }

  const url = new URL(ctx.uploadUrl.replace(/\{.*\}$/, ''));
  url.searchParams.set('name', name);
  const response = await fetch(url.toString(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${ctx.githubToken}`, 'Content-Type': contentType },
    body: await readFile(filePath),
  });
  await check(response, `Uploading ${name}`);
  console.log(`  ✓ Uploaded ${name}`);
}

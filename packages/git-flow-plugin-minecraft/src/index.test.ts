import { loadPlugins } from '@cpdevtools/git-flow/artifacts';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const packageDir = resolve(import.meta.dirname, '..');
let workspace: string | undefined;

afterEach(async () => {
  if (workspace) await rm(workspace, { recursive: true, force: true });
  workspace = undefined;
});

// Loads the built package the way a release does: installed in a workspace and
// found by git-flow's own discovery. Catches a dist whose default export git-flow
// cannot read (a CJS build hands import() `{ default: { default: plugin } }`).
it('is discovered and loaded by git-flow as a plugin', async () => {
  const { name } = JSON.parse(await readFile(join(packageDir, 'package.json'), 'utf-8')) as {
    name: string;
  };

  workspace = await mkdtemp(join(tmpdir(), 'git-flow-plugin-'));
  await writeFile(
    join(workspace, 'package.json'),
    JSON.stringify({ name: 'mod-workspace', devDependencies: { [name]: '*' } }),
  );
  const installed = join(workspace, 'node_modules', name);
  await mkdir(dirname(installed), { recursive: true });
  await symlink(packageDir, installed, 'dir');

  const loaded = await loadPlugins({ workspaceRoot: workspace });

  expect(loaded.map((p) => p.name)).toEqual([name]);
});

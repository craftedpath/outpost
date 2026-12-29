import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beginFileCheckpoint, checkpointChanges, CHECKPOINT_REF_PREFIX, migrateCheckpointRefs, parseTreeDiff, pruneCheckpointRefs, restoreFileCheckpoint, snapshotTree } from '../electron/code/file-checkpoints.mjs';
import { sweepThreadWorktrees } from '../electron/code/worktrees.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });

async function repository() {
  const root = await mkdtemp(join(tmpdir(), 'orbit-checkpoint-repo-'));
  git(root, 'init', '-q');
  git(root, 'config', 'user.email', 'test@example.com');
  git(root, 'config', 'user.name', 'Test');
  await writeFile(join(root, 'kept.txt'), 'original\n');
  await writeFile(join(root, 'edited.txt'), 'before run\n');
  await writeFile(join(root, 'removed.txt'), 'will be deleted\n');
  await writeFile(join(root, '.gitignore'), 'ignored.log\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  await writeFile(join(root, 'staged.txt'), 'staged by the user\n');
  git(root, 'add', 'staged.txt');
  return root;
}

test('a run checkpoint lists its changes and undoes only those, leaving HEAD and the index alone', async () => {
  const root = await repository();
  try {
    const head = git(root, 'rev-parse', 'HEAD');
    const indexBefore = git(root, 'diff', '--cached', '--name-only');
    const run = await beginFileCheckpoint(join(root), 'run-1');
    await writeFile(join(root, 'edited.txt'), 'changed by run\n');
    await rm(join(root, 'removed.txt'));
    await mkdir(join(root, 'new'), { recursive: true });
    await writeFile(join(root, 'new', 'created.txt'), 'created by run\n');
    await writeFile(join(root, 'ignored.log'), 'never captured\n');
    const checkpoint = await run.finish();
    assert.ok(checkpoint.before && checkpoint.after);

    const changes = await checkpointChanges(root, [checkpoint]);
    assert.equal(changes.available, true);
    assert.deepEqual(changes.files.map((file) => [file.path, file.status]).sort(), [['edited.txt', 'modified'], ['new/created.txt', 'added'], ['removed.txt', 'deleted']]);

    const result = await restoreFileCheckpoint(root, [checkpoint]);
    assert.deepEqual(result.restored.sort(), ['edited.txt', 'new/created.txt', 'removed.txt']);
    assert.equal(await readFile(join(root, 'edited.txt'), 'utf8'), 'before run\n');
    assert.equal(await readFile(join(root, 'removed.txt'), 'utf8'), 'will be deleted\n');
    await assert.rejects(stat(join(root, 'new', 'created.txt')));
    assert.equal(await readFile(join(root, 'ignored.log'), 'utf8'), 'never captured\n');
    assert.equal(await readFile(join(root, 'staged.txt'), 'utf8'), 'staged by the user\n');
    assert.equal(git(root, 'rev-parse', 'HEAD'), head);
    assert.equal(git(root, 'diff', '--cached', '--name-only'), indexBefore);
    assert.equal(git(root, 'branch', '--list').trim().split('\n').length, 1);
    assert.deepEqual(git(root, 'for-each-ref', '--format=%(refname)', CHECKPOINT_REF_PREFIX).trim().split('\n').sort(), [`${CHECKPOINT_REF_PREFIX}run-1/after`, `${CHECKPOINT_REF_PREFIX}run-1/before`]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('files the user changed after the run are left alone', async () => {
  const root = await repository();
  try {
    const run = await beginFileCheckpoint(root, 'run-2');
    await writeFile(join(root, 'edited.txt'), 'changed by run\n');
    await writeFile(join(root, 'kept.txt'), 'changed by run too\n');
    const checkpoint = await run.finish();
    await writeFile(join(root, 'kept.txt'), 'then changed by the user\n');

    const changes = await checkpointChanges(root, [checkpoint]);
    assert.deepEqual(changes.files.find((file) => file.path === 'kept.txt').changedSince, true);
    const result = await restoreFileCheckpoint(root, [checkpoint]);
    assert.deepEqual(result.restored, ['edited.txt']);
    assert.deepEqual(result.skipped.map((entry) => entry.path), ['kept.txt']);
    assert.equal(await readFile(join(root, 'kept.txt'), 'utf8'), 'then changed by the user\n');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('folders outside Git have no checkpoints', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'orbit-checkpoint-plain-'));
  try {
    assert.equal(await beginFileCheckpoint(folder, 'run-3'), null);
    assert.deepEqual(await checkpointChanges(folder, []), { available: false, files: [] });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('opening an old repo ports complete checkpoint pairs and saved undo still works after Git cleanup', async (t) => {
  const root = await repository();
  t.after(() => rm(root, { recursive: true, force: true }));
  const head = git(root, 'rev-parse', 'HEAD');
  const index = git(root, 'write-tree');
  const before = git(root, 'commit-tree', index.trim(), '-m', 'Orbit checkpoint before old').trim();
  await writeFile(join(root, 'edited.txt'), 'previous run\n');
  const after = git(root, 'commit-tree', await snapshotTree(root), '-m', 'Orbit checkpoint after old').trim();
  const legacy = 'refs/orbit/checkpoints/old/';
  git(root, 'update-ref', legacy + 'before', before);
  git(root, 'update-ref', legacy + 'after', after);
  const saved = { root: git(root, 'rev-parse', '--show-toplevel').trim(), before, after };
  const folder = join(root, 'nested');
  await mkdir(folder);
  await sweepThreadWorktrees(folder, { worktreesDir: join(root, 'worktrees') });
  assert.equal(git(root, 'for-each-ref', legacy), '');
  assert.equal(git(root, 'rev-parse', 'refs/outpost/checkpoints/old/after').trim(), after);
  assert.equal(await migrateCheckpointRefs(root), 0);
  git(root, 'gc', '--prune=now', '-q');
  assert.equal(git(root, 'rev-parse', 'HEAD'), head);
  assert.equal(git(root, 'write-tree'), index);
  assert.equal((await checkpointChanges(root, [saved])).available, true);
  assert.deepEqual((await restoreFileCheckpoint(root, [saved])).restored, ['edited.txt']);
  assert.equal(await readFile(join(root, 'staged.txt'), 'utf8'), 'staged by the user\n');
  assert.equal(await readFile(join(root, 'edited.txt'), 'utf8'), 'before run\n');
});

test('migration leaves in-flight runs and conflicting IDs intact and retries completed runs', async (t) => {
  const root = await repository();
  t.after(() => rm(root, { recursive: true, force: true }));
  const legacy = 'refs/orbit/checkpoints/';
  const current = 'refs/outpost/checkpoints/';
  for (const suffix of ['pending/before', 'busy/before', 'busy/after']) git(root, 'update-ref', legacy + suffix, 'HEAD');
  git(root, 'update-ref', current + 'busy/before', 'HEAD');
  const original = git(root, 'show-ref');
  assert.equal(await migrateCheckpointRefs(root), 0);
  assert.equal(git(root, 'show-ref'), original);
  git(root, 'update-ref', legacy + 'pending/after', 'HEAD');
  assert.equal(await migrateCheckpointRefs(root), 1);
  assert.equal(git(root, 'for-each-ref', legacy + 'busy').trim().split('\n').length, 2);
  assert.equal(git(root, 'for-each-ref', current + 'pending').trim().split('\n').length, 2);
});

test('old checkpoint refs are pruned to the newest', async () => {
  const root = await repository();
  try {
    for (const id of ['a', 'b', 'c']) await (await beginFileCheckpoint(root, id)).finish();
    await pruneCheckpointRefs(root, 2);
    assert.equal(git(root, 'for-each-ref', CHECKPOINT_REF_PREFIX).trim().split('\n').length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('tree diff output parses into entries', () => {
  const output = ':100644 100644 aaa bbb M\0src/a.js\0:000000 100644 000 ccc A\0new file.txt\0';
  assert.deepEqual(parseTreeDiff(output).map((entry) => [entry.path, entry.status, entry.oldMode]), [['src/a.js', 'M', '100644'], ['new file.txt', 'A', '000000']]);
});

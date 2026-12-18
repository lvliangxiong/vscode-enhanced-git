import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const { ChangesView } = require('../out/extension/views/changes-view');
const {
  git,
  branchFiles,
  commitLocalFiles,
  selectionDetails,
} = require('../out/extension/git/index');
function fixture(workspaceState = undefined) {
  const commands = new Map(),
    contexts = new Map(),
    messages = [],
    errors = [],
    contextCalls = [],
    focus = [],
    calls = [],
    snapshots = new Map();
  const vscode = {
    Uri: {
      from: (value) => ({
        ...value,
        toString: () => `${value.scheme}:${value.path}?${value.query}`,
      }),
    },
    commands: {
      registerCommand: (name, fn) => commands.set(name, fn),
      executeCommand: async (name, ...args) => {
        calls.push([name, ...args]);
        if (name === 'setContext') {
          contexts.set(args[0], args[1]);
          contextCalls.push(args);
        } else focus.push(name);
      },
    },
    window: { showErrorMessage: async (message) => errors.push(message) },
  };
  const view = new ChangesView(vscode, { subscriptions: [], workspaceState }, snapshots);
  view.view = { webview: { postMessage: async (message) => messages.push(message) } };
  view.ready = true;
  return {
    view,
    contexts,
    messages,
    errors,
    focus,
    contextCalls,
    commands,
    calls,
    snapshots,
    reset: () => commands.get('vscode-enhanced-git.changes.reset')(),
    refresh: () => commands.get('vscode-enhanced-git.changes.refresh')(),
  };
}
test('refresh rereads branch tips and working tree without focusing or replacing the view', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vscode-enhanced-git-refresh-comparison-'));
  try {
    await git(root, ['init', '-b', 'main']);
    await git(root, ['config', 'user.name', 'Fixture']);
    await git(root, ['config', 'user.email', 'fixture@example.com']);
    const commit = async (message) => {
      await git(root, ['add', '.']);
      await git(root, ['-c', 'commit.gpgsign=false', 'commit', '-m', message]);
    };
    await fs.writeFile(path.join(root, 'base.txt'), 'base');
    await commit('base');
    await git(root, ['branch', 'other']);
    const f = fixture();
    await f.refresh();
    assert.equal(f.messages.length, 0);
    await f.view.show(root, () => branchFiles(root, ['refs/heads/other', 'refs/heads/main']));
    const old = f.view.comparison;
    await fs.writeFile(path.join(root, 'new.txt'), 'new');
    await commit('new');
    await f.refresh();
    assert.equal(f.view.comparison.files[0].path, 'new.txt');
    assert.notEqual(f.view.comparison.pair[1].hash, old.pair[1].hash);
    assert.equal(f.messages.at(-1).previousId, old.id);
    assert.notEqual(f.view.comparison.id, old.id);
    assert.deepEqual(f.focus, ['vscode-enhanced-git.changes.focus']);
    const hash = f.view.comparison.pair[1].hash;
    await f.view.show(root, () => commitLocalFiles(root, hash));
    await fs.writeFile(path.join(root, 'base.txt'), 'working tree edit');
    await f.refresh();
    assert.equal(f.view.comparison.files[0].path, 'base.txt');
    assert.equal(f.view.comparison.files[0].after.workingTree, true);
    assert.equal(f.contexts.get('vscode-enhanced-git.changes.refreshing'), false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test('reset clears the comparison and ignores an in-flight refresh or new comparison', async () => {
  const f = fixture(),
    result = { pair: [{ name: 'a' }, { name: 'b' }], files: [] };
  await f.view.show('/repo', async () => result);
  let finish;
  f.view.active.load = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const pendingRefresh = f.refresh();
  await new Promise(setImmediate);
  await f.reset();
  const cleared = f.messages.at(-1);
  assert.equal(cleared.type, 'branchChanges');
  assert.equal(cleared.pair, undefined);
  assert.equal(f.view.view.description, undefined);
  assert.equal(f.view.active, undefined);
  assert.equal(f.contexts.get('vscode-enhanced-git.changes.hasComparison'), false);
  assert.equal(f.contexts.get('vscode-enhanced-git.changes.refreshing'), false);
  finish(result);
  await pendingRefresh;
  await f.refresh();
  assert.equal(f.messages.at(-1), cleared);
  assert.equal(f.view.comparison, undefined);
  const pendingShow = f.view.show(
    '/repo',
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await new Promise(setImmediate);
  await f.reset();
  finish(result);
  await pendingShow;
  assert.equal(f.view.comparison, undefined);
  assert.deepEqual(f.focus, ['vscode-enhanced-git.changes.focus']);
});

test('a stale refresh cannot clear the busy state of a newer refresh after reset', async () => {
  const f = fixture(),
    result = { pair: [{ name: 'a' }, { name: 'b' }], files: [] };
  await f.view.show('/old', async () => result);
  let failOld, finishNew;
  f.view.active.load = () =>
    new Promise((_resolve, reject) => {
      failOld = reject;
    });
  const old = f.refresh();
  await new Promise(setImmediate);
  await f.reset();
  await f.view.show('/new', async () => result);
  f.view.active.load = () =>
    new Promise((resolve) => {
      finishNew = resolve;
    });
  const current = f.refresh();
  await new Promise(setImmediate);
  failOld(Error('stale failure'));
  await old;
  assert.equal(f.contexts.get('vscode-enhanced-git.changes.refreshing'), true);
  assert.deepEqual(f.errors, []);
  finishNew(result);
  await current;
  assert.equal(f.view.comparison.root, '/new');
  assert.equal(f.contexts.get('vscode-enhanced-git.changes.refreshing'), false);
});

test('expansion changes only its context and does not wait for remote context updates', async () => {
  const f = fixture();
  let reads = 0;
  await f.view.show('/repo', async () => {
    reads++;
    return { pair: [{ name: 'a' }, { name: 'b' }], files: [] };
  });
  f.view.hasFolders = true;
  await f.view.updateContexts();
  f.contextCalls.length = 0;
  await f.view.updateContexts();
  assert.equal(f.contextCalls.length, 0);
  let finishContext;
  f.view.vscode.commands.executeCommand = () =>
    new Promise((resolve) => {
      finishContext = resolve;
    });
  const pending = f.commands.get('vscode-enhanced-git.changes.toggleExpansion')();
  assert.deepEqual(f.messages.at(-1), {
    type: 'comparisonAction',
    action: 'expansion',
    expanded: true,
  });
  finishContext();
  await pending;
  assert.equal(reads, 1);
});
test('refresh deduplicates clicks, ignores replaced comparisons, and preserves results on failure', async () => {
  const f = fixture(),
    result = { pair: [{ name: 'a' }, { name: 'b' }], files: [] };
  let calls = 0,
    finish;
  await f.view.show('/first', async () => {
    calls++;
    return calls === 1
      ? result
      : await new Promise((resolve) => {
          finish = resolve;
        });
  });
  const pending = f.refresh();
  await new Promise(setImmediate);
  await f.refresh();
  assert.equal(calls, 2);
  await f.view.show('/second', async () => result);
  const second = f.view.comparison;
  finish(result);
  await pending;
  assert.equal(f.view.comparison, second);
  f.view.active.load = async () => {
    throw Error('branch missing');
  };
  await f.refresh();
  assert.equal(f.view.comparison, second);
  assert.deepEqual(f.errors, ['Enhanced Git: branch missing']);
  assert.equal(f.contexts.get('vscode-enhanced-git.changes.refreshing'), false);
});

test('selection sidebar retains fixed commits and opens actual per-file revisions across gaps and renames', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vscode-enhanced-git-sidebar-selection-'));
  try {
    await git(root, ['init', '-b', 'main']);
    await git(root, ['config', 'user.name', 'Fixture']);
    await git(root, ['config', 'user.email', 'fixture@example.com']);
    const commit = async (subject: string) => {
      await git(root, ['add', '.']);
      await git(root, ['-c', 'commit.gpgsign=false', 'commit', '-m', subject]);
      return (await git(root, ['rev-parse', 'HEAD'])).trim();
    };
    await fs.writeFile(path.join(root, 'old.txt'), 'original\n');
    await fs.writeFile(path.join(root, 'gone.txt'), 'deleted later\n');
    const base = await commit('base');
    await git(root, ['mv', 'old.txt', 'renamed.txt']);
    const first = await commit('rename');
    await fs.writeFile(path.join(root, 'renamed.txt'), 'not selected\n');
    await fs.writeFile(path.join(root, 'unselected.txt'), 'not selected\n');
    await commit('gap');
    await fs.writeFile(path.join(root, 'last.txt'), 'selected addition\n');
    await fs.unlink(path.join(root, 'gone.txt'));
    const last = await commit('selected addition and deletion');
    const hashes = [last, first],
      f = fixture();
    let loads = 0;
    await f.view.show(root, async () => {
      loads++;
      const selection = await selectionDetails(root, hashes);
      return {
        kind: 'selection',
        commits: selection.items.map((item) => ({ hash: item.hash, subject: item.message })),
        files: selection.files,
      };
    });
    const initial = f.view.comparison;
    assert.equal(f.view.view.description, `${initial.files.length} files`);
    assert.equal(f.messages.at(-1).type, 'selectionChanges');
    assert.equal(f.messages.at(-1).pair, undefined);
    assert.deepEqual(
      initial.commits.map((commit) => commit.hash),
      hashes,
    );
    assert.equal(
      initial.files.some((file) => file.path === 'unselected.txt'),
      false,
    );
    const renamed = initial.files.find((file) => file.path === 'renamed.txt');
    await f.view.openFile({ id: initial.id, index: renamed.index });
    const diff = f.calls.at(-1);
    assert.equal(diff[0], 'vscode.diff');
    assert.equal(diff[1].path, '/old.txt');
    assert.equal(diff[2].path, '/renamed.txt');
    assert.equal(f.snapshots.get(diff[1].toString()), 'original\n');
    assert.equal(f.snapshots.get(diff[2].toString()), 'original\n');
    assert.equal(diff[3], `old.txt → renamed.txt (${base.slice(0, 8)} ↔ ${first.slice(0, 8)})`);
    const added = initial.files.find((file) => file.path === 'last.txt');
    await f.view.openFile({ id: initial.id, index: added.index });
    const addedDiff = f.calls.at(-1);
    assert.equal(f.snapshots.get(addedDiff[1].toString()), '');
    assert.equal(f.snapshots.get(addedDiff[2].toString()), 'selected addition\n');
    assert.equal(addedDiff[3], `last.txt (Absent ↔ ${last.slice(0, 8)})`);
    const deleted = initial.files.find((file) => file.path === 'gone.txt');
    await f.view.openFile({ id: initial.id, index: deleted.index });
    const deletedDiff = f.calls.at(-1);
    assert.equal(f.snapshots.get(deletedDiff[1].toString()), 'deleted later\n');
    assert.equal(f.snapshots.get(deletedDiff[2].toString()), '');
    assert.ok(deletedDiff[3].endsWith(' ↔ Absent)'));

    await fs.writeFile(path.join(root, 'last.txt'), 'new branch tip\n');
    await commit('after selection');
    await f.refresh();
    assert.equal(loads, 2);
    assert.deepEqual(
      f.view.comparison.commits.map((commit) => commit.hash),
      hashes,
    );
    assert.deepEqual(f.view.comparison.files, initial.files);
    assert.equal(f.messages.at(-1).previousId, initial.id);
    const calls = f.calls.length;
    await f.view.openFile({ id: initial.id, index: renamed.index });
    assert.equal(f.calls.length, calls, 'stale selection clicks are ignored after refresh');
    await f.reset();
    assert.equal(f.messages.at(-1).type, 'branchChanges');
    assert.equal(f.messages.at(-1).commits, undefined);
    assert.equal(f.contexts.get('vscode-enhanced-git.changes.hasComparison'), false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('File Diffs switches repositories, refreshes only the active group and closes it independently', async () => {
  const f = fixture();
  let loads = 0;
  await f.view.show('/first', async () => ({
    pair: [{ name: 'main' }, { name: 'release' }],
    files: [],
    version: ++loads,
  }));
  assert.equal(f.view.view.description, 'main ↔ release');
  f.view.setRepositories(['/first', '/second']);
  assert.equal(f.view.view.description, 'first · main ↔ release');
  f.view.setRepositories(['/first']);
  const first = f.messages.at(-1).id;
  await f.view.show('/second', async () => ({
    kind: 'selection',
    commits: [{ hash: 'a'.repeat(40), subject: 'Fix' }],
    files: [],
  }));
  const second = f.messages.at(-1).id;
  const groups = f.messages.at(-1).groups;
  assert.deepEqual(
    groups.map((g) => g.id),
    [second, first],
  );
  assert.match(groups[0].label, /second.*aaaaaaaa.*Fix/);
  assert.match(groups[1].label, /first.*main ↔ release/);
  assert.equal(f.view.view.description, 'second · 0 files');
  const pick = f.commands.get('vscode-enhanced-git.changes.pick');
  assert.equal(f.contexts.get('vscode-enhanced-git.changes.multiple'), true);
  f.view.vscode.window.showQuickPick = async () => undefined;
  await pick();
  assert.equal(f.view.comparison.id, second);
  f.view.vscode.window.showQuickPick = async (items, options) => {
    assert.equal(options.matchOnDetail, true);
    assert.match(items[0].description, /Current/);
    assert.equal(items[0].label, 'second · aaaaaaaa Fix');
    assert.equal(items[1].label, 'first · main ↔ release');
    assert.equal(items[1].detail, '/first');
    return items[1];
  };
  await pick();
  assert.equal(f.messages.at(-1).repository, '/first');
  assert.equal(loads, 1);
  await f.refresh();
  assert.equal(loads, 2);
  const refreshed = f.messages.at(-1);
  assert.equal(refreshed.previousId, first);
  assert.deepEqual(
    refreshed.groups.map((g) => g.id),
    [second, refreshed.id],
  );
  await f.view.closeGroup(first);
  assert.equal(f.messages.at(-1), refreshed);
  assert.equal(f.view.view.description, 'first · main ↔ release');
  await f.commands.get('vscode-enhanced-git.changes.close')();
  assert.equal(f.messages.at(-1).id, second);
  assert.equal(f.messages.at(-1).type, 'selectionChanges');
  assert.equal(f.messages.at(-1).groups.length, 1);
  assert.equal(f.contexts.get('vscode-enhanced-git.changes.multiple'), false);
  f.view.vscode.window.showQuickPick = () =>
    assert.fail('Single comparison must not open a picker');
  await pick();
  assert.deepEqual(f.errors, []);
  await f.reset();
  assert.deepEqual(f.messages.at(-1).groups, []);
});

test('a late comparison stays available without displacing the newer one', async () => {
  const f = fixture();
  let complete;
  const result = { pair: [{ name: 'a' }, { name: 'b' }], files: [] };
  const slow = f.view.show(
    '/slow',
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  await f.view.show('/fast', async () => result);
  complete(result);
  await slow;
  assert.equal(f.messages.at(-1).repository, '/fast');
  assert.deepEqual(
    f.messages.at(-1).groups.map((group) => group.repository),
    ['/fast', '/slow'],
  );
});

test('File Diffs restores workspace groups on demand and remembers switches, close and clear', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'enhanced-git-restore-'));
  const storage = new Map();
  const state = {
    get: (key) => storage.get(key),
    update: async (key, value) => {
      if (value === undefined) storage.delete(key);
      else storage.set(key, JSON.parse(JSON.stringify(value)));
    },
  };
  try {
    await git(root, ['init', '-b', 'main']);
    await git(root, ['config', 'user.name', 'Fixture']);
    await git(root, ['config', 'user.email', 'fixture@example.com']);
    const file = path.join(root, 'example.txt');
    await fs.writeFile(file, 'base');
    await git(root, ['add', '.']);
    await git(root, ['-c', 'commit.gpgsign=false', 'commit', '-m', 'base']);
    const hash = (await git(root, ['rev-parse', 'HEAD'])).trim();
    await git(root, ['branch', 'base']);
    const refs = ['refs/heads/base', 'HEAD'];
    const initial = fixture(state);
    await initial.view.show(root, () => branchFiles(root, refs), refs);
    const first = initial.view.comparison.id;
    await initial.view.show(root, () => commitLocalFiles(root, hash));
    await initial.view.show(root, async () => ({
      kind: 'selection',
      commits: [{ hash, subject: 'base' }],
      files: (await selectionDetails(root, [hash])).files,
    }));
    await initial.view.switchGroup(first);
    assert.ok(!JSON.stringify([...storage.values()]).includes('example.txt'));
    await fs.writeFile(file, 'updated');
    await git(root, ['-c', 'commit.gpgsign=false', 'commit', '-am', 'update']);
    const restored = fixture(state);
    await restored.view.present();
    assert.deepEqual(restored.focus, []);
    assert.equal(restored.view.comparison.files[0].path, 'example.txt');
    const groups = restored.messages.at(-1).groups;
    assert.equal(groups.length, 3);
    assert.equal(groups[2].id, restored.view.comparison.id);
    await restored.view.switchGroup(groups[0].id);
    assert.equal(restored.view.comparison.commits[0].hash, hash);
    assert.equal(restored.view.comparison.files[0].status, 'A');
    await restored.view.closeGroup(restored.view.comparison.id);
    assert.equal(restored.view.comparison.files[0].after.workingTree, true);
    await fs.writeFile(file, 'base');
    const reopened = fixture(state);
    await reopened.view.present();
    assert.equal(reopened.messages.at(-1).groups.length, 2);
    assert.equal(reopened.view.comparison.pair[1].kind, 'workingTree');
    assert.equal(reopened.view.comparison.files.length, 0);
    await git(root, ['branch', '-D', 'base']);
    await assert.rejects(
      reopened.view.switchGroup(reopened.messages.at(-1).groups[1].id),
      /no longer exists/,
    );
    assert.match(reopened.messages.at(-1).restoreMessage, /Refresh to retry/);
    assert.equal(reopened.messages.at(-1).groups.length, 2);
    await git(root, ['branch', 'base', hash]);
    await reopened.refresh();
    assert.equal(reopened.messages.at(-1).restoreMessage, undefined);
    assert.equal(reopened.view.comparison.files[0].path, 'example.txt');
    await reopened.reset();
    assert.equal(fixture(state).view.comparison, undefined);
    assert.equal(storage.size, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

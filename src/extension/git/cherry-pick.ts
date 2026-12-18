import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { listWorktrees } from './branch-update';
import { git, validHash } from './client';

export interface CherryPickPlan {
  hashes: string[];
  head: string;
  branch: string;
  subjects: string[];
  worktree?: string;
}
async function operationState(root: string) {
  const directory = (await git(root, ['rev-parse', '--absolute-git-dir'])).replace(/\r?\n$/, '');
  const exists = async (name: string) => {
    try {
      await fs.stat(path.join(directory, name));
      return true;
    } catch (error) {
      if (error.code === 'ENOENT') return false;
      throw error;
    }
  };
  const [cherry, merge, rebase, apply, revert, sequencer] = await Promise.all(
    [
      'CHERRY_PICK_HEAD',
      'MERGE_HEAD',
      'rebase-merge',
      'rebase-apply',
      'REVERT_HEAD',
      'sequencer',
    ].map(exists),
  );
  let picking = cherry;
  if (sequencer && !picking) {
    const todo = await fs
      .readFile(path.join(directory, 'sequencer/todo'), 'utf8')
      .catch((error) => {
        if (error.code === 'ENOENT') return '';
        throw error;
      });
    picking = /^pick /m.test(todo);
  }
  return { picking, other: merge || rebase || apply || revert || (sequencer && !picking) };
}
export async function cherryPickPending(root: string): Promise<boolean> {
  return (await operationState(root)).picking;
}
async function checkout(root: string) {
  return {
    head: (await git(root, ['rev-parse', '--verify', 'HEAD'])).trim(),
    branch: (await git(root, ['symbolic-ref', '-q', 'HEAD']).catch(() => '')).trim(),
  };
}
async function requireReady(root: string, allowDirty = false) {
  const state = await operationState(root);
  if (state.picking)
    throw Error('A cherry-pick is already in progress. Continue, Skip or Abort it first.');
  if (state.other)
    throw Error('Finish the existing merge, rebase or revert before cherry-picking.');
  if (!allowDirty && (await git(root, ['status', '--porcelain', '--untracked-files=no'])).trim())
    throw Error('Commit or stash tracked local changes before cherry-picking.');
}
type Target = Pick<CherryPickPlan, 'branch' | 'head' | 'worktree'>;

export async function cherryPickTargets(root: string): Promise<Target[]> {
  const [refs, trees, current] = await Promise.all([
    git(root, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', 'refs/heads/']),
    listWorktrees(root),
    checkout(root),
  ]);
  const targets: Target[] = [];
  for (const line of refs.split('\n')) {
    const [branch, head, symbolic] = line.split('\0');
    if (!branch || symbolic || branch === current.branch) continue;
    const matches = trees.filter((tree) => tree.branch === branch);
    // A forced duplicate checkout cannot be fast-forwarded in both places atomically.
    if (matches.length <= 1) targets.push({ branch, head, worktree: matches[0]?.path });
  }
  return targets;
}

async function checkTarget(root: string, target: Target) {
  const targets = await cherryPickTargets(root);
  const match = targets.find(({ branch }) => branch === target.branch);
  if (!match || match.head !== target.head || match.worktree !== target.worktree)
    throw Error('The target branch changed or its worktree changed. Select Cherry-pick to… again.');
  if (match.worktree) {
    const dir = match.worktree;
    try {
      await requireReady(dir, true);
      const actual = await checkout(dir);
      if (
        actual.branch !== match.branch ||
        actual.head !== match.head ||
        (await git(dir, ['rev-parse', '--show-prefix'])).trim()
      )
        throw Error('The target checkout changed. Select Cherry-pick to… again.');
    } catch (error) {
      throw Error('Target worktree ' + dir + ':\n' + error.message);
    }
  }
}

export async function prepareCherryPick(
  root: string,
  hashes: string[],
  target?: Target,
): Promise<CherryPickPlan> {
  if (!Array.isArray(hashes) || !hashes.length) throw Error('Select commits to cherry-pick');
  const ordered = [...new Set(hashes)].map(validHash).reverse();
  await requireReady(root, Boolean(target));
  if (target) await checkTarget(root, target);
  const current = target ?? (await checkout(root));
  if (!current.branch) throw Error('Check out a branch before cherry-picking (HEAD is detached).');
  const raw = await git(root, [
    'log',
    '--no-walk=unsorted',
    '--format=%H%x00%P%x00%s',
    ...ordered,
    '--',
  ]);
  const records = new Map(
    raw
      .trim()
      .split('\n')
      .map((line) => {
        const [hash, parents, subject] = line.split('\0');
        return [hash, { parents, subject }];
      }),
  );
  const subjects = ordered.map((hash) => {
    const entry = records.get(hash);
    if (!entry) throw Error(`Commit not found: ${hash}`);
    if (entry.parents.trim().split(/\s+/).filter(Boolean).length > 1)
      throw Error(
        `Merge commit ${hash.slice(0, 8)} requires a mainline parent; it cannot be cherry-picked here yet.`,
      );
    return entry.subject;
  });
  return {
    ...current,
    hashes: ordered,
    subjects,
  };
}
export async function executeCherryPick(root: string, plan: CherryPickPlan) {
  await requireReady(root);
  const current = await checkout(root);
  if (current.head !== plan.head || current.branch !== plan.branch)
    throw Error(
      'The target branch or HEAD changed. Select Cherry-pick again to confirm the new target.',
    );
  await git(root, ['-c', 'core.editor=true', 'cherry-pick', ...plan.hashes.map(validHash)]);
}
// A prompt can outlive the sequence it refers to. Never abort a replacement pick.
async function pickIdentity(dir: string) {
  const { branch, head } = await checkout(dir);
  const gitDir = (await git(dir, ['rev-parse', '--absolute-git-dir'])).replace(/\r?\n$/, '');
  const markers = await Promise.all(
    ['CHERRY_PICK_HEAD', 'sequencer/head', 'sequencer/todo'].map(async (name) => {
      try {
        const stat = await fs.stat(path.join(gitDir, name), { bigint: true });
        return [stat.ino, stat.ctimeNs].join(':');
      } catch (error) {
        if (error.code === 'ENOENT') return '';
        throw error;
      }
    }),
  );
  return markers.some(Boolean) ? JSON.stringify([gitDir, branch, head, ...markers]) : undefined;
}

export class WorktreePickStopped extends Error {
  constructor(
    readonly worktree: string,
    message: string,
    private readonly identity: string,
  ) {
    super(message);
  }

  async abort() {
    if ((await pickIdentity(this.worktree)) !== this.identity)
      throw Error(
        'The cherry-pick changed. Check the target worktree before aborting: ' + this.worktree,
      );
    await recoverCherryPick(this.worktree, 'abort');
  }
}

async function pickInWorktree(dir: string, plan: CherryPickPlan) {
  try {
    await git(dir, ['-c', 'core.editor=true', 'cherry-pick', ...plan.hashes.map(validHash)]);
  } catch (error) {
    const identity = await pickIdentity(dir);
    const name = plan.branch.slice('refs/heads/'.length);
    const reason = (error.stderr || error.message).trim();
    if (!identity || !(await cherryPickPending(dir)))
      throw Error('Cherry-pick to ' + name + ' failed in ' + dir + ':\n' + reason);
    const conflicts = (await git(dir, ['diff', '--name-only', '--diff-filter=U'])).trim();
    throw new WorktreePickStopped(
      dir,
      'Cherry-pick to ' +
        name +
        ' stopped. ' +
        (conflicts
          ? 'Resolve conflicts in the target worktree and continue:\n' + dir + '\n\n' + conflicts
          : 'Continue or skip in the target worktree:\n' + dir + '\n\n' + reason) +
        '\n\nAbort rolls back this entire cherry-pick sequence.',
      identity,
    );
  }
}

export async function executeCherryPickTo(root: string, plan: CherryPickPlan) {
  await requireReady(root, true);
  await checkTarget(root, plan);
  if (plan.worktree) return pickInWorktree(plan.worktree, plan);
  // Only unoccupied targets use a disposable checkout.
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'enhanced-git-pick-'));
  const worktree = path.join(directory, 'pick');
  let result: string;
  try {
    await git(root, ['worktree', 'add', '--detach', worktree, validHash(plan.head)]);
    try {
      await git(worktree, ['-c', 'core.editor=true', 'cherry-pick', ...plan.hashes.map(validHash)]);
      result = validHash((await git(worktree, ['rev-parse', '--verify', 'HEAD'])).trim());
    } catch (error) {
      const conflicts = await git(worktree, ['diff', '--name-only', '--diff-filter=U']).catch(
        () => '',
      );
      // Git's recovery hints refer to a temporary worktree which is about to be removed.
      const name = plan.branch.slice('refs/heads/'.length);
      const reason = conflicts
        ? 'Conflicts:\n' + conflicts.trim()
        : (await cherryPickPending(worktree)) &&
            !(await git(worktree, ['status', '--porcelain'])).trim()
          ? 'A selected commit would be empty. Retry without that commit.'
          : (error.stderr || error.message).trim().split('\n')[0];
      throw Error(
        `Cherry-pick to ${name} stopped. No commits were applied to the target.\n${reason}`,
      );
    }
  } finally {
    // Even a failed post-checkout hook can leave a registered worktree behind.
    if (existsSync(path.join(worktree, '.git')))
      await git(root, ['worktree', 'remove', '--force', worktree]);
    await fs.rm(directory, { recursive: true, force: true });
  }
  await checkTarget(root, plan);
  await git(root, [
    'update-ref',
    '--no-deref',
    '-m',
    'Enhanced Git: cherry-pick',
    plan.branch,
    result,
    plan.head,
  ]);
}

export async function recoverCherryPick(root: string, action: 'continue' | 'skip' | 'abort') {
  if (!['continue', 'skip', 'abort'].includes(action))
    throw Error('Unsupported cherry-pick action');
  const state = await operationState(root);
  if (!state.picking || state.other) throw Error('No recoverable cherry-pick is in progress.');
  await git(root, ['-c', 'core.editor=true', 'cherry-pick', `--${action}`]);
}

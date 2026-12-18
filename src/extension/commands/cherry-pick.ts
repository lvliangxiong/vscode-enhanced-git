import {
  WorktreePickStopped,
  cherryPickPending,
  cherryPickTargets,
  executeCherryPickTo,
  executeCherryPick,
  prepareCherryPick,
  recoverCherryPick,
} from '../git/cherry-pick';

// Shared by the commit context menu and toolbar; the caller owns the repository lock.
export async function runCherryPick(
  vscode: typeof import('vscode'),
  root: string,
  hashes: string[],
  toBranch = false,
  locks = new Set<string>(),
  invalidate?: (dir: string) => void,
): Promise<boolean> {
  if (vscode.workspace.isTrusted === false)
    throw Error('Trust this workspace before cherry-picking');
  const pending = await cherryPickPending(root);
  if (pending && toBranch)
    throw Error('Finish the current cherry-pick before picking to another branch.');
  let linked: string | undefined;
  let operation: () => Promise<void>;
  if (pending) {
    const choice = await vscode.window.showQuickPick(
      [
        {
          label: 'Continue',
          description: 'Resolve conflicts and stage the resolved files first',
          action: 'continue' as const,
        },
        {
          label: 'Skip',
          description: 'Discard the current pick and continue with the remaining commits',
          action: 'skip' as const,
        },
        {
          label: 'Abort',
          description: 'Cancel the sequence and return to its starting state',
          action: 'abort' as const,
        },
      ],
      { title: 'Cherry-pick in progress' },
    );
    if (!choice) return false;
    if (choice.action !== 'continue') {
      const accepted = await vscode.window.showWarningMessage(
        choice.description,
        { modal: true },
        choice.label,
      );
      if (accepted !== choice.label) return false;
    }
    operation = () => recoverCherryPick(root, choice.action);
  } else {
    let target;
    if (toBranch) {
      const targets = await cherryPickTargets(root);
      if (!targets.length) throw Error('No other local branch is available for cherry-picking.');
      const choice = await vscode.window.showQuickPick(
        targets.map((target) => ({
          label: target.branch.slice('refs/heads/'.length),
          description: target.head.slice(0, 8),
          detail: target.worktree ? 'Checked out in ' + target.worktree : undefined,
          target,
        })),
        {
          title: 'Cherry-pick to…',
          placeHolder: 'Select another local branch',
          matchOnDescription: true,
        },
      );
      if (!choice) return false;
      target = choice.target;
    }
    const plan = await prepareCherryPick(root, hashes, target);
    const name = plan.branch.slice('refs/heads/'.length);
    const accepted = await vscode.window.showWarningMessage(
      `Cherry-pick ${plan.hashes.length} commit(s) onto ${name}?`,
      {
        modal: true,
        detail:
          (plan.worktree
            ? 'Your checkout stays unchanged. Resolve any conflicts in the target worktree:\n' +
              plan.worktree +
              '\n\n'
            : toBranch
              ? 'Your checkout stays unchanged. The target advances only if all commits apply.\n\n'
              : '') +
          'Execution order (bottom to top in the log):\n' +
          plan.hashes.map((hash, i) => `${hash.slice(0, 8)} ${plan.subjects[i]}`).join('\n'),
      },
      'Cherry-pick',
    );
    if (accepted !== 'Cherry-pick') return false;
    linked = plan.worktree;
    if (linked && locks.has(linked)) throw Error('A Git operation is already running in ' + linked);
    operation = async () => {
      if (!toBranch) return executeCherryPick(root, plan);
      await executeCherryPickTo(root, plan);
      void vscode.window.showInformationMessage(
        `Cherry-picked ${plan.hashes.length} commit(s) onto ${name}.`,
      );
    };
  }
  if (linked) locks.add(linked);
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Enhanced Git: Cherry-pick' },
      operation,
    );
    return true;
  } catch (error) {
    if (error instanceof WorktreePickStopped) {
      const choice = await vscode.window.showErrorMessage(
        error.message,
        { modal: true },
        'Open Workspace',
        'Abort',
      );
      if (choice === 'Open Workspace')
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(error.worktree), {
          forceNewWindow: true,
        });
      if (choice === 'Abort') {
        await error.abort();
        void vscode.window.showInformationMessage('Cherry-pick aborted in ' + error.worktree);
      }
      return true;
    }
    if (!toBranch && (await cherryPickPending(root))) {
      void vscode.window
        .showWarningMessage(
          'Cherry-pick stopped. Resolve and stage conflicts in Source Control, then click Cherry-pick again for Continue / Skip / Abort. An empty pick can be skipped.',
          'Open Source Control',
        )
        .then((choice) => {
          if (choice === 'Open Source Control')
            return vscode.commands.executeCommand('workbench.view.scm');
        });
      throw Error(
        `${error.message}\nCherry-pick remains in progress. Click Cherry-pick for Continue / Skip / Abort.`,
      );
    }
    throw error;
  } finally {
    if (linked) {
      locks.delete(linked);
      invalidate?.(linked);
    }
  }
}

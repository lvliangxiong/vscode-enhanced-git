import path from 'node:path';
import { bindDiffFile } from './native-file-diff';
import { openWorkingFile } from './open-working-file';
import type * as VSCode from 'vscode';
import type {
  ChangesContent,
  ComparisonSnapshot,
  Revision,
  SelectedCommitChanges,
  ComparisonEndpoint,
} from '../../shared/model';
import type { createIconThemeService } from '../icons/service';
const crypto = require('node:crypto');
import { git } from '../git/client';
import { branchFiles, commitFiles, commitLocalFiles } from '../git/comparison';
import { selectionDetails } from '../git/changes';
import { repositoryLabels } from '../repositories/discovery';
import { openMergeDiff } from './merge-diff';

const historyKey = 'vscode-enhanced-git.fileDiffs.v1';
type SavedGroup = {
  root: string;
  order: number;
  refs?: string[];
} & (
  | Pick<SelectedCommitChanges, 'kind' | 'commits'>
  | { kind: 'comparison'; pair: ComparisonEndpoint[] }
);

interface SavedHistory {
  active: number;
  groups: SavedGroup[];
}

async function reload(saved: SavedGroup): Promise<ChangesContent> {
  const { root } = saved;
  if (saved.kind === 'selection') {
    const { commits } = saved;
    const { files } = await selectionDetails(
      root,
      commits.map((c) => c.hash),
      { includeStats: false },
    );
    return { kind: 'selection', commits, files };
  }
  const [left, right] = saved.pair;
  if (saved.refs || !right.kind) return branchFiles(root, saved.refs ?? [left.ref, right.ref]);
  if (right.kind === 'workingTree') return commitLocalFiles(root, left.hash);
  if (right.ref) return commitFiles(root, [left.hash, right.hash]);
  // A commit's own changes use the merge-aware reader, including for a root commit.
  if (!right.hash) throw Error('Missing comparison commit');
  const { files } = await selectionDetails(root, [right.hash], { includeStats: false });
  return { pair: saved.pair, files };
}

interface ComparisonGroup {
  refs?: string[];
  pending?: boolean;
  snapshot: ComparisonSnapshot;
  load: () => Promise<ChangesContent>;
  order: number;
}

function groupLabel({ snapshot }: ComparisonGroup) {
  const description =
    snapshot.kind === 'selection'
      ? [
          snapshot.commits[0]?.hash.slice(0, 8),
          snapshot.commits.length > 1 ? '+' + (snapshot.commits.length - 1) : '',
          snapshot.commits[0]?.subject,
        ]
          .filter(Boolean)
          .join(' ')
      : snapshot.pair.map((endpoint) => endpoint.name).join(' ↔ ');
  return path.basename(snapshot.root) + ' · ' + description;
}

// Own comparison endpoints or a fixed commit selection independently of any log editor.
class ChangesView implements VSCode.WebviewViewProvider {
  private request = 0;
  private tree = true;
  private hasFolders = false;
  private expanded = false;
  private refreshing = false;
  private ready = false;
  private contexts = new Map<string, boolean>();
  private view?: VSCode.WebviewView;
  private groups: ComparisonGroup[] = [];
  private repositories: string[] = [];
  private active?: ComparisonGroup;
  private generation = 0;
  private order = 0;
  private get comparison() {
    return this.active?.snapshot;
  }
  constructor(
    private vscode: typeof VSCode,
    private context: VSCode.ExtensionContext,
    private snapshots: Map<string, string>,
    private iconThemes?: ReturnType<typeof createIconThemeService>,
  ) {
    const saved = context.workspaceState?.get<SavedHistory>(historyKey);
    if (Array.isArray(saved?.groups)) {
      for (const entry of saved.groups) {
        if (
          !entry ||
          typeof entry.root !== 'string' ||
          !path.isAbsolute(entry.root) ||
          !Number.isSafeInteger(entry.order) ||
          (entry.kind === 'selection'
            ? !Array.isArray(entry.commits) ||
              !entry.commits.length ||
              !entry.commits.every((c) => typeof c?.hash === 'string')
            : entry.kind !== 'comparison' ||
              !Array.isArray(entry.pair) ||
              entry.pair.length !== 2 ||
              !entry.pair.every((e) => typeof e?.name === 'string'))
        )
          continue;
        const { order, refs, ...data } = entry;
        this.order = Math.max(this.order, order);
        this.groups.push({
          order,
          refs,
          pending: true,
          snapshot: { ...data, files: [], id: crypto.randomUUID() },
          load: () => reload(entry),
        });
      }
      this.active = this.groups.find((group) => group.order === saved.active) ?? this.groups[0];
    }
    const actions = {
      pick: () => this.pickGroup(),
      close: () => this.active && this.closeGroup(this.active.snapshot.id),
      refresh: () => this.refresh(),
      reset: () => this.reset(),
      toggleLayout: async () => {
        this.tree = !this.tree;
        await Promise.all([
          this.updateContexts(),
          this.view?.webview.postMessage({
            type: 'comparisonAction',
            action: 'tree',
            tree: this.tree,
          }),
        ]);
      },
      toggleExpansion: async () => {
        if (!this.tree || !this.hasFolders) return;
        this.expanded = !this.expanded;
        await Promise.all([
          this.updateContexts(),
          this.view?.webview.postMessage({
            type: 'comparisonAction',
            action: 'expansion',
            expanded: this.expanded,
          }),
        ]);
      },
    };
    for (const [name, action] of Object.entries(actions))
      context.subscriptions.push(
        vscode.commands.registerCommand(`vscode-enhanced-git.changes.${name}`, async () => {
          try {
            await action();
          } catch (error) {
            await vscode.window.showErrorMessage(`Enhanced Git: ${error.message}`);
          }
        }),
      );
    this.updateContexts();
    if (iconThemes)
      context.subscriptions.push(
        iconThemes.subscribe(
          () => void this.view?.webview.postMessage({ type: 'fileIconsChanged' }),
        ),
      );
  }
  async updateContexts() {
    const values = {
      tree: this.tree,
      hasFolders: Boolean(this.hasFolders),
      expanded: Boolean(this.expanded),
      hasComparison: Boolean(this.comparison),
      multiple: this.groups.length > 1,
      refreshing: Boolean(this.refreshing),
    };
    await Promise.all(
      Object.entries(values)
        .filter(([key, value]) => this.contexts.get(key) !== value)
        .map(([key, value]) => {
          this.contexts.set(key, value);
          return this.vscode.commands.executeCommand(
            'setContext',
            `vscode-enhanced-git.changes.${key}`,
            value,
          );
        }),
    );
  }
  private save() {
    const groups = this.groups.map(({ order, refs, snapshot }): SavedGroup => {
      const { root } = snapshot;
      if (snapshot.kind === 'selection')
        return { root, order, kind: 'selection', commits: snapshot.commits };
      const pair = snapshot.pair.map(({ name, hash, ref, kind }) => ({ name, hash, ref, kind }));
      return { root, order, kind: 'comparison', pair, refs };
    });
    return this.context.workspaceState?.update(
      historyKey,
      this.active ? { active: this.active.order, groups } : undefined,
    );
  }
  async show(root: string, load: () => Promise<ChangesContent>, refs?: string[]) {
    const generation = this.generation;
    const order = ++this.order;
    let result: ChangesContent;
    try {
      result = await load();
    } catch (error) {
      if (generation === this.generation) throw error;
      return;
    }
    if (generation !== this.generation) return;
    const group = { snapshot: { ...result, root, id: crypto.randomUUID() }, load, order, refs };
    this.groups.push(group);
    this.groups.sort((a, b) => b.order - a.order);
    // A slower earlier request may finish after a later comparison was opened.
    if (this.active && order < this.active.order) {
      await Promise.all([this.publish(), this.save(), this.updateContexts()]);
      return;
    }
    await this.activate(group);
    await this.vscode.commands.executeCommand('vscode-enhanced-git.changes.focus');
  }
  private async activate(group: ComparisonGroup | undefined) {
    ++this.request;
    this.active = group;
    this.refreshing = false;
    this.hasFolders = false;
    this.expanded = false;
    await Promise.all([this.present(), this.updateContexts(), this.save()]);
  }
  private async present() {
    if (this.ready && this.active?.pending) await this.refresh();
    else await this.publish();
  }
  private async pickGroup() {
    const active = this.active;
    if (!active || this.groups.length < 2) return;
    const items = [active, ...this.groups.filter((group) => group !== active)].map((group) => ({
      id: group.snapshot.id,
      label: groupLabel(group),
      description: group === active ? '$(check) Current' : undefined,
      detail: group.snapshot.root,
    }));
    const picked = await this.vscode.window.showQuickPick(items, {
      placeHolder: 'Select a file comparison',
      matchOnDetail: true,
    });
    if (picked && this.active === active) await this.switchGroup(picked.id);
  }
  async switchGroup(id: string) {
    const group = this.groups.find((item) => item.snapshot.id === id);
    if (group && group !== this.active) await this.activate(group);
  }
  async closeGroup(id: string) {
    if (!this.active || id !== this.active.snapshot.id) return;
    const index = this.groups.indexOf(this.active);
    this.groups.splice(index, 1);
    await this.activate(this.groups[index] ?? this.groups[index - 1]);
  }
  async refresh() {
    const group = this.active;
    if (!group || this.refreshing) return;
    const previous = group.snapshot,
      load = group.load,
      request = ++this.request;
    this.refreshing = true;
    try {
      await this.updateContexts();
      if (group.pending) await this.publish();
      const result = await load();
      if (request !== this.request) return;
      group.snapshot = { ...result, root: previous.root, id: crypto.randomUUID() };
      group.pending = false;
      await this.publish(previous.id);
    } catch (error) {
      if (request === this.request) {
        if (group.pending) {
          this.refreshing = false;
          await this.publish();
        }
        throw error;
      }
    } finally {
      if (request === this.request) {
        this.refreshing = false;
        await this.updateContexts();
      }
    }
  }
  async reset() {
    ++this.generation;
    this.groups = [];
    await this.activate(undefined);
  }
  setRepositories(roots: string[]) {
    this.repositories = roots;
    this.updateDescription();
  }
  private updateDescription() {
    if (!this.view) return;
    const comparison = this.comparison;
    if (!comparison) {
      this.view.description = undefined;
      return;
    }
    const summary =
      comparison.kind === 'selection'
        ? `${comparison.files.length} file${comparison.files.length === 1 ? '' : 's'}`
        : comparison.pair.map((p) => p.name).join(' ↔ ');
    const roots = [
      ...new Set([
        comparison.root,
        ...this.repositories,
        ...this.groups.map((group) => group.snapshot.root),
      ]),
    ];
    this.view.description =
      roots.length > 1 ? repositoryLabels(roots)[0].name + ' · ' + summary : summary;
  }
  async publish(previousId?: string) {
    if (!this.view) return;
    const comparison = this.comparison;
    this.updateDescription();
    if (this.ready) {
      const { root, ...data } = this.comparison || ({} as Partial<ComparisonSnapshot>);
      await this.view.webview.postMessage({
        type: comparison?.kind === 'selection' ? 'selectionChanges' : 'branchChanges',
        ...data,
        repository: root,
        ...(this.active?.pending
          ? {
              restoreMessage: this.refreshing
                ? 'Loading comparison…'
                : 'Comparison unavailable. Refresh to retry.',
            }
          : {}),
        groups: this.groups.map((group) => ({
          id: group.snapshot.id,
          label: groupLabel(group),
          repository: group.snapshot.root,
        })),
        ...(previousId ? { previousId } : {}),
      });
    }
  }
  resolveWebviewView(view: VSCode.WebviewView) {
    this.view = view;
    this.ready = false;
    const { vscode, context } = this,
      media = vscode.Uri.joinPath(context.extensionUri, 'out', 'webview');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    const nonce = crypto.randomBytes(16).toString('hex');
    const resource = (file) => view.webview.asWebviewUri(vscode.Uri.joinPath(media, file));
    view.webview.onDidReceiveMessage(
      async (message) => {
        if (this.view !== view) return;
        try {
          if (
            await this.iconThemes?.handle(
              message,
              (data) => view.webview.postMessage(data),
              this.comparison?.root,
            )
          )
            return;
          if (message.type === 'openGitLog')
            await this.vscode.commands.executeCommand('vscode-enhanced-git.open');
          if (message.type === 'ready') {
            this.ready = true;
            await this.present();
          }
          if (message.type === 'comparisonState') {
            if (message.id !== this.comparison?.id) return;
            if (typeof message.tree === 'boolean') this.tree = message.tree;
            if (message.id === this.comparison?.id) {
              this.hasFolders = Boolean(message.hasFolders);
              this.expanded = Boolean(message.expanded);
            }
            await this.updateContexts();
          }
          if (message.type === 'branchChangesFile') await this.openFile(message);
        } catch (error) {
          await vscode.window.showErrorMessage(`Enhanced Git: ${error.message}`);
        }
      },
      null,
      context.subscriptions,
    );
    view.onDidDispose(
      () => {
        if (this.view === view) {
          this.view = undefined;
          this.ready = false;
        }
      },
      null,
      context.subscriptions,
    );
    view.webview.html = [
      `<!DOCTYPE html>`,
      `<html>`,
      `<head>`,
      `<meta charset="UTF-8">`,
      `<meta name="viewport" content="width=device-width,initial-scale=1">`,
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${view.webview.cspSource} data:; font-src ${view.webview.cspSource} data:; style-src ${view.webview.cspSource} 'nonce-${nonce}'; script-src 'nonce-${nonce}';">${['main.css', 'icons.css', 'compact.css', 'branch-changes.css'].map((file) => `<link rel="stylesheet" href="${resource(file)}">`).join('')}<style nonce="${nonce}" id="layout-style">`,
      `</style>`,
      `</head>`,
      `<body class="changes-sidebar">`,
      `<section id="changes" class="branch-changes" aria-label="File Diffs">`,
      `</section>`,
      `<script nonce="${nonce}" src="${resource('branch-changes.js')}">`,
      `</script>`,
      `</body>`,
      `</html>`,
    ].join('');
    this.publish();
  }
  async openFile(message: { id: string; index: number; workingFile?: boolean }) {
    // Ignore delayed clicks from a previous comparison, including identical indices.
    const data = this.comparison;
    if (!data || message.id !== data.id || !Number.isInteger(message.index)) return;
    const change = data.files.find((file) => file.index === message.index);
    if (!change) return;
    if (message.workingFile === true) {
      await openWorkingFile(this.vscode, data.root, change, this.snapshots);
      return;
    }
    if (change.mergeParents?.length === 2) {
      await openMergeDiff(this.vscode, this.context, this.snapshots, data.root, change);
      return;
    }
    const contents = await Promise.all(
      [change.before, change.after].map((side) =>
        side && !side.workingTree ? git(data.root, ['show', `${side.hash}:${side.path}`]) : '',
      ),
    );
    if (this.comparison !== data) return;
    const make = (text: string, label: 'before' | 'after', revision: Revision | null) => {
      const uri = this.vscode.Uri.from({
        scheme: 'vscode-enhanced-git',
        path: '/' + (data.kind === 'selection' ? revision?.path || change.path : change.path),
        query: crypto.randomUUID() + label,
      });
      this.snapshots.set(uri.toString(), text);
      bindDiffFile(
        this.vscode,
        this.context,
        uri,
        data.root,
        change.after?.path || change.before?.path || change.path,
      );
      return uri;
    };
    const title =
      data.kind === 'selection'
        ? selectedFileTitle(change.path, change.before, change.after)
        : `${change.path} (${data.pair[0].name} ↔ ${data.pair[1].name})`;
    await this.vscode.commands.executeCommand(
      'vscode.diff',
      make(contents[0], 'before', change.before),
      change.after?.workingTree
        ? this.vscode.Uri.file(require('node:path').join(data.root, change.after.path))
        : make(contents[1], 'after', change.after),
      title,
    );
  }
}

function selectedFileTitle(path: string, before: Revision | null, after: Revision | null) {
  const name =
    before && after && before.path !== after.path ? `${before.path} → ${after.path}` : path;
  const revision = (side: Revision | null) =>
    !side ? 'Absent' : side.workingTree ? 'Working Tree' : side.hash?.slice(0, 8) || 'Empty';
  return `${name} (${revision(before)} ↔ ${revision(after)})`;
}
export { ChangesView };

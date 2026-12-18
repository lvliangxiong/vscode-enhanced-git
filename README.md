# Enhanced Git for Visual Studio Code

English | [简体中文](README.zh-CN.md)

Inspired by the Git tools in JetBrains IDEs, Enhanced Git brings a three-pane Git log to VS Code. Browse branches, commits, and changed files side by side, trace file history through renames, and switch branches across repositories. Compare commits in the native diff editor or inspect a merge alongside both parents. These tools work in local and Remote-SSH workspaces.

The main extension is `lvliangxiong.vscode-enhanced-git`. Its local UI companion is `lvliangxiong.vscode-enhanced-git-icon-theme`.

## Installation

Install Enhanced Git from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=lvliangxiong.vscode-enhanced-git) or run the command below. VS Code installs the icon theme bridge with the main extension.

```sh
code --install-extension lvliangxiong.vscode-enhanced-git
```

For offline installation, download both VSIX files from the same [GitHub Release](https://github.com/lvliangxiong/vscode-enhanced-git/releases/latest). Install the bridge first, then the main extension. For Remote-SSH, install the bridge on the local client and the main extension on the remote workspace host.

Source and support: [GitHub repository](https://github.com/lvliangxiong/vscode-enhanced-git) · [Issues](https://github.com/lvliangxiong/vscode-enhanced-git/issues).

## Core features

- **Three-pane history and multiple repositories**: browse branches, the commit graph, changed files, and commit details together, with independent filters and view state for each repository.
- **History filters and navigation**: filter by branch, author, date, path, commit message, or hash. Use recent selections, regular expressions, case matching, and hash / branch / tag navigation.
- **Commit graph and reference labels**: choose date or topological ordering, load history in pages, follow graph links, and adjust column order and widths. Colored reference groups show full names and copy actions on hover.
- **Stashes**: search stash numbers and descriptions in the first pane, ordered newest first, and locate them in the graph. Each stash has one graph node; its file list includes tracked changes and untracked files.
- **File comparisons**: use the File Diffs sidebar for endpoint snapshot comparisons, changes from selected commits, and comparisons with the working tree.
- **File history**: use History Up To Here or Show File History to browse a file up to a specified commit, including rename tracking, native diffs, working-tree comparisons, and navigation back to the log.
- **Historical merge comparisons**: inspect both parents and the committed result in a read-only three-pane Merge Diff, with difference navigation, synchronized scrolling, resizable panes, and Native / JetBrains display styles.
- **Branch switching across repositories**: search for a branch name and switch matching repositories from the Command Palette. Independent repositories run concurrently; worktrees sharing Git data run sequentially. Results appear in native notifications.
- **Branch and commit actions**: create, check out, update, delete, fetch, push, and favorite branches; create tags, export patches, copy hashes, and run, continue, skip, or abort cherry-picks.
- **Themes and remote workspaces**: the local UI bridge supplies file icons, editor themes, and grammar resources to remote workspaces. Git commands run on the host containing the repository.

## Opening and navigating the log

Press `Option+G` on macOS or `Alt+G` on other platforms, or run `Enhanced Git: Open Git Log`. Use the bottom tabs to switch repositories.

If no repository is detected, click **Open Another Repository…** and select a repository or one of its subfolders. Use **+** next to the tabs to open more repositories. These extra tabs last for the current session. Close them with **×** without changing your VS Code workspace. Workspace repositories stay in the tab bar.

| Area        | Interaction                                                                                                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First pane  | Click to select a branch; double-click to set the Branch filter. Click a stash to locate its commit. Search matches branches, tags, and stash numbers or descriptions.              |
| Second pane | Click to select a commit, `Cmd/Ctrl-click` to select multiple commits, or `Shift-click` to select a range. Right-click for comparison and Git actions.                              |
| Third pane  | Browse changed files and details for the selection. Double-click a file or press Enter to open a diff. Combined changes from a two-parent merge can open the three-pane Merge Diff. |

The first and third panes can collapse completely using their toolbar buttons or by dragging their dividers to a very narrow width. The branch list and the file list in the upper part of the third pane support horizontal scrolling.

Git Log remembers pane sizes, collapsed panes, branch tree expansion, column order and widths, display options, sort order and preview settings per repository in the current workspace. A new log starts without active filters.

Drag commit columns to reorder them. When resizing a column boundary, only the immediately adjacent column on the left changes width; all visible columns on the right share the adjustment according to their remaining capacity toward their minimum or maximum width.

The Date column displays Author Date by default. Enable Commit Timestamp in View Options to display Committer Date. The timestamp display setting and the ordering setting in Graph Options control separate aspects of the log.

## Branch and reference icons

In the first pane, a filled gold tag represents the current reference when favorited; an outlined gold tag represents the current reference when not favorited. Other favorites use a star, ordinary branches use a branch icon, and ordinary tags use a gray tag icon. Stashes use a stash tray icon. Empty groups are hidden.

The second pane uses tag-shaped icons for all references: gold for HEAD, green for local branches, purple for remote-tracking branches, and gray for tags, stashes, and other references. Colors adapt to light and dark themes. Related references on the same commit can appear as `origin & branch-name`. Each reference type contributes at most two stacked layers, so the number of layers is not a reference count. Hover to see every reference.

## Changed files and comparisons

File name colors and A / M / D / R badges indicate change status: added files are green, modified files blue, and deleted files gray. Row backgrounds and action icons follow VS Code styling; file type icons follow the active file icon theme. Open File appears on hover or keyboard focus. It opens the working-tree file when available, or a read-only historical snapshot when the file is absent.

The third pane's left toolbar contains Show File Diffs, History Up To Here, and File View Options, in that order. The right side contains folder expansion and pane collapse controls.

| Entry point                                 | Behavior                                                                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Compare Commit History                      | Shows commits unique to each side in two vertically arranged editor panes.                   |
| Show File Diffs in the third pane           | Opens the selected commits' combined changes in the File Diffs sidebar under Source Control. |
| Show File Diffs for two branches or commits | Compares the complete file snapshots at the two endpoints.                                   |
| Show File Diffs with Working Tree           | Compares a specified commit with the working tree.                                           |
| Button on a Changes to xxx row              | Compares that parent with the selected merge commit without toggling the group.              |
| History Up To Here                          | Shows the selected file's history up to the current commit; a file must be selected first.   |

Comparison semantics:

- Multiple selected commits are combined in log order to determine each file's before and after revisions. Noncontiguous or cross-branch selections may include content introduced by unselected commits; this is not equivalent to replaying only the selected patches.
- An ordinary merge's combined list contains files changed relative to every parent. No merge conflicts means this combined list is empty; it does not reconstruct the original manual conflict-resolution process. Changes relative to each parent can be expanded separately.
- The three-pane Merge Diff inspects a committed merge result. It does not write to the working tree or resolve an ongoing Git conflict. Native Style uses aligned blank blocks and addition/deletion markers; JetBrains Style uses continuous code and connectors between panes.
- File Diffs restores comparison groups and the last active group when you reopen the same workspace. It reads the active comparison from Git when the sidebar opens and loads other groups when selected. The subtitle shows the current comparison and includes the repository name when multiple repositories are open. Use Switch File Comparison in the title bar to search and switch groups. The button is disabled for a single group. Choose Close Comparison from the … menu to remove the active group. Refresh updates only the active comparison. Clear All Comparisons removes every group. When the built-in Git extension in VS Code exposes the history item API, its graph offers Show Commit File Diffs and Locate in Git Log.

## Switching branches across repositories

Run `Enhanced Git: Switch Branch in All Repositories`, enter a branch name, and select a match. Candidates come from local and remote-tracking branches in the discovered repositories; a branch does not have to exist in every repository.

An existing local branch is checked out directly. A unique remote-tracking match creates a corresponding local tracking branch. If another worktree has the target local branch checked out, the repository switches to that branch's commit in detached HEAD mode. Missing branches, ambiguous remote matches, and local changes blocking checkout are reported per repository through native notifications. Changes are not forcibly overwritten.

Cherry-pick applies selected commits from bottom to top in the log and supports continuing, skipping, or aborting after conflicts. Merge commits requiring a mainline parent are not supported by this action.

Right-click selected commits and choose **Cherry-pick to…** to select another local branch without switching your current checkout.

- If the target is checked out in another worktree, Enhanced Git runs the sequence there. On conflict, choose **Open Workspace** to resolve it in a new window or **Abort** to undo the entire sequence. Dismissing the prompt leaves the sequence in progress.
- Otherwise, Enhanced Git uses a temporary worktree and updates the branch only if all commits apply. On conflict it reports the affected files and removes the temporary worktree.

## Settings, loading, and refresh

| Setting                                    | Default  | Purpose                                                                                  |
| ------------------------------------------ | -------- | ---------------------------------------------------------------------------------------- |
| `vscode-enhanced-git.history.initialCount` | `500`    | Commits loaded when opening the log or changing filters. `0` loads all matching commits. |
| `vscode-enhanced-git.history.pageSize`     | `500`    | Additional commits per page, from `100` to `2000`. Not used when loading all history.    |
| `vscode-enhanced-git.mergeDiffStyle`       | `native` | Display style for historical three-pane merge comparisons: `native` or `jetbrains`.      |

Settings can be configured per workspace folder. Refresh or reopen the log after changing loading limits. Merge Diff style changes apply to open comparisons.

More history loads automatically near the bottom of the list or when clicking Load more commits. The button disappears when all matching commits are loaded. Loading all history increases loading time and memory use.

The extension subscribes to repository state events from VS Code's Git extension. Refresh rereads history and repository metadata with the current filters; Fetch retrieves remote updates. When a commit-history comparison view is visible, `Cmd+J` on macOS or `Ctrl+J` on other platforms toggles the bottom panel.

## Building and installing

For development, use npm and Git with Node.js 22.x (22.22.2 or later in that series). The supported VS Code version range is declared in `engines.vscode` in `package.json`.

```sh
npm ci
npm run check
npm test
npm run package
code --install-extension dist/vscode-enhanced-git-icon-theme.vsix --force
code --install-extension dist/vscode-enhanced-git.vsix --force --do-not-include-pack-dependencies
```

Packages are written to `dist/vscode-enhanced-git.vsix` and `dist/vscode-enhanced-git-icon-theme.vsix`. Both extensions use the same publisher and version. Run `Developer: Reload Window` after installation.

In a Remote-SSH window, the main extension runs in the remote workspace host and the bridge runs in the local UI host. In a local window, both are installed locally.

- [Architecture and data flow](docs/architecture.md)
- [Development, verification, and installation](docs/development.md)
- [UI bridge](icon-theme-bridge/README.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## License

Copyright (c) 2026 Enhanced Git contributors.

Original code is licensed under [GNU GPL version 3 only (GPL-3.0-only)](LICENSE). When distributing covered versions, provide the corresponding source and build scripts and retain the required notices as specified by the license. Third-party code, icons, and dependencies retain their own licenses; see [Third-party notices](THIRD_PARTY_NOTICES.md).

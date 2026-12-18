import type { Memento } from 'vscode';

const strings = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');
const columns = ['subject', 'author', 'hash', 'date', 'signature'];
const options = [
  ...columns,
  'compactRefs',
  'longEdges',
  'commitTimestamp',
  'refsLeft',
  'show-tags',
  'highlight-me',
  'highlight-merges',
  'highlight-head',
  'notPicked',
];
const key = (root: string) => 'vscode-enhanced-git.preferences:' + root;

// Only accept durable display fields, never history rows or transient UI state.
function preferences(value: unknown) {
  const result: Record<string, unknown> = {};
  if (!value || typeof value !== 'object') return result;
  for (const [name, item] of Object.entries(value)) {
    switch (name) {
      case 'showDetails':
      case 'showPreview':
      case 'directoryView':
      case 'showParentChanges':
        if (typeof item === 'boolean') result[name] = item;
        break;
      case 'previewLocation':
        if (item === 'right' || item === 'bottom') result[name] = item;
        break;
      case 'columnOrder':
        if (strings(item)) result[name] = item.filter((column) => columns.includes(column));
        break;
      case 'columnWidths':
      case 'viewSettings':
        if (item && typeof item === 'object')
          result[name] = Object.fromEntries(
            Object.entries(item).filter(([k, v]) =>
              name === 'columnWidths'
                ? columns.includes(k) && typeof v === 'number' && Number.isFinite(v) && v > 0
                : options.includes(k) && typeof v === 'boolean',
            ),
          );
        break;
      case 'graphSettings':
        if (item)
          result[name] = {
            sort: item.sort === 'topological' ? 'topological' : 'date',
          };
        break;
      case 'treeOpen':
        if (Array.isArray(item))
          result[name] = item.filter(
            (pair) =>
              Array.isArray(pair) &&
              pair.length === 2 &&
              typeof pair[0] === 'string' &&
              typeof pair[1] === 'boolean',
          );
        break;
    }
  }
  return result;
}

export function readLogPreferences(state: Memento, root: string) {
  return preferences(state.get(key(root), {}));
}

export function saveLogPreferences(state: Memento, root: string, changes: unknown) {
  const patch = preferences(changes);
  if (Object.keys(patch).length)
    return state.update(key(root), {
      ...readLogPreferences(state, root),
      ...patch,
    });
}

// Drop any previously saved queries without touching Recent or other workspace state.
export async function clearSavedLogFilters(state: Memento) {
  for (const id of state.keys?.() ?? []) {
    if (!id.startsWith('vscode-enhanced-git.preferences:')) continue;
    const saved = state.get(id);
    const display = preferences(saved);
    if (JSON.stringify(saved) !== JSON.stringify(display)) await state.update(id, display);
  }
}

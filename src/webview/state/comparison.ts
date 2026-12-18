import { createStore } from 'zustand/vanilla';
import type { ChangesContent } from '../../shared/model';
import { fileFolderPaths } from '../react/file-tree';

export type ComparisonData = ChangesContent & {
  id: string;
  repository?: string;
  restoreMessage?: string;
  groups?: { id: string; label: string; repository: string }[];
};
export interface SavedComparisonState {
  inactive?: Record<string, SavedComparisonState>;
  tree?: boolean;
  opened?: [string, boolean][];
  id?: string;
  chosen?: number;
  scroll?: number;
}
export interface ComparisonState {
  data?: ComparisonData;
  chosen?: number;
  tree: boolean;
  opened: ReadonlyMap<string, boolean>;
  folders: readonly string[];
  restoreScroll?: number;
  revision: number;
}

export function createComparisonStore(saved: SavedComparisonState = {}) {
  const store = createStore<ComparisonState>(() => ({
    tree: saved.tree !== false,
    opened: new Map(saved.opened || []),
    folders: [],
    revision: 0,
  }));
  const inactive = new Map(Object.entries(saved.inactive || {}));
  return {
    store,
    inactive,
    receive(
      message: Partial<ComparisonData> & { previousId?: string },
      previous: SavedComparisonState,
      scroll?: number,
    ) {
      const state = store.getState();
      const refreshing = message.previousId !== undefined && message.previousId === state.data?.id;
      const live = new Set(message.groups?.map((group) => group.id));
      for (const id of inactive.keys()) if (!live.has(id)) inactive.delete(id);
      if (state.data && live.has(state.data.id)) {
        inactive.set(state.data.id, {
          id: state.data.id,
          opened: [...state.opened],
          chosen: state.chosen,
          scroll: scroll ?? previous.scroll,
        });
      }
      const restored = message.id
        ? (inactive.get(message.id) ?? (previous.id === message.id ? previous : undefined))
        : undefined;
      if (message.id) inactive.delete(message.id);
      const chosenPath = state.data?.files.find((file) => file.index === state.chosen)?.path;
      const data =
        message.kind === 'selection'
          ? message.commits && message.files
            ? (message as ComparisonData)
            : undefined
          : 'pair' in message && message.pair
            ? (message as ComparisonData)
            : undefined;
      store.setState({
        data,
        chosen: refreshing
          ? data?.files.find((file) => file.path === chosenPath)?.index
          : restored?.chosen,
        opened: refreshing ? state.opened : new Map(restored?.opened || []),
        folders: data ? fileFolderPaths(data.files) : [],
        restoreScroll: refreshing ? (scroll ?? previous.scroll ?? 0) : (restored?.scroll ?? 0),
        revision: state.revision + 1,
      });
    },
    select(chosen: number) {
      if (chosen !== store.getState().chosen) store.setState({ chosen });
    },
    setTree(tree: boolean) {
      store.setState({ tree });
    },
    setFolder(path: string, open: boolean) {
      const state = store.getState();
      if ((state.opened.get(path) ?? true) === open || !state.folders.includes(path)) return;
      const opened = new Map(state.opened);
      opened.set(path, open);
      store.setState({ opened });
    },
    expand(expanded: boolean) {
      const state = store.getState();
      const opened = new Map(state.opened);
      for (const path of state.folders) opened.set(path, expanded);
      store.setState({ opened });
    },
  };
}
export type ComparisonController = ReturnType<typeof createComparisonStore>;

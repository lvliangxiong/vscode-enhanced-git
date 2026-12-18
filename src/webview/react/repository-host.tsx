import { useLayoutEffect, useRef } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import { BranchSummary } from './branch-summary';

export interface RepositoryTab {
  root: string;
  name: string;
  closable?: boolean;
}
export interface RepositoryStatus {
  status?: string;
  branchNames?: string[];
  count?: string;
  updates?: boolean;
}
export interface RepositoryHostState {
  repositories: RepositoryTab[];
  documents: ReadonlyMap<string, { html: string; name: string }>;
  statuses: ReadonlyMap<string, RepositoryStatus>;
  active?: string;
  closeVersion: number;
  emptyMessage?: string;
}
export interface RepositoryHostProps {
  store: StoreApi<RepositoryHostState>;
  document: Document;
  window: Window;
  sheet: CSSStyleSheet;
  select(root: string): void;
  chooseRepository(): void;
  closeRepository(root: string): void;
  refresh(): void;
}

/** Repository tabs/footer are one reactive view; each mounted pane keeps its own store. */
export function RepositoryHost({
  store,
  document,
  window,
  sheet,
  select,
  chooseRepository,
  closeRepository,
  refresh,
}: RepositoryHostProps) {
  const state = useStore(store);
  const status = (state.active && state.statuses.get(state.active)) || {};
  const activeTab = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    activeTab.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [state.active]);
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) ||
      !state.repositories.length
    )
      return;
    event.preventDefault();
    const count = state.repositories.length;
    const index = state.repositories.findIndex((repo) => repo.root === state.active);
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? count - 1
          : (index + (event.key === 'ArrowRight' ? 1 : -1) + count) % count;
    select(state.repositories[next].root);
    activeTab.current?.querySelector('button')?.focus();
  };
  return (
    <>
      <div id="logs">
        {!state.repositories.length && (
          <div className="repository-empty">
            <span role="status">{state.emptyMessage ?? 'Loading repositories…'}</span>
            {state.emptyMessage && (
              <button type="button" onClick={chooseRepository}>
                Open Another Repository…
              </button>
            )}
          </div>
        )}
        {[...state.documents].map(([root, value]) => (
          <div
            key={root}
            className="log-pane"
            data-root={root}
            aria-label={`Git Log — ${value.name}`}
            hidden={root !== state.active}
          />
        ))}
      </div>
      <footer hidden={!state.repositories.length}>
        <div id="repositories" role="group" aria-label="Repositories" onKeyDown={onKeyDown}>
          {state.repositories.map((repo) => (
            <div
              key={repo.root}
              className="repository-tab"
              ref={repo.root === state.active ? activeTab : null}
            >
              <button
                type="button"
                title={repo.root}
                data-root={repo.root}
                aria-pressed={repo.root === state.active}
                onClick={() => select(repo.root)}
              >
                {repo.name}
              </button>
              {repo.closable && (
                <button
                  type="button"
                  className="repository-action"
                  title="Close Repository"
                  aria-label={`Close Repository: ${repo.name}`}
                  onClick={() => closeRepository(repo.root)}
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M4 4l8 8M4 12l8-8" stroke="currentColor" />
                  </svg>
                </button>
              )}
            </div>
          ))}
        </div>
        <button
          type="button"
          className="repository-action"
          title="Open Another Repository…"
          aria-label="Open Another Repository…"
          onClick={chooseRepository}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 2v12M2 8h12" stroke="currentColor" />
          </svg>
        </button>
        <span id="status">
          <BranchSummary
            message={status.status || 'Loading repository…'}
            names={status.branchNames ?? null}
            document={document}
            window={window}
            sheet={sheet}
            closeVersion={state.closeVersion}
          />
        </span>
        <button id="updates" type="button" hidden={!status.updates} onClick={refresh}>
          Updates available · Refresh
        </button>
        <span id="count">{status.count || ''}</span>
      </footer>
    </>
  );
}

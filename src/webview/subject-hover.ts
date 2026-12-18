export function positionSubjectHover(
  style: CSSStyleDeclaration,
  popup: HTMLElement,
  rect: DOMRect,
  viewport: Pick<Window, 'innerWidth' | 'innerHeight'>,
) {
  const left = Math.max(8, rect.left);
  style.left = `${left}px`;
  style.maxWidth = `${Math.max(0, viewport.innerWidth - left - 8)}px`;
  style.maxHeight = `${Math.max(0, viewport.innerHeight - 16)}px`;
  // Measure after wrapping the title in the space to the right of its anchor.
  style.top = `${Math.max(8, Math.min(rect.top - 3, viewport.innerHeight - popup.offsetHeight - 8))}px`;
}

import { positionSubjectHover } from '../subject-hover';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Clipped titles use the same hover in every CommitList, independent of its host. */
export function CommitSubject({ text, hostHover = false }: { text: string; hostHover?: boolean }) {
  const popup = useRef<HTMLDivElement>(null);
  const target = useRef<HTMLSpanElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [visible, setVisible] = useState(false);
  const hide = () => {
    clearTimeout(timer.current);
    setVisible(false);
  };
  const show = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const element = target.current;
      if (!element?.isConnected || element.scrollWidth <= element.clientWidth) return;
      setVisible(true);
    }, 150);
  };
  useLayoutEffect(() => {
    const element = popup.current;
    if (!visible || !element || !target.current) return;
    const font = window.getComputedStyle(target.current);
    element.style.font = font.font;
    element.style.color = font.color;
    positionSubjectHover(element.style, element, target.current.getBoundingClientRect(), window);
  }, [visible, text]);
  useEffect(() => {
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [text]);
  return (
    <>
      <span
        ref={target}
        className="subject-text"
        data-shared-hover={hostHover ? undefined : 'true'}
        onPointerEnter={hostHover ? undefined : show}
        onPointerLeave={hostHover ? undefined : hide}
        onFocus={hostHover ? undefined : show}
        onBlur={hostHover ? undefined : hide}
        aria-describedby={visible ? 'commit-subject-tooltip' : undefined}
      >
        {text}
      </span>
      {visible &&
        createPortal(
          <div
            ref={popup}
            id="commit-subject-tooltip"
            role="tooltip"
            className="commit-hover message-hover commit-subject-tooltip"
          >
            <span className="hover-message">{text}</span>
          </div>,
          document.body,
        )}
    </>
  );
}

import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { PaletteItem } from '../commands/types';
import { ResultRow } from './ResultRow';
import { resultWindow, ROW_HEIGHT, selectionScrollTop } from './resultWindow';

interface ResultListProps {
  items: PaletteItem[];
  activeIndex: number;
  onSelect: (index: number) => void;
  onSelectAlt: (index: number) => void;
  onHover: (index: number) => void;
}

export function ResultList({
  items,
  activeIndex,
  onSelect,
  onSelectAlt,
  onHover,
}: ResultListProps): ReactElement {
  const listRef = useRef<HTMLUListElement>(null);
  const [firstVisible, setFirstVisible] = useState(0);
  const { start, end } = resultWindow(firstVisible, items.length);

  // Keyboard jumps (End, Home and wrapping) can leave the mounted window.
  // Move the window before paint instead of waiting for a scroll event.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const top = selectionScrollTop(activeIndex, list.scrollTop, list.clientHeight);
    if (list.scrollTop !== top) list.scrollTop = top;
    setFirstVisible(Math.floor(list.scrollTop / ROW_HEIGHT));
  }, [activeIndex, items]);

  if (items.length === 0) {
    return <div className="palette-empty">No matching tabs</div>;
  }

  return (
    <ul
      className="palette-results"
      role="listbox"
      aria-label="Tabs"
      ref={listRef}
      onScroll={(event) => {
        setFirstVisible(Math.floor(event.currentTarget.scrollTop / ROW_HEIGHT));
      }}
    >
      {start > 0 ? <li aria-hidden="true" style={{ height: start * ROW_HEIGHT }} /> : null}
      {items.slice(start, end).map((item, offset) => (
        <ResultRow
          key={item.id}
          item={item}
          index={start + offset}
          count={items.length}
          active={start + offset === activeIndex}
          onSelect={onSelect}
          onSelectAlt={onSelectAlt}
          onHover={onHover}
        />
      ))}
      {end < items.length ? (
        <li aria-hidden="true" style={{ height: (items.length - end) * ROW_HEIGHT }} />
      ) : null}
    </ul>
  );
}

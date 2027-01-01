import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

const WINDOW_MIN_ROWS = 120;
const OVERSCAN_ROWS = 20;
const KEEP_ROWS = 6;

/**
 * Renders only the rows near the visible screen; spacers keep the full scroll length. Rows may have different heights:
 * each one is measured when it is rendered. Works with any scrolling parent. `showAll` renders every row (print/PDF).
 * `renderRow(row, index)` must return exactly one element.
 */
const WindowedRows = ({ as: Tag = 'div', rows, renderRow, colSpan, estimate = 44, showAll = false }) => {
  const listRef = useRef(null);
  const calibrated = useRef(false);
  const [range, setRange] = useState({ start: 0, end: 60 });
  const [average, setAverage] = useState(estimate);
  const [width, setWidth] = useState(window.innerWidth);
  const measured = useMemo(() => ({ rows, width, heights: [] }), [rows, width]);
  const count = rows.length;
  const windowed = !showAll && count > WINDOW_MIN_ROWS;

  let start = 0;
  let end = count;
  if (windowed) {
    start = range.start < count ? range.start : 0;
    end = Math.min(count, start + range.end - range.start);
  }

  const readWindow = useCallback(() => {
    if (!listRef.current) return;
    const top = -listRef.current.getBoundingClientRect().top;
    const bottom = top + window.innerHeight;
    const heightAt = (index) => measured.heights[index] || average;
    let offset = 0;
    let first = 0;
    while (first < count - 1 && offset + heightAt(first) < top) {
      offset += heightAt(first);
      first += 1;
    }
    let last = first;
    while (last < count && offset < bottom) {
      offset += heightAt(last);
      last += 1;
    }

    setRange((current) => {
      const covered = current.start <= Math.max(0, first - KEEP_ROWS) && current.end >= Math.min(count, last + KEEP_ROWS);
      const compact = current.end - current.start <= last - first + OVERSCAN_ROWS * 4;
      return covered && compact
        ? current
        : { start: Math.max(0, first - OVERSCAN_ROWS), end: Math.min(count, last + OVERSCAN_ROWS) };
    });
  }, [average, count, measured]);

  useLayoutEffect(() => {
    if (windowed) readWindow();
  }, [windowed, readWindow]);

  useLayoutEffect(() => {
    if (!windowed || !listRef.current) return;
    const { children } = listRef.current;
    const offset = start > 0 ? 1 : 0;
    let total = 0;
    let samples = 0;
    for (let index = start; index < end; index += 1) {
      const height = children[index - start + offset]?.offsetHeight;
      if (height) {
        measured.heights[index] = height;
        total += height;
        samples += 1;
      }
    }
    // One calibration only: a changing estimate would move the rows under the reader.
    if (samples && !calibrated.current) {
      calibrated.current = true;
      setAverage(total / samples);
    }
  }, [windowed, start, end, measured, renderRow]);

  useEffect(() => {
    if (!windowed) return undefined;
    let frame = 0;
    const schedule = () => {
      if (!frame) {
        frame = window.requestAnimationFrame(() => {
          frame = 0;
          readWindow();
        });
      }
    };
    const resize = () => {
      setWidth(window.innerWidth);
      schedule();
    };
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', resize);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', resize);
    };
  }, [windowed, readWindow]);

  const spacer = (from, to) => {
    if (to <= from) return null;
    let height = 0;
    for (let index = from; index < to; index += 1) height += measured.heights[index] || average;
    return Tag === 'tbody' ? (
      <tr aria-hidden="true" style={{ height }}>
        <td colSpan={colSpan} style={{ padding: 0, border: 0 }} />
      </tr>
    ) : (
      <div aria-hidden="true" style={{ height }} />
    );
  };

  return (
    <Tag ref={listRef}>
      {spacer(0, start)}
      {rows.slice(start, end).map((row, index) => renderRow(row, start + index))}
      {spacer(end, count)}
    </Tag>
  );
};

export default WindowedRows;

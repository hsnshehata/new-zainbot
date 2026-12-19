'use strict';

/**
 * Point 23 — windowing for the conversation list.
 *
 * The inbox renders every conversation it holds. After a few "load more" pages
 * that is hundreds of rows, all in the DOM, most of them never seen. This module
 * decides which slice of the list should exist in the DOM for the current
 * scroll position, and how much empty space to reserve above and below it so
 * the scrollbar keeps the full height and the position stays stable.
 *
 * Pure arithmetic on purpose: no DOM, no globals, so the windowing rules can be
 * tested without a browser. The caller owns the rendering.
 *
 *   computeWindow({ total, rowHeight, viewportHeight, scrollTop, overscan })
 *     -> { start, end, padTop, padBottom, windowSize }
 *
 * Rules:
 * - `start` is the first row that intersects the viewport, minus `overscan`.
 * - `end` is exclusive, and always at least `start + 1` when the list is not
 *   empty, so a tall row can never produce an empty window.
 * - The window never runs past `total`, and never shrinks below `minWindow`.
 * - An empty list returns a zeroed window rather than throwing.
 * - A non-positive `rowHeight` or `viewportHeight` returns the whole list: a
 *   mis-measured viewport must never hide rows.
 */

const DEFAULTS = Object.freeze({
  rowHeight: 72,
  viewportHeight: 600,
  overscan: 4,
  minWindow: 12,
});

function positiveNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function computeWindow(options = {}) {
  const total = Math.max(0, Math.floor(Number(options.total) || 0));
  if (total === 0) {
    return { start: 0, end: 0, padTop: 0, padBottom: 0, windowSize: 0 };
  }

  const rowHeight = positiveNumber(options.rowHeight, 0);
  const viewportHeight = positiveNumber(options.viewportHeight, 0);
  const overscan = Math.max(0, Math.floor(Number(options.overscan ?? DEFAULTS.overscan) || 0));
  const minWindow = Math.max(1, Math.floor(Number(options.minWindow ?? DEFAULTS.minWindow) || 1));

  // Unmeasurable layout: show everything rather than hiding rows behind a guess.
  if (!rowHeight || !viewportHeight) {
    return { start: 0, end: total, padTop: 0, padBottom: 0, windowSize: total };
  }

  const scrollTop = Math.max(0, Number(options.scrollTop) || 0);
  const visible = Math.ceil(viewportHeight / rowHeight);
  const first = Math.floor(scrollTop / rowHeight);
  const start = Math.max(0, first - overscan);
  const rawEnd = Math.min(total, first + visible + overscan);
  const end = Math.min(total, Math.max(rawEnd, Math.min(total, start + minWindow)));

  return {
    start,
    end,
    padTop: start * rowHeight,
    padBottom: (total - end) * rowHeight,
    windowSize: end - start,
  };
}

const ZainBotInboxWindow = { computeWindow, DEFAULTS };

if (typeof window !== 'undefined') {
  window.ZainBotInboxWindow = ZainBotInboxWindow;
}
if (typeof module !== 'undefined' && module.exports) {
  module.exports = ZainBotInboxWindow;
}

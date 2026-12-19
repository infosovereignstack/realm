/**
 * The unread line, as on the phone: above the first message that came
 * while the chat was closed, faint, and after ten seconds it fades away and
 * the messages close up softly. Decided once per opening; the list is
 * windowed (rows come and go as it scrolls), so its timing lives here.
 */
import { useEffect, useState } from 'react';
import { observable, runInAction } from 'mobx';
import styled, { css } from 'styled-components';

type Line = { id: string; shownAt: number };
const lines = observable.map<string, Line>();
const SHOW_MS = 10_000;
const GONE_MS = 13_000;

/** The message the line goes above: [count] from the end, ours not counted. */
export function placeUnreadLine(
  path: string,
  messages: { id: string; sender: string }[],
  count: number,
  our: string
): string | null {
  if (count <= 0 || !messages.length) return null;
  let i = messages.length;
  let n = 0;
  while (i > 0 && n < count) {
    i--;
    if (messages[i].sender !== our) n++;
  }
  // everything we have is unread: the line would only sit on top
  if (i <= 0) return null;
  const id = messages[i].id;
  runInAction(() => lines.set(path, { id, shownAt: Date.now() }));
  return id;
}

export const unreadLineOf = (path: string) => lines.get(path) ?? null;

const Row = styled.div<{ fading: boolean }>`
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 4px 4px;
  font-size: 12px;
  font-weight: 500;
  color: rgba(var(--rlm-text-rgba), 1);
  opacity: 0.35;
  max-height: 24px;
  overflow: hidden;
  transition: opacity 1.6s ease, max-height 1.2s ease-in-out 1.6s,
    margin 1.2s ease-in-out 1.6s;
  &::before,
  &::after {
    content: '';
    flex: 1;
    height: 1px;
    background: currentColor;
  }
  ${(p) =>
    p.fading &&
    css`
      opacity: 0;
      max-height: 0;
      margin: 0 4px;
    `}
`;

export function UnreadLine({ line }: { line: Line }) {
  const age = () => Date.now() - line.shownAt;
  const [, tick] = useState(0);
  useEffect(() => {
    const a = age();
    const timers = [SHOW_MS, GONE_MS]
      .filter((t) => t > a)
      .map((t) => setTimeout(() => tick((x) => x + 1), t - a));
    return () => timers.forEach(clearTimeout);
  }, [line.shownAt]);
  if (age() >= GONE_MS) return null;
  return <Row fading={age() >= SHOW_MS}>Unread messages</Row>;
}

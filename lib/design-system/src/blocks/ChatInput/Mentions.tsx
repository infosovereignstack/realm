import styled from 'styled-components';

/** The people offered while a tag is typed: a small list over the input. */
export const MentionList = styled.div`
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: calc(100% + 6px);
  z-index: 20;
  display: flex;
  flex-direction: column;
  padding: 4px;
  border-radius: 10px;
  background: rgba(var(--rlm-window-rgba), 1);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.18);
  border: 1px solid rgba(var(--rlm-border-rgba), 1);
`;

export const MentionItem = styled.button<{ selected: boolean }>`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: none;
  border-radius: 6px;
  text-align: left;
  color: rgba(var(--rlm-text-rgba), 1);
  background: ${(p) =>
    p.selected ? 'rgba(var(--rlm-overlay-hover-rgba))' : 'transparent'};
  cursor: pointer;
  min-width: 0;
`;

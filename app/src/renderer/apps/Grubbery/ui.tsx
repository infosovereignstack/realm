import { ReactNode, useEffect, useState } from 'react';
import { observer } from 'mobx-react';
import styled, { css, keyframes } from 'styled-components';

import { Avatar, Flex, Icon } from '@holium/design-system/general';

import { browserState } from 'renderer/apps/Browser/store';
import { nativeApps } from 'renderer/apps/nativeApps';
import { useAppState } from 'renderer/stores/app.store';
import { GrubberyIPC } from 'renderer/stores/ipc';
import { useShipStore } from 'renderer/stores/ship.store';

import { AppState, useGrubberyStatus } from './grub';

/**
 * Pieces Mail, Calendar and Forum share, so the three read as one family
 * and as Realm: the window's own translucency, hairline borders in the
 * theme's text colour, the accent for selection.
 */

export const text = (a: number) => `rgba(var(--rlm-text-rgba), ${a})`;
export const accent = (a = 1) => `rgba(var(--rlm-accent-rgba), ${a})`;

export const AppShell = styled.div`
  position: relative;
  display: flex;
  flex: 1;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  font-family: var(--rlm-font);
  color: rgba(var(--rlm-text-rgba), 1);
  user-select: none;
`;

export const Sidebar = styled.div<{ width?: number }>`
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  width: ${(p) => p.width ?? 220}px;
  height: 100%;
  padding: 8px 8px 10px;
  gap: 2px;
  overflow-y: auto;
  background: rgba(var(--rlm-text-rgba), 0.025);
  border-right: 1px solid rgba(var(--rlm-text-rgba), 0.07);
`;

export const SidebarHeading = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 14px 8px 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: rgba(var(--rlm-text-rgba), 0.45);
`;

const ItemRow = styled.button<{ active?: boolean }>`
  all: unset;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 13px;
  cursor: pointer;
  color: rgba(var(--rlm-text-rgba), 0.9);
  ${(p) =>
    p.active
      ? css`
          background: rgba(var(--rlm-text-rgba), 0.09);
          font-weight: 500;
        `
      : css`
          &:hover {
            background: rgba(var(--rlm-text-rgba), 0.05);
          }
        `}
  .label {
    flex: 1;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .count {
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.5);
    font-variant-numeric: tabular-nums;
  }
`;

export const SidebarItem = ({
  icon,
  label,
  count,
  active,
  onClick,
  id,
  trailing,
}: {
  icon?: ReactNode;
  label: ReactNode;
  count?: number;
  active?: boolean;
  onClick?: () => void;
  id?: string;
  trailing?: ReactNode;
}) => (
  <ItemRow id={id} active={active} onClick={onClick} type="button">
    {icon && (
      <Flex width={18} justifyContent="center" style={{ opacity: 0.8 }}>
        {icon}
      </Flex>
    )}
    <span className="label">{label}</span>
    {trailing}
    {count ? <span className="count">{count}</span> : null}
  </ItemRow>
);

export const Toolbar = styled.div`
  display: flex;
  align-items: center;
  flex-shrink: 0;
  gap: 2px;
  height: 46px;
  padding: 0 10px;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.07);
`;

export const ToolbarTitle = styled.div`
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 0 6px;
  .title {
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    font-size: 11px;
    color: rgba(var(--rlm-text-rgba), 0.5);
  }
`;

export const Spacer = styled.div`
  flex: 1;
`;

export const Divider = styled.div`
  width: 1px;
  height: 18px;
  margin: 0 4px;
  background: rgba(var(--rlm-text-rgba), 0.1);
`;

const ToolBtn = styled.button<{ active?: boolean; danger?: boolean }>`
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 30px;
  height: 30px;
  padding: 0 7px;
  border-radius: 6px;
  font-size: 13px;
  cursor: pointer;
  color: rgba(var(--rlm-text-rgba), 0.75);
  svg {
    fill: currentColor;
  }
  &:hover:not(:disabled) {
    background: rgba(var(--rlm-text-rgba), 0.07);
    color: rgba(var(--rlm-text-rgba), 1);
  }
  &:disabled {
    opacity: 0.3;
    cursor: default;
  }
  ${(p) =>
    p.active &&
    css`
      background: rgba(var(--rlm-text-rgba), 0.09);
      color: rgba(var(--rlm-text-rgba), 1);
    `}
  ${(p) =>
    p.danger &&
    css`
      &:hover:not(:disabled) {
        color: rgba(var(--rlm-intent-alert-rgba), 1);
      }
    `}
`;

export const ToolButton = ({
  title,
  onClick,
  disabled,
  children,
  active,
  danger,
}: {
  title: string;
  onClick?: (e: React.MouseEvent) => void;
  disabled?: boolean;
  children: ReactNode;
  active?: boolean;
  danger?: boolean;
}) => (
  <ToolBtn
    type="button"
    title={title}
    aria-label={title}
    onClick={onClick}
    disabled={disabled}
    active={active}
    danger={danger}
  >
    {children}
  </ToolBtn>
);

export const Button = styled.button<{ primary?: boolean; danger?: boolean }>`
  all: unset;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: 30px;
  padding: 0 14px;
  border-radius: 7px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  background: rgba(var(--rlm-text-rgba), 0.07);
  color: rgba(var(--rlm-text-rgba), 0.9);
  &:hover:not(:disabled) {
    background: rgba(var(--rlm-text-rgba), 0.11);
  }
  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
  ${(p) =>
    p.primary &&
    css`
      background: rgba(var(--rlm-accent-rgba), 1);
      color: #fff;
      &:hover:not(:disabled) {
        background: rgba(var(--rlm-accent-rgba), 0.88);
      }
    `}
  ${(p) =>
    p.danger &&
    css`
      background: rgba(var(--rlm-intent-alert-rgba), 0.12);
      color: rgba(var(--rlm-intent-alert-rgba), 1);
      &:hover:not(:disabled) {
        background: rgba(var(--rlm-intent-alert-rgba), 0.2);
      }
    `}
`;

const fieldCss = css`
  box-sizing: border-box;
  width: 100%;
  border: 1px solid rgba(var(--rlm-text-rgba), 0.1);
  border-radius: 7px;
  background: rgba(var(--rlm-input-rgba), 0.6);
  color: rgba(var(--rlm-text-rgba), 1);
  font-family: var(--rlm-font);
  font-size: 13px;
  outline: none;
  user-select: text;
  &::placeholder {
    color: rgba(var(--rlm-text-rgba), 0.35);
  }
  &:focus {
    border-color: rgba(var(--rlm-accent-rgba), 0.7);
    box-shadow: 0 0 0 3px rgba(var(--rlm-accent-rgba), 0.15);
  }
`;

export const Input = styled.input`
  ${fieldCss}
  height: 30px;
  padding: 0 10px;
`;

export const TextArea = styled.textarea`
  ${fieldCss}
  padding: 8px 10px;
  line-height: 1.5;
  resize: vertical;
`;

export const Select = styled.select`
  ${fieldCss}
  height: 30px;
  padding: 0 8px;
`;

export const FieldLabel = styled.label`
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  font-weight: 500;
  color: rgba(var(--rlm-text-rgba), 0.6);
`;

const SearchWrap = styled.div`
  position: relative;
  display: flex;
  align-items: center;
  flex: 1;
  svg {
    position: absolute;
    left: 8px;
    fill: rgba(var(--rlm-text-rgba), 0.4);
    pointer-events: none;
  }
  input {
    ${fieldCss}
    height: 28px;
    padding: 0 26px 0 28px;
    border-color: transparent;
    background: rgba(var(--rlm-text-rgba), 0.06);
  }
  .clear {
    all: unset;
    position: absolute;
    right: 6px;
    width: 16px;
    height: 16px;
    border-radius: 8px;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(var(--rlm-text-rgba), 0.25);
    color: rgba(var(--rlm-window-rgba), 1);
    font-size: 11px;
    line-height: 1;
  }
`;

export const SearchField = ({
  value,
  onChange,
  placeholder = 'Search',
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  inputRef?: React.Ref<HTMLInputElement>;
}) => (
  <SearchWrap>
    <Icon name="Search" size={14} />
    <input
      ref={inputRef}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          onChange('');
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
    {value && (
      <button
        type="button"
        className="clear"
        aria-label="Clear search"
        onClick={() => onChange('')}
      >
        ×
      </button>
    )}
  </SearchWrap>
);

const spin = keyframes`to { transform: rotate(360deg); }`;
export const Spinner = styled.div<{ size?: number }>`
  width: ${(p) => p.size ?? 18}px;
  height: ${(p) => p.size ?? 18}px;
  border-radius: 50%;
  border: 2px solid rgba(var(--rlm-text-rgba), 0.12);
  border-top-color: rgba(var(--rlm-text-rgba), 0.55);
  animation: ${spin} 0.8s linear infinite;
`;

const EmptyWrap = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  text-align: center;
  color: rgba(var(--rlm-text-rgba), 0.4);
  .title {
    font-size: 17px;
    font-weight: 600;
    color: rgba(var(--rlm-text-rgba), 0.45);
  }
  .body {
    max-width: 340px;
    font-size: 13px;
    line-height: 1.45;
  }
`;

export const Empty = ({
  title,
  children,
  action,
}: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) => (
  <EmptyWrap>
    <div className="title">{title}</div>
    {children && <div className="body">{children}</div>}
    {action}
  </EmptyWrap>
);

/** A banner along the top of a pane: an error, or a line about a send. */
export const Banner = styled.div<{ tone?: 'error' | 'info' }>`
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 12px;
  font-size: 12px;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.07);
  background: ${(p) =>
    p.tone === 'error'
      ? 'rgba(var(--rlm-intent-alert-rgba), 0.1)'
      : 'rgba(var(--rlm-accent-rgba), 0.08)'};
  color: ${(p) =>
    p.tone === 'error'
      ? 'rgba(var(--rlm-intent-alert-rgba), 1)'
      : 'rgba(var(--rlm-text-rgba), 0.8)'};
  span {
    flex: 1;
  }
  button {
    all: unset;
    cursor: pointer;
    font-weight: 600;
  }
`;

// ── sheets ─────────────────────────────────────────────────────────────

const Scrim = styled.div`
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 36px;
  background: rgba(0, 0, 0, 0.18);
`;

const SheetCard = styled.div<{ width: number }>`
  display: flex;
  flex-direction: column;
  width: ${(p) => p.width}px;
  max-width: calc(100% - 40px);
  max-height: calc(100% - 60px);
  border-radius: 12px;
  overflow: hidden;
  background: rgba(var(--rlm-window-rgba), 1);
  border: 1px solid rgba(var(--rlm-text-rgba), 0.1);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.28), 0 2px 8px rgba(0, 0, 0, 0.12);
`;

export const SheetHeader = styled.div`
  display: flex;
  align-items: center;
  gap: 8px;
  height: 46px;
  flex-shrink: 0;
  padding: 0 10px 0 16px;
  border-bottom: 1px solid rgba(var(--rlm-text-rgba), 0.07);
  .title {
    flex: 1;
    font-size: 14px;
    font-weight: 600;
  }
`;

export const SheetBody = styled.div`
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px;
  overflow-y: auto;
  user-select: text;
`;

export const SheetFooter = styled.div`
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 16px;
  border-top: 1px solid rgba(var(--rlm-text-rgba), 0.07);
`;

export const Sheet = ({
  width = 480,
  onClose,
  children,
}: {
  width?: number;
  onClose: () => void;
  children: ReactNode;
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <SheetCard width={width}>{children}</SheetCard>
    </Scrim>
  );
};

// ── ships ──────────────────────────────────────────────────────────────

const ShipAvatarPresenter = ({
  patp,
  size = 28,
}: {
  patp: string;
  size?: number;
}) => {
  const { friends } = useShipStore();
  const m = friends.getContactAvatarMetadata(patp);
  return (
    <Avatar
      simple
      patp={patp}
      avatar={m.avatar || null}
      size={size}
      sigilColor={[m.color || '#000000', '#ffffff']}
      borderRadiusOverride={`${Math.round(size / 4)}px`}
    />
  );
};
export const ShipAvatar = observer(ShipAvatarPresenter);

/** A ship's nickname, if your contacts have one, else its @p. */
export const useShipName = () => {
  const { friends } = useShipStore();
  return (patp: string) => {
    const n = friends.getContactAvatarMetadata(patp).nickname;
    return n && n.length ? n : patp;
  };
};

// ── glyphs Realm's icon set lacks ────────────────────────────────────

const G = ({ size = 16, children }: { size?: number; children: ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ fill: 'none', flexShrink: 0 }}
  >
    {children}
  </svg>
);

export const Glyph = {
  Inbox: (p: { size?: number }) => (
    <G {...p}>
      <path d="M3 13h5l1.5 3h5L16 13h5" />
      <path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z" />
    </G>
  ),
  Sent: (p: { size?: number }) => (
    <G {...p}>
      <path d="M21 3 10 14" />
      <path d="m21 3-7 18-4-7-7-4z" />
    </G>
  ),
  Draft: (p: { size?: number }) => (
    <G {...p}>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6" />
      <path d="M8 13h8M8 17h5" />
    </G>
  ),
  Archive: (p: { size?: number }) => (
    <G {...p}>
      <rect x="3" y="4" width="18" height="5" rx="1.2" />
      <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" />
      <path d="M10 13h4" />
    </G>
  ),
  AllMail: (p: { size?: number }) => (
    <G {...p}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </G>
  ),
  Tag: (p: { size?: number }) => (
    <G {...p}>
      <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z" />
      <circle cx="7.5" cy="7.5" r="1.3" />
    </G>
  ),
  Reply: (p: { size?: number }) => (
    <G {...p}>
      <path d="M9 7 4 12l5 5" />
      <path d="M4 12h10a6 6 0 0 1 6 6v1" />
    </G>
  ),
  ReplyAll: (p: { size?: number }) => (
    <G {...p}>
      <path d="M8 7l-5 5 5 5" />
      <path d="M13 7l-5 5 5 5" />
      <path d="M8 12h7a6 6 0 0 1 6 6v1" />
    </G>
  ),
  Forward: (p: { size?: number }) => (
    <G {...p}>
      <path d="m15 7 5 5-5 5" />
      <path d="M20 12H10a6 6 0 0 0-6 6v1" />
    </G>
  ),
  Trash: (p: { size?: number }) => (
    <G {...p}>
      <path d="M4 7h16" />
      <path d="M10 11v6M14 11v6" />
      <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
      <path d="M9 7V4h6v3" />
    </G>
  ),
  Compose: (p: { size?: number }) => (
    <G {...p}>
      <path d="M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6" />
      <path d="M18.4 2.6a2 2 0 0 1 2.9 2.9L12 14.8 8 16l1.2-4z" />
    </G>
  ),
  Envelope: (p: { size?: number }) => (
    <G {...p}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3.5 6 8.5 7 8.5-7" />
    </G>
  ),
  Clip: (p: { size?: number }) => (
    <G {...p}>
      <path d="m21 11-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" />
    </G>
  ),
  Shield: (p: { size?: number }) => (
    <G {...p}>
      <path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z" />
      <path d="m9 12 2 2 4-4" />
    </G>
  ),
  Warning: (p: { size?: number }) => (
    <G {...p}>
      <path d="M12 3 2 20h20z" />
      <path d="M12 10v4M12 17h.01" />
    </G>
  ),
  ChevronLeft: (p: { size?: number }) => (
    <G {...p}>
      <path d="m15 6-6 6 6 6" />
    </G>
  ),
  ChevronRight: (p: { size?: number }) => (
    <G {...p}>
      <path d="m9 6 6 6-6 6" />
    </G>
  ),
  Plus: (p: { size?: number }) => (
    <G {...p}>
      <path d="M12 5v14M5 12h14" />
    </G>
  ),
  Up: (p: { size?: number }) => (
    <G {...p}>
      <path d="M12 5 5 13h4.5v6h5v-6H19z" />
    </G>
  ),
  Down: (p: { size?: number }) => (
    <G {...p}>
      <path d="M12 19 5 11h4.5V5h5v6H19z" />
    </G>
  ),
  Comment: (p: { size?: number }) => (
    <G {...p}>
      <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" />
    </G>
  ),
  Pin: (p: { size?: number }) => (
    <G {...p}>
      <path d="M9 3h6l-1 6 4 4H6l4-4z" />
      <path d="M12 13v8" />
    </G>
  ),
  Link: (p: { size?: number }) => (
    <G {...p}>
      <path d="M10 14a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7L12 6.3" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7L12 17.7" />
    </G>
  ),
  Globe: (p: { size?: number }) => (
    <G {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </G>
  ),
  Board: (p: { size?: number }) => (
    <G {...p}>
      <path d="M5 4h14a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z" />
    </G>
  ),
  Lock: (p: { size?: number }) => (
    <G {...p}>
      <rect x="5" y="11" width="14" height="9" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </G>
  ),
  Refresh: (p: { size?: number }) => (
    <G {...p}>
      <path d="M20 11a8 8 0 0 0-14.3-4.3L4 9" />
      <path d="M4 4v5h5" />
      <path d="M4 13a8 8 0 0 0 14.3 4.3L20 15" />
      <path d="M20 20v-5h-5" />
    </G>
  ),
  Location: (p: { size?: number }) => (
    <G {...p}>
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </G>
  ),
  Clock: (p: { size?: number }) => (
    <G {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </G>
  ),
  Repeat: (p: { size?: number }) => (
    <G {...p}>
      <path d="m17 2 3 3-3 3" />
      <path d="M4 11V9a4 4 0 0 1 4-4h12" />
      <path d="m7 22-3-3 3-3" />
      <path d="M20 13v2a4 4 0 0 1-4 4H4" />
    </G>
  ),
  People: (p: { size?: number }) => (
    <G {...p}>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6" />
    </G>
  ),
};

// ── the setup gate ─────────────────────────────────────────────────────

const GateWrap = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 32px;
  text-align: center;
  img {
    width: 72px;
    height: 72px;
    border-radius: 16px;
    box-shadow: var(--rlm-box-shadow-1);
  }
  .title {
    font-size: 20px;
    font-weight: 600;
  }
  .body {
    max-width: 400px;
    font-size: 13px;
    line-height: 1.5;
    color: rgba(var(--rlm-text-rgba), 0.6);
  }
  .row {
    display: flex;
    gap: 8px;
    margin-top: 4px;
  }
  .note {
    font-size: 12px;
    color: rgba(var(--rlm-text-rgba), 0.45);
  }
`;

const GatePresenter = ({
  app,
  appName,
  grubName,
  image,
  children,
}: {
  app: 'auspex' | 'calendar' | 'lattice';
  /** what Realm calls it: Mail */
  appName: string;
  /** what Grubbery calls it: Auspex */
  grubName: string;
  image: string;
  children: ReactNode;
}) => {
  const { shellStore, loggedInAccount } = useAppState();
  const { status, checking, check } = useGrubberyStatus();
  const [installing, setInstalling] = useState(false);
  const state: AppState | undefined = status?.apps[app];

  // while Grubbery installs (it builds its apps itself), look again now and then
  useEffect(() => {
    if (state === 'ready') return;
    const t = setInterval(check, installing ? 8000 : 30000);
    return () => clearInterval(t);
  }, [state, installing]);

  if (state === 'ready') return <>{children}</>;

  if (!status) {
    return (
      <GateWrap>
        <Spinner size={22} />
      </GateWrap>
    );
  }

  const openPermits = () => {
    const shipUrl = loggedInAccount?.serverUrl ?? '';
    browserState.setUrl(`${shipUrl}/apps/grubbery/permits`);
    shellStore.openWindow(nativeApps['os-browser'] as any);
  };

  const install = async () => {
    setInstalling(true);
    await GrubberyIPC.installGrubbery();
    check();
  };

  let title: string;
  let body: ReactNode;
  let actions: ReactNode;
  if (state === 'offline') {
    title = 'Your ship isn’t answering';
    body = `${appName} will load as soon as your ship is reachable again.`;
    actions = (
      <Button onClick={check} disabled={checking}>
        Try again
      </Button>
    );
  } else if (!status.grubbery) {
    title = `${appName} runs on Grubbery`;
    body = (
      <>
        {appName} keeps everything on your own ship, using {grubName} inside
        Grubbery. Install Grubbery from ~ricsul-bilwyt and it sets up {grubName}{' '}
        for you.
      </>
    );
    actions = (
      <Button primary onClick={install} disabled={installing}>
        {installing ? 'Installing…' : 'Install Grubbery'}
      </Button>
    );
  } else {
    title = `Allow ${grubName} in Grubbery`;
    body = (
      <>
        Grubbery is installed. {grubName} starts once you approve the
        permissions it asks for, under Permits in Grubbery.
      </>
    );
    actions = (
      <>
        <Button primary onClick={openPermits}>
          Open Permits
        </Button>
        <Button onClick={check} disabled={checking}>
          Check again
        </Button>
      </>
    );
  }

  return (
    <GateWrap>
      <img src={image} alt="" />
      <div className="title">{title}</div>
      <div className="body">{body}</div>
      <div className="row">{actions}</div>
      {installing && !status.grubbery && (
        <div className="note">
          Grubbery takes a few minutes to arrive and build its apps.
        </div>
      )}
    </GateWrap>
  );
};

export const GrubberyGate = observer(GatePresenter);

import type { ReactNode } from 'react';
import { RaccoonAvatar } from './Raccoon.tsx';

/**
 * A friendly "nothing here" card: a picture, a short title, one sentence, and the buttons that fix it.
 * Used for empty pages, filters that match nothing, and things that can't be found.
 */
export function EmptyState({ art, title, children, actions }: {
  /** An emoji, or anything to show instead of the raccoon. */
  art?: ReactNode;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="card empty-state">
      <div className="empty-art" aria-hidden>{art ?? <RaccoonAvatar variant="chef" size={72} />}</div>
      <h2>{title}</h2>
      {children && <p className="muted">{children}</p>}
      {actions && <div className="row empty-actions">{actions}</div>}
    </div>
  );
}

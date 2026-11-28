import { CircleCheckIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

import { Button } from '@/components/ui/button';

interface ToastMessageProps {
  /** What to say, such as "WEB-13 created"; null shows nothing. */
  message: ReactNode;
  onDismiss: () => void;
  /**
   * `error` for a failure the user must notice, such as a board move the server refused (BRD-2):
   * a warning icon, and an alert, so screen readers say it at once. It stays until dismissed.
   */
  tone?: 'success' | 'error';
}

const TONE_ICONS = { success: CircleCheckIcon, error: TriangleAlertIcon } as const;

/**
 * A short confirmation in the bottom corner, where the board's other messages go (wireframe 03
 * C): "WEB-13 created" (TKT-1), "Changes saved" (TKT-3), "Couldn't move WEB-12" (BRD-2). The
 * status (or alert) paragraph is always in the page, so screen readers announce the message as
 * soon as it appears (WCAG 4.1.3); the Dismiss button sits outside it, so they hear only the
 * message.
 */
export function ToastMessage({
  message,
  onDismiss,
  tone = 'success',
}: ToastMessageProps): ReactElement {
  const isShown = message !== null;
  const Icon = TONE_ICONS[tone];

  return (
    // pointer-events-none: clicks pass through the empty space around the message.
    <div className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex justify-end sm:inset-x-6">
      <div
        className={
          isShown
            ? 'pointer-events-auto flex items-center gap-2 rounded-xl bg-popover py-2 pr-2 pl-3 text-sm text-popover-foreground shadow-lg ring-1 ring-foreground/10 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-2'
            : undefined
        }
      >
        {/* A status region waits in the page for its message; an alert is announced when it
            appears, so it is only there while it has something to say. */}
        <p
          role={tone === 'success' ? 'status' : isShown ? 'alert' : undefined}
          className="flex items-center gap-2"
        >
          {isShown && (
            <>
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span>{message}</span>
            </>
          )}
        </p>
        {isShown && (
          <Button variant="ghost" size="icon-sm" onClick={onDismiss}>
            <XIcon aria-hidden="true" />
            <span className="sr-only">Dismiss</span>
          </Button>
        )}
      </div>
    </div>
  );
}

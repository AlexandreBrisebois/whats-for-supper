'use client';

import { useEffect, useId, useState } from 'react';
import { Copy, RefreshCw, Share2, X } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import {
  formatHostingShortDate,
  issueHostingParticipantLink,
  newHostingMutationId,
  type HostingParticipantDto,
} from '@/lib/api/hosting';
import { t, tWithVars } from '@/locales';

export interface HostingGuestInviteDialogProps {
  isOpen: boolean;
  occasionId: string;
  occasionTitle: string;
  supperDate: unknown;
  participant: HostingParticipantDto | null;
  onClose: () => void;
}

export function HostingGuestInviteDialog({
  isOpen,
  occasionId,
  occasionTitle,
  supperDate,
  participant,
  onClose,
}: HostingGuestInviteDialogProps) {
  const { locale } = useLocale();
  const titleId = useId();
  const [retrySeq, setRetrySeq] = useState(0);
  const [copied, setCopied] = useState(false);

  const participantId = participant?.id ? String(participant.id) : '';
  const participantName = participant?.displayName ?? '';
  const expectedKey =
    isOpen && occasionId && participantId ? `${occasionId}:${participantId}:${retrySeq}` : '';

  const [linkState, setLinkState] = useState<{
    key: string;
    status: 'generating' | 'ready' | 'error';
    link: string;
  }>({ key: '', status: 'generating', link: '' });

  useEffect(() => {
    if (!expectedKey || !occasionId || !participantId) return;
    let active = true;
    const key = expectedKey;
    void issueHostingParticipantLink(occasionId, participantId, newHostingMutationId())
      .then((issued) => {
        if (!active) return;
        const path = issued.path ?? (issued.token ? `/hosting/${issued.token}` : '');
        const fullUrl =
          typeof window !== 'undefined' && path
            ? new URL(path, window.location.origin).toString()
            : path;
        setLinkState({ key, status: 'ready', link: fullUrl });
      })
      .catch(() => {
        if (!active) return;
        setLinkState({ key, status: 'error', link: '' });
      });
    return () => {
      active = false;
    };
  }, [expectedKey, occasionId, participantId]);

  const status = linkState.key === expectedKey ? linkState.status : 'generating';
  const link = linkState.key === expectedKey ? linkState.link : '';

  const { panelRef, onKeyDown } = useDialogFocus(onClose);

  if (!isOpen || !participant) return null;

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const dateLabel = formatHostingShortDate(supperDate, locale);
  const shareText = tWithVars(
    'hostingHost.shareText',
    '{{name}}, help pick the menu for {{title}} on {{date}}: {{link}}',
    {
      name: participantName,
      title: occasionTitle,
      date: dateLabel,
      link,
    },
    locale
  );

  const handleCopy = async () => {
    if (status !== 'ready' || !link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {}
  };

  const handleShare = async () => {
    if (status !== 'ready' || !link || !canNativeShare) return;
    try {
      await navigator.share({
        title: occasionTitle,
        text: shareText,
        url: link,
      });
    } catch {}
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-charcoal/45 px-4 backdrop-blur-sm"
      onClick={onClose}
      data-testid="hosting-invite-backdrop"
    >
      <div
        ref={panelRef as React.RefObject<HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        onClick={(event) => event.stopPropagation()}
        data-testid="hosting-invite-dialog"
        className="flex w-full max-w-sm flex-col gap-4 rounded-[2rem] border border-chrome-line bg-cream p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <h2
              id={titleId}
              className="break-words font-heading text-lg font-extrabold text-ink-body"
            >
              {tWithVars(
                'hostingHost.inviteTitle',
                'Invite {{name}}',
                { name: participantName },
                locale
              )}
            </h2>
            <p className="mt-0.5 break-words text-xs font-medium text-ink-muted">
              {dateLabel ? `${occasionTitle} · ${dateLabel}` : occasionTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close', locale)}
            data-testid="hosting-invite-close"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-muted transition-colors hover:bg-charcoal-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {status === 'error' ? (
          <div className="rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3">
            <p role="alert" className="text-xs font-semibold text-hearth-ink">
              {tWithVars(
                'hostingHost.inviteLoadError',
                "Could not load {{name}}'s invite link.",
                {
                  name: participantName,
                },
                locale
              )}
            </p>
          </div>
        ) : (
          <div
            data-testid="hosting-invite-link"
            className="rounded-2xl border border-chrome-line bg-white px-4 py-3 text-xs font-mono text-ink-muted break-all select-all"
          >
            {status === 'generating'
              ? t('hostingHost.generatingLink', 'Generating link…', locale)
              : link}
          </div>
        )}

        {copied && status === 'ready' && (
          <p
            data-testid="hosting-invite-copied"
            className="-mt-1 text-center text-xs font-semibold text-garden-ink"
          >
            {t('hostingHost.linkCopied', 'Link copied!', locale)}
          </p>
        )}

        <div className="flex flex-wrap gap-2.5">
          {status === 'error' && (
            <button
              type="button"
              onClick={() => {
                setCopied(false);
                setRetrySeq((seq) => seq + 1);
              }}
              data-testid="hosting-invite-retry"
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-hearth-fill px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <RefreshCw size={16} aria-hidden="true" />
              <span>{t('hostingHost.tryAgain', 'Try again', locale)}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={status !== 'ready'}
            data-testid="hosting-invite-copy"
            className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 text-sm font-bold text-ink-body transition-colors hover:bg-charcoal-50 disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <Copy size={16} aria-hidden="true" />
            <span>{t('hostingHost.copy', 'Copy', locale)}</span>
          </button>

          {canNativeShare && status !== 'error' && (
            <button
              type="button"
              onClick={() => void handleShare()}
              disabled={status !== 'ready'}
              data-testid="hosting-invite-share"
              className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-2xl bg-hearth-fill px-4 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <Share2 size={16} aria-hidden="true" />
              <span>{t('hostingHost.share', 'Share', locale)}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

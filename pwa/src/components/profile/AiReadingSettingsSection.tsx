'use client';

import { useId, useState } from 'react';
import { ChevronDown, RefreshCw, Sparkles } from 'lucide-react';
import { useAiCapability } from '@/components/ai/AiCapabilityProvider';
import { useLocale } from '@/components/common/LocaleProvider';
import { Button } from '@/components/ui/button';
import { checkAiCapabilityStatus, fillUnfinishedRecipes } from '@/lib/api/settings';
import { t, tWithVars } from '@/locales';

export function AiReadingSettingsSection() {
  const headingId = useId();
  const howItWorksId = useId();
  const { locale } = useLocale();
  const { aiStatus, aiPausedReason } = useAiCapability();

  const [checking, setChecking] = useState(false);
  const [stillPausedNotice, setStillPausedNotice] = useState(false);
  const [checkError, setCheckError] = useState(false);

  const [filling, setFilling] = useState(false);
  const [filledCount, setFilledCount] = useState<number | null>(null);
  const [fillError, setFillError] = useState(false);
  const [howItWorksOpen, setHowItWorksOpen] = useState(false);

  if (aiStatus === 'unconfigured') return null;

  async function handleCheckAgain() {
    if (checking) return;
    setChecking(true);
    setStillPausedNotice(false);
    setCheckError(false);
    try {
      const result = await checkAiCapabilityStatus();
      if (result.aiStatus === 'paused') {
        setStillPausedNotice(true);
      }
    } catch {
      setCheckError(true);
    } finally {
      setChecking(false);
    }
  }

  async function handleFillUnfinished() {
    if (filling) return;
    setFilling(true);
    setFilledCount(null);
    setFillError(false);
    try {
      const count = await fillUnfinishedRecipes();
      setFilledCount(count);
    } catch {
      setFillError(true);
    } finally {
      setFilling(false);
    }
  }

  const isPaused = aiStatus === 'paused';

  return (
    <section
      data-testid="ai-reading-settings-section"
      aria-labelledby={headingId}
      className={`min-w-0 rounded-3xl border p-6 shadow-sm ${
        isPaused ? 'border-sunlight-line bg-ochre-50' : 'border-chrome-line bg-white'
      }`}
    >
      <div className="flex items-start gap-3">
        <Sparkles
          size={20}
          aria-hidden="true"
          className={`mt-0.5 shrink-0 ${isPaused ? 'text-sunlight-ink' : 'text-hearth-ink'}`}
        />
        <div className="min-w-0 flex-1 space-y-2">
          <h2 id={headingId} className="font-heading text-lg font-bold text-ink-body">
            {t('aiReading.title', 'Recipe Assistant', locale)}
          </h2>
          {isPaused ? (
            <p className="text-sm leading-relaxed text-ink-body">
              {aiPausedReason === 'limit_reached'
                ? t(
                    'aiReading.pausedLimitBody',
                    'Recipe Assistant is paused because your AI limit was reached. You can still add and cook recipes manually.',
                    locale
                  )
                : t(
                    'aiReading.pausedBody',
                    'Recipe Assistant is paused right now. You can still add and cook recipes manually.',
                    locale
                  )}
            </p>
          ) : (
            <p className="text-sm leading-relaxed text-ink-muted">
              {t(
                'aiReading.activeBody',
                'Photos, links, and PDFs are turned into full recipes automatically.',
                locale
              )}
            </p>
          )}
        </div>
      </div>

      <div className="mt-4 flex flex-col gap-3">
        {isPaused ? (
          <Button
            type="button"
            variant="primary"
            size="md"
            data-testid="ai-reading-check-again"
            disabled={checking}
            onClick={() => void handleCheckAgain()}
            className="min-h-12 w-full min-w-0 gap-2 whitespace-normal text-center text-sm"
          >
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={checking ? 'animate-spin motion-reduce:animate-none shrink-0' : 'shrink-0'}
            />
            <span className="min-w-0 break-words">
              {checking
                ? t('aiReading.checking', 'Checking…', locale)
                : t('aiReading.checkAgain', 'Check again', locale)}
            </span>
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="md"
            data-testid="ai-reading-fill-unfinished"
            disabled={filling}
            onClick={() => void handleFillUnfinished()}
            className="min-h-12 w-full min-w-0 gap-2 whitespace-normal text-center text-sm"
          >
            <RefreshCw
              size={16}
              aria-hidden="true"
              className={filling ? 'animate-spin motion-reduce:animate-none shrink-0' : 'shrink-0'}
            />
            <span className="min-w-0 break-words">
              {filling
                ? t('aiReading.fillingUnfinished', 'Queueing unfinished recipes…', locale)
                : t('aiReading.fillUnfinished', 'Fill in unfinished recipes', locale)}
            </span>
          </Button>
        )}

        {stillPausedNotice && (
          <p
            role="status"
            data-testid="ai-reading-still-paused"
            className="rounded-2xl border border-sunlight-line bg-white px-4 py-3 text-xs font-semibold text-sunlight-ink"
          >
            {t('aiReading.stillPaused', 'Still paused — try again later.', locale)}
          </p>
        )}

        {checkError && (
          <p
            role="alert"
            data-testid="ai-reading-check-error"
            className="rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-xs font-semibold text-hearth-ink"
          >
            {t('aiReading.checkError', 'Could not check right now. Try again.', locale)}
          </p>
        )}

        {filledCount !== null && (
          <p
            role="status"
            data-testid="ai-reading-fill-status"
            className="rounded-2xl border border-garden-line bg-sage-50 px-4 py-3 text-xs font-bold text-garden-ink"
          >
            {filledCount > 0
              ? tWithVars(
                  'aiReading.fillQueued',
                  'Queued {{count}} unfinished recipes to fill in overnight.',
                  { count: filledCount },
                  locale
                )
              : t('aiReading.fillNone', 'All recipes are already filled in.', locale)}
          </p>
        )}

        {fillError && (
          <p
            role="alert"
            data-testid="ai-reading-fill-error"
            className="rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-xs font-semibold text-hearth-ink"
          >
            {t('aiReading.fillError', 'Could not queue unfinished recipes right now.', locale)}
          </p>
        )}

        <div className="mt-4 border-t border-chrome-line pt-2">
          <button
            type="button"
            data-testid="ai-reading-how-it-works-toggle"
            aria-expanded={howItWorksOpen}
            aria-controls={howItWorksId}
            onClick={() => setHowItWorksOpen((open) => !open)}
            className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl px-1 py-2 text-left text-sm font-bold text-ink-body transition-colors hover:bg-sage-50/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <span>
              {howItWorksOpen
                ? t('aiReading.hideDetails', 'Hide details', locale)
                : t('aiReading.howItWorks', 'How it works', locale)}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={`h-5 w-5 shrink-0 text-ink-body transition-transform motion-reduce:transition-none ${
                howItWorksOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {howItWorksOpen && (
            <div
              id={howItWorksId}
              data-testid="ai-reading-how-it-works-body"
              className="mt-2 space-y-2 rounded-2xl border border-chrome-line bg-cream p-4"
            >
              <p className="text-sm font-bold text-ink-body">
                {t('aiReading.howItWorksLead', 'Complete unfinished recipes overnight.', locale)}
              </p>
              <p className="text-sm leading-relaxed text-ink-muted">
                {t(
                  'aiReading.howItWorksBody',
                  'Use “Fill in unfinished recipes” to add missing dish photos, categories, and vegetarian tags to recipes you typed in or that were interrupted earlier.',
                  locale
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

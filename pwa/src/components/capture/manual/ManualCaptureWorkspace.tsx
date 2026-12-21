'use client';

import { useId, useState, type ChangeEvent, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Camera, ChevronDown, FileText, Globe, ImagePlus, Loader2, Upload } from 'lucide-react';
import { useAiCapability } from '@/components/ai/AiCapabilityProvider';
import { useLocale } from '@/components/common/LocaleProvider';
import { Button } from '@/components/ui/button';
import { MEAL_TYPE_OPTIONS } from '@/components/recipes/detail/useRecipeInlineEditor';
import type { UpdateRecipeDto_mealTypes } from '@/lib/api/generated/models/index';
import {
  captureUrl,
  createManualRecipe,
  createPdfRecipe,
  importRecipeShareBundle,
  parseRecipeBundleFile,
  searchRecipes,
  uploadRecipeOriginal,
  uploadUserRecipeHero,
} from '@/lib/api/recipes';
import { ROUTES } from '@/lib/constants/routes';
import { minutesToIsoDuration } from '@/lib/duration';
import { t, tWithVars } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import { CaptureHeader } from '../CaptureHeader';
import {
  CAPTURE_ALERT_CLASS,
  CAPTURE_FIELD_INPUT_BASE,
  CAPTURE_SECONDARY_ACTION_BTN_CLASS,
} from '../minimal/AppreciationFieldset';
import { MultiBundleImportReview, type MultiBundleReviewItem } from './MultiBundleImportReview';
import { PausedAiCaptureNotice } from './PausedAiCaptureNotice';

type ManualCaptureMode = 'write' | 'link' | 'pdf' | 'bundle';

interface ManualCaptureWorkspaceProps {
  initialUrl?: string;
  initialReturnTo?: string;
  intent?: string;
}

export function ManualCaptureWorkspace({
  initialUrl = '',
  initialReturnTo,
  intent,
}: ManualCaptureWorkspaceProps) {
  const { locale } = useLocale();
  const { aiStatus } = useAiCapability();
  const router = useRouter();
  const memberId = useFamilyStore((state) => state.selectedFamilyMemberId);

  const nameId = useId();
  const servingsId = useId();
  const timeId = useId();
  const cuisineId = useId();
  const notesId = useId();
  const linkUrlId = useId();
  const linkNotesId = useId();
  const pdfNotesId = useId();

  const [activeMode, setActiveMode] = useState<ManualCaptureMode>(initialUrl ? 'link' : 'write');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [servings, setServings] = useState('');
  const [totalMinutes, setTotalMinutes] = useState('');
  const [cuisineType, setCuisineType] = useState('');
  const [mealTypes, setMealTypes] = useState<UpdateRecipeDto_mealTypes[]>(['Supper']);
  const [isVegetarian, setIsVegetarian] = useState(false);
  const [notes, setNotes] = useState('');
  const [dishCoverFile, setDishCoverFile] = useState<File | null>(null);
  const [cardPhotos, setCardPhotos] = useState<File[]>([]);

  const [linkUrl, setLinkUrl] = useState(initialUrl);
  const [linkNotes, setLinkNotes] = useState('');

  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfNotes, setPdfNotes] = useState('');

  const [bundleItems, setBundleItems] = useState<MultiBundleReviewItem[]>([]);
  const [isImportingBundles, setIsImportingBundles] = useState(false);

  const destination =
    initialReturnTo && initialReturnTo.startsWith('/') && !initialReturnTo.startsWith('//')
      ? initialReturnTo
      : intent === 'goto'
        ? ROUTES.HOME
        : ROUTES.HOME;

  const toggleMealType = (mealType: UpdateRecipeDto_mealTypes) => {
    setMealTypes((current) =>
      current.includes(mealType)
        ? current.filter((item) => item !== mealType)
        : [...current, mealType]
    );
  };

  const handleWriteSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t('capture.missingRecipeName', 'Please enter a recipe name.', locale));
      return;
    }

    setIsSubmitting(true);
    setError(null);
    try {
      const parsedServings = /^[0-9]+$/.test(servings.trim()) ? Number(servings.trim()) : null;
      const parsedMinutes = /^[0-9]+$/.test(totalMinutes.trim())
        ? Number(totalMinutes.trim())
        : null;
      const created = await createManualRecipe({
        name: trimmedName,
        servings: parsedServings,
        totalTime: parsedMinutes ? minutesToIsoDuration(parsedMinutes) : null,
        cuisineType: cuisineType.trim() || null,
        mealTypes: mealTypes.length > 0 ? mealTypes : ['Supper'],
        isVegetarian,
        notes: notes.trim() || null,
        ingredients: null,
        steps: null,
      });

      if (dishCoverFile) {
        await uploadUserRecipeHero(created.id, dishCoverFile);
      }

      for (const photo of cardPhotos) {
        await uploadRecipeOriginal(created.id, photo);
      }

      router.push(destination as any);
    } catch {
      setError(t('capture.saveFailed', 'Failed to save recipe. Please try again.', locale));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLinkSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      setError(t('capture.manual.missingUrl', 'Please enter a website link.', locale));
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await captureUrl(trimmed, linkNotes.trim() || undefined, undefined);
      router.push(destination as any);
    } catch {
      setError(t('capture.urlCaptureFailed', 'Failed to capture URL. Please try again.', locale));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePdfSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!pdfFile) {
      setError(t('capture.pdf.type', 'Choose a PDF file.', locale));
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await createPdfRecipe(pdfFile, 0, pdfNotes.trim(), memberId ?? '');
      router.push(destination as any);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('capture.saveFailed', 'Failed to save recipe. Please try again.', locale)
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBundleFilesChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    if (files.length === 0) return;

    setError(null);
    const parsedItems: MultiBundleReviewItem[] = [];

    for (let index = 0; index < files.length; index += 1) {
      const file = files[index]!;
      try {
        const bundle = await parseRecipeBundleFile(file);
        let isDuplicate = false;
        try {
          const search = await searchRecipes({ query: bundle.recipe?.name ?? '', limit: 5 });
          isDuplicate = (search.results ?? []).some(
            (candidate) =>
              candidate.name.trim().toLowerCase() ===
              (bundle.recipe?.name ?? '').trim().toLowerCase()
          );
        } catch {
          isDuplicate = false;
        }

        parsedItems.push({
          id: `${file.name}-${index}`,
          fileName: file.name,
          bundle,
          error: null,
          isDuplicate,
          selected: true,
          status: 'pending',
        });
      } catch (err) {
        parsedItems.push({
          id: `${file.name}-${index}`,
          fileName: file.name,
          bundle: null,
          error:
            err instanceof Error
              ? err.message
              : t('capture.invalidRecipeFile', 'This recipe file is not valid.', locale),
          isDuplicate: false,
          selected: false,
          status: 'failed',
        });
      }
    }

    setBundleItems(parsedItems);
  };

  const handleImportBundles = async () => {
    setIsImportingBundles(true);
    setError(null);
    let importedAny = false;

    for (const item of bundleItems) {
      if (!item.selected || !item.bundle || item.status === 'imported') continue;
      setBundleItems((current) =>
        current.map((entry) =>
          entry.id === item.id ? { ...entry, status: 'importing', importError: null } : entry
        )
      );
      try {
        await importRecipeShareBundle(item.bundle);
        importedAny = true;
        setBundleItems((current) =>
          current.map((entry) => (entry.id === item.id ? { ...entry, status: 'imported' } : entry))
        );
      } catch {
        setBundleItems((current) =>
          current.map((entry) =>
            entry.id === item.id
              ? {
                  ...entry,
                  status: 'failed',
                  importError: t(
                    'capture.importBundleFailed',
                    'Could not import this recipe right now.',
                    locale
                  ),
                }
              : entry
          )
        );
      }
    }

    setIsImportingBundles(false);
    if (importedAny && bundleItems.every((item) => !item.selected || item.status !== 'failed')) {
      router.push(destination as any);
    }
  };

  const secondaryModes: Array<{
    id: Exclude<ManualCaptureMode, 'write'>;
    testId: string;
    label: string;
    icon: typeof Globe;
  }> = [
    {
      id: 'link',
      testId: 'manual-mode-link',
      label: t('capture.manual.modeLink', 'Website link', locale),
      icon: Globe,
    },
    {
      id: 'pdf',
      testId: 'manual-mode-pdf',
      label: t('capture.manual.modePdf', 'PDF card', locale),
      icon: FileText,
    },
    {
      id: 'bundle',
      testId: 'manual-mode-bundle',
      label: t('capture.manual.modeBundle', 'Recipe files', locale),
      icon: Upload,
    },
  ];

  const headerTitle =
    activeMode === 'link'
      ? t('capture.pasteRecipeLink', 'Paste recipe link', locale)
      : activeMode === 'pdf'
        ? t('capture.manual.modePdf', 'PDF card', locale)
        : activeMode === 'bundle'
          ? t('capture.manual.modeBundle', 'Recipe files', locale)
          : t('capture.addRecipe', 'Add a recipe', locale);

  const handleHeaderCancel = () => {
    if (activeMode !== 'write') {
      setActiveMode('write');
      setBundleItems([]);
      setError(null);
      return;
    }
    router.push(destination as any);
  };

  return (
    <div data-testid="manual-capture-workspace" className="flex flex-col gap-6">
      <CaptureHeader
        title={headerTitle}
        onCancel={handleHeaderCancel}
        cancelDisabled={isSubmitting || isImportingBundles}
      />

      {aiStatus === 'paused' && <PausedAiCaptureNotice locale={locale} />}

      {error && (
        <p role="alert" className={CAPTURE_ALERT_CLASS}>
          {error}
        </p>
      )}

      {activeMode === 'write' && (
        <>
          <form
            onSubmit={handleWriteSubmit}
            className="flex flex-col gap-4 rounded-[2rem] border border-chrome-line bg-white p-5 shadow-sm"
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={nameId} className="text-sm font-bold text-ink-body">
                {t('capture.recipeName', 'Recipe name', locale)}
              </label>
              <input
                id={nameId}
                data-testid="manual-recipe-name-input"
                type="text"
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t(
                  'capture.recipeNamePlaceholder',
                  'e.g. Our family spaghetti',
                  locale
                )}
                className={`${CAPTURE_FIELD_INPUT_BASE} min-h-12 rounded-2xl px-4 py-2.5 text-base`}
              />
            </div>

            <div className="flex flex-col gap-2.5 rounded-[1.5rem] border-2 border-dashed border-hearth-line bg-terracotta-50/40 p-3.5">
              <label className="inline-flex min-h-12 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-hearth-line bg-white px-4 py-2.5 text-center text-sm font-semibold text-hearth-ink transition-colors hover:bg-terracotta-50 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink-body">
                <Camera size={18} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0">
                  {cardPhotos.length > 0
                    ? cardPhotos.length === 1
                      ? tWithVars(
                          'capture.photoCountOne',
                          '{{count}} photo',
                          { count: cardPhotos.length },
                          locale
                        )
                      : tWithVars(
                          'capture.photoCountMany',
                          '{{count}} photos',
                          { count: cardPhotos.length },
                          locale
                        )
                    : t('capture.manual.addCardPhotos', 'Save recipe card photos', locale)}
                </span>
                <input
                  data-testid="manual-card-photos-input"
                  type="file"
                  accept="image/*"
                  multiple
                  className="sr-only"
                  onChange={(event) => setCardPhotos(Array.from(event.target.files ?? []))}
                />
              </label>

              <label className="inline-flex min-h-12 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-center text-sm font-semibold text-ink-body transition-colors hover:bg-cream focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink-body">
                <ImagePlus size={18} aria-hidden="true" className="shrink-0" />
                <span className="min-w-0">
                  {dishCoverFile
                    ? dishCoverFile.name
                    : t('capture.manual.addDishCover', 'Add dish photo (optional)', locale)}
                </span>
                <input
                  data-testid="manual-dish-cover-input"
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(event) => setDishCoverFile(event.target.files?.[0] ?? null)}
                />
              </label>
            </div>

            <details className="rounded-2xl border border-chrome-line bg-cream/40 px-4 py-1">
              <summary
                data-testid="manual-details-toggle"
                className="flex min-h-12 min-w-0 cursor-pointer list-none items-center justify-between gap-2 text-sm font-bold text-ink-body"
              >
                <span>{t('capture.manual.addDetails', 'Details, meal type & notes', locale)}</span>
                <ChevronDown size={16} aria-hidden="true" className="shrink-0" />
              </summary>
              <div className="flex flex-col gap-3 pb-4 pt-2">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-ink-muted">
                      {t('capture.manual.servingsLabel', 'Servings', locale)}
                    </span>
                    <input
                      id={servingsId}
                      type="text"
                      inputMode="numeric"
                      value={servings}
                      onChange={(event) => setServings(event.target.value)}
                      placeholder="4"
                      className="min-h-12 w-full rounded-xl border border-chrome-line bg-white px-3 py-2 text-sm text-ink-body"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-ink-muted">
                      {t('recipes.totalTimeLabel', 'Time (minutes)', locale)}
                    </span>
                    <input
                      id={timeId}
                      type="text"
                      inputMode="numeric"
                      value={totalMinutes}
                      onChange={(event) => setTotalMinutes(event.target.value)}
                      placeholder="35"
                      className="min-h-12 w-full rounded-xl border border-chrome-line bg-white px-3 py-2 text-sm text-ink-body"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-ink-muted">
                      {t('recipes.cuisineType', 'Cuisine', locale)}
                    </span>
                    <input
                      id={cuisineId}
                      type="text"
                      value={cuisineType}
                      onChange={(event) => setCuisineType(event.target.value)}
                      className="min-h-12 w-full rounded-xl border border-chrome-line bg-white px-3 py-2 text-sm text-ink-body"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    data-testid="manual-vegetarian-toggle"
                    aria-pressed={isVegetarian}
                    onClick={() => setIsVegetarian((prev) => !prev)}
                    className={
                      isVegetarian
                        ? 'min-h-12 min-w-0 rounded-full bg-garden-fill px-4 py-2 text-sm font-semibold text-white'
                        : 'min-h-12 min-w-0 rounded-full border border-chrome-line bg-white px-4 py-2 text-sm font-semibold text-ink-body'
                    }
                  >
                    {t('recipes.vegetarian', 'Vegetarian', locale)}
                  </button>
                  {MEAL_TYPE_OPTIONS.map((mealType) => {
                    const selected = mealTypes.includes(mealType);
                    return (
                      <button
                        key={mealType}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleMealType(mealType)}
                        className={
                          selected
                            ? 'min-h-12 min-w-0 rounded-full bg-garden-fill px-4 py-2 text-sm font-semibold text-white'
                            : 'min-h-12 min-w-0 rounded-full border border-chrome-line bg-white px-4 py-2 text-sm font-semibold text-ink-muted'
                        }
                      >
                        {t(`recipes.filterMeal${mealType}`, mealType, locale)}
                      </button>
                    );
                  })}
                </div>

                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-ink-muted">
                    {t('capture.notes', 'Notes (Optional)', locale)}
                  </span>
                  <textarea
                    id={notesId}
                    rows={2}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder={t('capture.notesPlaceholder', 'Any tweaks for next time?', locale)}
                    className="min-h-20 w-full rounded-xl border border-chrome-line bg-white px-3 py-2 text-sm text-ink-body"
                  />
                </label>
              </div>
            </details>

            <Button
              variant="primary"
              size="lg"
              fullWidth
              type="submit"
              data-testid="manual-recipe-submit"
              disabled={isSubmitting}
              aria-busy={isSubmitting || undefined}
              className="min-h-14 min-w-0 rounded-full px-6 text-base font-bold"
            >
              {isSubmitting && (
                <Loader2
                  size={18}
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              )}
              <span>{t('capture.save', 'Save', locale)}</span>
            </Button>
          </form>

          <div className="flex flex-col gap-3 rounded-[2rem] border border-chrome-line bg-white p-5 shadow-sm">
            {secondaryModes.map((modeItem) => {
              const Icon = modeItem.icon;
              return (
                <button
                  key={modeItem.id}
                  type="button"
                  data-testid={modeItem.testId}
                  onClick={() => {
                    setActiveMode(modeItem.id);
                    setError(null);
                  }}
                  className={`${CAPTURE_SECONDARY_ACTION_BTN_CLASS} min-w-0`}
                >
                  <Icon size={16} aria-hidden="true" className="shrink-0" />
                  <span className="min-w-0">{modeItem.label}</span>
                </button>
              );
            })}
          </div>
        </>
      )}

      {activeMode === 'link' && (
        <form
          onSubmit={handleLinkSubmit}
          className="flex flex-col gap-4 rounded-[2rem] border border-chrome-line bg-white p-5 shadow-sm"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={linkUrlId} className="text-sm font-bold text-ink-body">
              {t('capture.linkUrl', 'Link URL', locale)}
            </label>
            <input
              id={linkUrlId}
              data-testid="manual-link-url-input"
              type="url"
              required
              value={linkUrl}
              onChange={(event) => setLinkUrl(event.target.value)}
              placeholder={t('capture.pasteLinkPlaceholder', 'Paste a recipe link here...', locale)}
              className={`${CAPTURE_FIELD_INPUT_BASE} min-h-12 rounded-2xl px-4 py-2.5 text-base`}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={linkNotesId} className="text-sm font-semibold text-ink-body">
              {t('capture.notes', 'Notes (Optional)', locale)}
            </label>
            <textarea
              id={linkNotesId}
              rows={2}
              value={linkNotes}
              onChange={(event) => setLinkNotes(event.target.value)}
              className={`${CAPTURE_FIELD_INPUT_BASE} min-h-20 rounded-2xl px-4 py-2.5`}
            />
          </div>
          <Button
            variant="primary"
            size="lg"
            fullWidth
            type="submit"
            data-testid="manual-link-submit"
            disabled={isSubmitting}
            aria-busy={isSubmitting || undefined}
            className="min-h-14 min-w-0 rounded-full px-6 text-base font-bold"
          >
            {isSubmitting && (
              <Loader2
                size={18}
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            )}
            <span>{t('capture.save', 'Save', locale)}</span>
          </Button>
        </form>
      )}

      {activeMode === 'pdf' && (
        <form
          onSubmit={handlePdfSubmit}
          className="flex flex-col gap-4 rounded-[2rem] border border-chrome-line bg-white p-5 shadow-sm"
        >
          <p className="text-sm text-ink-muted">
            {t('capture.pdf.guidance', 'One recipe · up to 10 pages · 20 MiB.', locale)}
          </p>
          <label className="inline-flex min-h-12 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-cream/60 px-4 py-3 text-sm font-semibold text-ink-body hover:bg-cream focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink-body">
            <FileText size={18} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0">
              {pdfFile ? pdfFile.name : t('capture.pdf.type', 'Choose a PDF file.', locale)}
            </span>
            <input
              data-testid="manual-pdf-file-input"
              type="file"
              accept="application/pdf"
              className="sr-only"
              onChange={(event) => setPdfFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={pdfNotesId} className="text-sm font-semibold text-ink-body">
              {t('capture.notes', 'Notes (Optional)', locale)}
            </label>
            <textarea
              id={pdfNotesId}
              rows={2}
              value={pdfNotes}
              onChange={(event) => setPdfNotes(event.target.value)}
              className={`${CAPTURE_FIELD_INPUT_BASE} min-h-20 rounded-2xl px-4 py-2.5`}
            />
          </div>
          <Button
            variant="primary"
            size="lg"
            fullWidth
            type="submit"
            data-testid="manual-pdf-submit"
            disabled={isSubmitting || !pdfFile}
            aria-busy={isSubmitting || undefined}
            className="min-h-14 min-w-0 rounded-full px-6 text-base font-bold"
          >
            {isSubmitting && (
              <Loader2
                size={18}
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            )}
            <span>{t('capture.save', 'Save', locale)}</span>
          </Button>
        </form>
      )}

      {activeMode === 'bundle' &&
        (bundleItems.length > 0 ? (
          <MultiBundleImportReview
            items={bundleItems}
            isImporting={isImportingBundles}
            onToggleItem={(id) =>
              setBundleItems((current) =>
                current.map((item) =>
                  item.id === id ? { ...item, selected: !item.selected } : item
                )
              )
            }
            onImportSelected={() => void handleImportBundles()}
            onCancel={() => setBundleItems([])}
            locale={locale}
          />
        ) : (
          <div className="flex flex-col gap-4 rounded-[2rem] border border-chrome-line bg-white p-5 shadow-sm">
            <p className="text-sm text-ink-muted">
              {t(
                'capture.manual.bundleHint',
                'Choose one or more shared .txt recipe files to import.',
                locale
              )}
            </p>
            <label className="inline-flex min-h-12 min-w-0 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-cream/60 px-4 py-3 text-sm font-semibold text-ink-body hover:bg-cream focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink-body">
              <Upload size={18} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0">
                {t('capture.importRecipeFile', 'Import recipe file', locale)}
              </span>
              <input
                data-testid="manual-bundle-files-input"
                type="file"
                accept=".txt,text/plain"
                multiple
                className="sr-only"
                onChange={(event) => void handleBundleFilesChange(event)}
              />
            </label>
          </div>
        ))}
    </div>
  );
}

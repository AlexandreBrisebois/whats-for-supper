# Capture & Import Journeys

**Status:** Shipped (Era 3 · Save-and-forget async intake, PDF/shared `.txt` handoff & overnight pace dock)

| Role                                    | Code owner                                                                                                                                                                                         |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route entry & query param handoff       | `pwa/src/app/(app)/capture/page.tsx`                                                                                                                                                               |
| AI-vs-manual/demo intake switch         | `pwa/src/components/capture/CaptureWithPdf.tsx`, `pwa/src/components/capture/MinimalCapture.tsx`                                                                                                   |
| Shared page header & cancel lock        | `pwa/src/components/capture/CaptureHeader.tsx`                                                                                                                                                     |
| Photo, link, describe & bundle sections | `pwa/src/components/capture/minimal/{PhotoCaptureSection,UrlCaptureSection,DescribeCaptureSection,BundleImportReview}.tsx`                                                                         |
| Save dock & overnight pace session      | `pwa/src/components/capture/minimal/CaptureSaveDock.tsx`, `pwa/src/components/capture/minimal/useRapidCaptureSession.ts`                                                                           |
| Intake orchestration & duplicate check  | `pwa/src/components/capture/minimal/{useMinimalCaptureController,usePhotoCaptureFlow,useUrlCaptureFlow,useDescribeCaptureFlow,useBundleImportFlow,useDuplicateRecipeCheck,useSharedPhotoClaim}.ts` |
| PDF share claim & confirmation          | `pwa/src/components/capture/PdfCapturePanel.tsx`, `pwa/src/components/capture/PdfCaptureConfirmation.tsx`                                                                                          |
| EN/FR strings (`capture.*`)             | `pwa/src/locales/en/capture.json`, `pwa/src/locales/fr/capture.json`                                                                                                                               |

## 1 · Save & Return Home (Async Intake & Pace Dock)

```mermaid
flowchart LR
  Entry["Home / Recipes / Discovery / OS Share"] --> Route["/capture?intent&mode&url&returnTo"]
  Route --> ModeGate{"Demo mode or AI paused/unconfigured?"}
  ModeGate -->|"Active AI"| Hub["Unified capture hub: Photo, Link, Describe, Recipe file"]
  ModeGate -->|"Demo mode"| DemoOnly["Prepared .txt import only (DemoAiActionGate)"]
  ModeGate -->|"AI paused or unconfigured"| Manual["ManualCaptureWorkspace (zero-AI paths)"]
  Hub --> Stage["Stage photos (Main Dish star), paste URL, or describe"]
  Stage --> DupCheck{"Duplicate URL or name found?"}
  DupCheck -->|"Yes"| DupWarn["Inline advisory + View existing recipe sheet"]
  DupCheck -->|"No"| Dock["CaptureSaveDock: Need this tonight? + Save"]
  DupWarn --> Dock
  Dock --> Pace{"Need this tonight? checked?"}
  Pace -->|"Off (default economy)"| Overnight["Submit as economy (queued overnight)"]
  Pace -->|"On (fast)"| Fast["Submit as fast (~2 min)"]
  Overnight --> SubmitLock["Submit-locked; delayed upload overlay after 800ms"]
  Fast --> SubmitLock
  SubmitLock -->|"Success"| Home["Add pending recipe & return to safe returnTo (Home)"]
  SubmitLock -->|"Failure"| Stay["Stay on form; draft kept + Hearth role=alert"]
```

## 2 · Direct OS Share & Shared `.txt` / PDF Handoff

```mermaid
flowchart TD
  Ext["External share or file picker"] --> Kind{"Input type"}
  Kind -->|"URL (?url= or ?text=)"| UrlView["Open UrlCaptureSection prefilled"]
  Kind -->|"Shared photo (?photoShare=)"| PhotoClaim["useSharedPhotoClaim claims files & cleans URL"]
  PhotoClaim -->|"Success"| PhotoStage["Images staged in PhotoCaptureSection"]
  PhotoClaim -->|"Expired / error"| PhotoErr["Alert: Couldn't load the shared photo"]
  Kind -->|"Shared PDF (?share= or picker)"| PdfClaim["PdfCapturePanel claims single-use token"]
  PdfClaim -->|"Valid (<= 10 pages, <= 20 MiB)"| PdfConfirm["PdfCaptureConfirmation: filename, rating, notes, Save Dock"]
  PdfClaim -->|"Hidden tab / member switch / goto"| Discard["Discard token & reset PDF draft"]
  PdfClaim -->|"Expired / error"| PdfErr["Alert: Choose or share the PDF again."]
  Kind -->|"Shared .txt bundle"| BundleParse["parseRecipeBundleFile + duplicate check"]
  BundleParse -->|"Valid"| BundleReview["BundleImportReview: preview steps toggle, rating, notes"]
  BundleParse -->|"Invalid"| BundleErr["Alert: This recipe file is not valid."]
  BundleReview -->|"Import recipe"| BundleSave["Instant save + LibraryToast -> returnTo"]
  BundleReview -->|"Cancel X (when idle)"| Cancel["Clear drafts & navigate to returnTo"]
```

## 3 · Duplicate Advisory, Rapid Burst & Intake Failure Recovery

```mermaid
sequenceDiagram
  actor User
  participant Form as Capture Form
  participant Check as useDuplicateRecipeCheck
  participant Store as captureStore / pdfCaptureStore
  participant API as Recipes API

  User->>Form: Paste link, type name, or pick .txt file
  Form->>Check: Debounced lookup against library
  Check-->>Form: Matching recipe (optional advisory)
  User->>Form: Optional tap "View existing recipe"
  Form-->>User: Opens RecipeDetailSheet without losing draft
  User->>Form: Press Save (double-tap locked via ref)
  Form->>API: POST photo / URL / describe / PDF with processingPace
  alt Intake accepted
    API-->>Form: Recipe ID returned
    Form->>Store: addPending(recipeId) (for async flows)
    Form-->>User: Return immediately to Home / returnTo
  else Upload or network error
    API-->>Form: Error or unconfirmed reply
    Form-->>User: Keep draft on screen + localized Hearth alert
  end
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control            | Locale key                                                                        | English                                                                            | French                                                                                         |
| -------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Page heading               | `capture.addRecipe`                                                               | Add a Recipe                                                                       | Ajouter une recette                                                                            |
| Cancel button aria         | `capture.cancelCapture`                                                           | Cancel                                                                             | Annuler                                                                                        |
| Primary camera CTA         | `capture.takePhoto` / `capture.takeAnotherPhoto`                                  | Take a photo / Take another photo                                                  | Prendre une photo / Prendre une autre photo                                                    |
| Gallery button             | `capture.pickFromGallery` / `capture.addFromGallery`                              | Pick from Gallery / Add from Gallery                                               | Choisir dans la galerie / Ajouter de la galerie                                                |
| Secondary actions          | `capture.pasteRecipeLink` / `capture.describeRecipe` / `capture.importRecipeFile` | Paste recipe link / Describe a recipe / Import recipe file                         | Coller un lien de recette / Décrire une recette / Importer un fichier de recette               |
| Main dish badge            | `capture.mainDish`                                                                | Main Dish                                                                          | Plat principal                                                                                 |
| Pace checkbox & hint       | `capture.prepareNowLabel` / `capture.prepareNowHint`                              | Need this tonight? / Prepares now (~2 min). Otherwise ready overnight.             | Besoin ce soir ? / Prépare maintenant (~2 min). Sinon prête demain.                            |
| Save dock CTA              | `capture.save`                                                                    | Save                                                                               | Enregistrer                                                                                    |
| Photo upload overlay       | `capture.savingPhotosOverlay` / `capture.takeYouHomePhotos`                       | Saving your photos… / We’ll take you home as soon as they’re saved.                | Enregistrement de vos photos… / Nous vous ramenons à l’accueil dès qu’elles sont enregistrées. |
| PDF confirmation           | `capture.pdf.importHeading` / `capture.pdf.guidance`                              | Import PDF / One recipe · up to 10 pages · 20 MiB.                                 | Importer un PDF / Une recette · 10 pages maximum · 20 Mio.                                     |
| PDF uncertain upload       | `capture.pdf.uncertain`                                                           | Couldn’t confirm the upload. Try again; another submission may create a duplicate. | Impossible de confirmer le téléversement. Réessayez; un nouvel envoi peut créer un doublon.    |
| PDF share restart          | `capture.pdf.restart`                                                             | Choose or share the PDF again.                                                     | Choisissez ou partagez le PDF à nouveau.                                                       |
| Photo share error          | `capture.photoShareRestart`                                                       | Couldn’t load the shared photo. Choose or share it again.                          | Impossible de charger la photo partagée. Choisissez-la ou partagez-la à nouveau.               |
| URL duplicate warning      | `capture.duplicateUrl` / `capture.viewExistingRecipe`                             | You already have a recipe from this link: {{name}} / View existing recipe          | Vous avez déjà une recette provenant de ce lien : {{name}} / Voir la recette existante         |
| Name duplicate warning     | `capture.duplicateName`                                                           | A recipe with this name already exists in your library.                            | Une recette portant ce nom existe déjà dans votre bibliothèque.                                |
| Bundle duplicate & preview | `capture.duplicateExists` / `capture.previewSteps` / `capture.hidePreview`        | This recipe already exists in your library. / Preview steps / Hide preview         | Cette recette existe déjà dans votre bibliothèque. / Aperçu des étapes / Masquer l’aperçu      |
| Bundle submit CTA          | `capture.importRecipeBtn`                                                         | Import recipe                                                                      | Importer la recette                                                                            |
| Link / describe alerts     | `capture.urlCaptureFailed` / `capture.missingRecipeName`                          | Failed to import URL. Please try again. / Please enter a recipe name.              | Impossible d'importer ce lien. Veuillez réessayer. / Veuillez saisir un nom de recette.        |

## Accessibility & Layout Contract

- **Minimum 48px targets & submit locking:** `CaptureHeader` close (`h-12 w-12`), gallery/secondary/duplicate buttons (`min-h-12`), photo remove hitboxes (`h-12 w-12` wrapping a `28×28` glyph), and `CaptureSaveDock` checkbox row and primary `Save` button (`min-h-12`) enforce 48px targets and keep submit buttons disabled with `aria-busy` during in-flight requests via ref locks.
- **Safe return navigation & draft hygiene:** `resolveSafeReturnTo` rejects protocol-relative, control-character, and cross-origin URLs, falling back to Home. `PdfCapturePanel` discards single-use tokens on tab hide, member switch, `goto` intent, or route change; photo blob URLs are revoked cleanly on removal and unmount.
- **Motion & alerts:** Upload overlays (`800ms` delay before showing for photos), pulse/ping halos, dropzone scale transitions, and shake alerts respect `motion-reduce:animate-none` / `motion-reduce:transition-none` / `motion-reduce:scale-100`. All validation and network failures announce via `role="alert"`.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/capture/minimal/PhotoCaptureSection.tsx:102,106,286,327`: dropzone and add-photo tile use translucent `bg-terracotta-50/40` / `hover:bg-terracotta-50/70` and `bg-white/80` (for inactive star badges) plus arbitrary radii (`rounded-[2.5rem]`, `rounded-[3rem]`, `rounded-[2rem]`) instead of opaque surface tokens and standard radius tokens.
  - `pwa/src/components/capture/minimal/PhotoCaptureSection.tsx:89,277`: fallback copy differs from `capture.json` (`'Add a recipe'` vs `'Add a Recipe'`, and preview alt fallback vs `'Recipe preview {{number}}'`).
  - `pwa/src/components/capture/minimal/DescribeCaptureSection.tsx:54-56`: fallback subtitle mentions drafting with AI and diverges from `capture.json`'s plain-language `"Give it a name and we'll synthesize the full recipe for you."`.
  - `pwa/src/components/capture/minimal/BundleImportReview.tsx:84,252`: preview card uses `rounded-[2rem]` and primary `Import recipe` button uses `rounded-[2rem] py-6 text-lg` instead of matching the unified `min-h-12 rounded-2xl text-base` primary dock geometry.
  - `pwa/src/components/capture/PdfCapturePanel.tsx:120-124`: `pdf-share-error` renders a bare `<p role="alert">` without the shared bordered alert box (`CAPTURE_ALERT_CLASS`).

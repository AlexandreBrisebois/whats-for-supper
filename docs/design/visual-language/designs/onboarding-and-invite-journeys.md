# Onboarding & Invite Journeys

**Status:** Shipped (Era 3 · Cold-start passphrase gate, member picker & automatic invite resolver)

| Role                                                                               | Code owner                                                                                                                                   |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Welcome server wrapper & demo prefill                                              | `pwa/src/app/(auth)/welcome/page.tsx`                                                                                                        |
| Passphrase form & error alert                                                      | `pwa/src/app/(auth)/welcome/WelcomeForm.tsx`                                                                                                 |
| Demo / Beta context strip wrapper                                                  | `pwa/src/components/identity/WelcomeDemoContext.tsx`                                                                                         |
| Demo / Beta band & native `<dialog>`                                               | `pwa/src/components/identity/DemoExplanation.tsx`                                                                                            |
| Onboarding member picker & switch mode                                             | `pwa/src/app/(auth)/onboarding/page.tsx`                                                                                                     |
| Invite link automatic resolver                                                     | `pwa/src/app/(auth)/invite/page.tsx`                                                                                                         |
| Family selector & add-member drawer                                                | `pwa/src/components/identity/FamilySelector.tsx`                                                                                             |
| Member list with inline rename & retry                                             | `pwa/src/components/identity/FamilyMemberList.tsx`                                                                                           |
| Add family member form                                                             | `pwa/src/components/identity/AddFamilyMemberForm.tsx`                                                                                        |
| Reusable member picker listbox                                                     | `pwa/src/components/identity/MemberPickerList.tsx`                                                                                           |
| EN/FR strings (`auth.*`, `family.*`, `invite.*`, `demoContext.*`, `betaContext.*`) | `pwa/src/locales/en/household.json`, `pwa/src/locales/fr/household.json`, `pwa/src/locales/en/common.json`, `pwa/src/locales/fr/common.json` |

## 1 · Cold Start via Passphrase (`/welcome` → `/onboarding` → `/home`)

```mermaid
flowchart LR
  Root["Landing / (Get Started)"] -->|"Unauthenticated"| Welcome["/welcome passphrase gate"]
  Welcome --> DemoCheck{"Demo or Beta install?"}
  DemoCheck -->|"Yes"| Band["Top band opens DemoDialog"]
  DemoCheck -->|"No"| Input["Enter family passphrase"]
  Band --> Input
  Input -->|"Wrong passphrase"| ErrAlert["role='alert': Incorrect passphrase"]
  ErrAlert --> Input
  Input -->|"Valid passphrase"| Cookie["setHearthCookie -> router.replace /onboarding"]
  Cookie --> Onboarding["/onboarding: Who are you?"]
  Onboarding -->|"Pick existing member"| Select["selectFamilyMember + completeOnboarding"]
  Onboarding -->|"Don't see your name? Add it"| AddForm["AddFamilyMemberForm: name validation"]
  AddForm --> Select
  Onboarding -->|"Inline Edit pencil"| Rename["Check / X inline rename with error alert"]
  Select --> Home["/home authenticated household"]
  Home -->|"Profile: Switch Member"| Onboarding
```

## 2 · Direct Invite Link Resolver (`/invite?secret=...&memberId=...`)

```mermaid
flowchart TD
  Open["Open /invite?secret=...&memberId=..."] --> HasSecret{"secret query param present?"}
  HasSecret -->|"No"| Invalid["Invalid invite link state"]
  HasSecret -->|"Yes"| Joining["Show: Joining your family..."]
  Joining --> Validate["validateHearthSecret(secret)"]
  Validate -->|"Invalid or network error"| Invalid
  Validate -->|"Valid"| SetCookie["setHearthCookie(secret)"]
  SetCookie --> HasMember{"memberId present?"}
  HasMember -->|"Yes"| SelectMember["selectFamilyMember(memberId)"]
  SelectMember -->|"Success"| GoRedirect["completeOnboarding -> router.replace redirect or /home"]
  SelectMember -->|"Error"| FallbackProfile["router.replace /profile"]
  HasMember -->|"No"| Middleware["router.replace /home -> middleware routes to /onboarding"]
  Invalid --> Recover["Link: Go to welcome (/welcome)"]
```

## 3 · Family Member Roster Recovery States (`/onboarding`)

```mermaid
stateDiagram-v2
  [*] --> Loading: loadFamily() on mount
  Loading --> Roster: Members returned
  Loading --> EmptyState: Zero members, no error
  Loading --> LoadError: Zero members + loadError
  LoadError --> Loading: Tap Retry (family-list-retry)
  Roster --> InlineEdit: Tap Edit pencil (48x48)
  InlineEdit --> Roster: Save (Check) or Cancel (X) / Escape
  InlineEdit --> InlineEdit: Update failed shows inline role='alert'
  EmptyState --> AddMemberForm: Tap Don't see your name? Add it
  Roster --> AddMemberForm: Tap Don't see your name? Add it
  AddMemberForm --> Roster: Cancel
  AddMemberForm --> [*]: Add Member selects & enters /home
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control        | Locale key                      | English                                                            | French                                                                                  |
| ---------------------- | ------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| Welcome title          | `auth.welcomeTitle`             | What's for Supper?                                                 | What's for Supper?                                                                      |
| Demo prefill helper    | `auth.demoPrefilled`            | The demo passphrase is filled in for you. Tap Enter to explore.    | Le mot de passe de la démo est déjà rempli pour vous. Appuyez sur Entrer pour explorer. |
| Welcome subtitle       | `auth.welcomeSubtitle`          | Enter your family's passphrase to continue                         | Entrez le mot de passe de votre famille pour continuer                                  |
| Passphrase placeholder | `auth.passphrasePlaceholder`    | Family passphrase                                                  | Mot de passe de la famille                                                              |
| Incorrect passphrase   | `auth.errorIncorrectPassphrase` | Incorrect passphrase. Ask a family member for the right one.       | Mot de passe incorrect. Demandez à un membre de votre famille.                          |
| Submit CTA / pending   | `auth.enter` / `auth.checking`  | Enter / Checking...                                                | Entrer / Vérification...                                                                |
| Demo band label        | `demoContext.label`             | Demo · What to know                                                | Démo · À savoir                                                                         |
| Demo dialog CTA        | `demoContext.start`             | Start exploring                                                    | Commencer l’exploration                                                                 |
| Onboarding title       | `auth.onboardingTitle`          | Who are you?                                                       | C'est qui ?                                                                             |
| Onboarding subtitle    | `auth.onboardingSubtitle`       | Select your profile to start planning                              | Choisissez votre profil pour commencer                                                  |
| Switch mode title      | `auth.switchMember`             | Switch Member                                                      | Changer de membre                                                                       |
| Switch mode subtitle   | `auth.switchMemberSubtitle`     | Select a different name to change perspective                      | Choisissez un autre nom pour changer de perspective                                     |
| Selected member tag    | `family.selected`               | you                                                                | moi                                                                                     |
| Add member trigger     | `family.addPrompt`              | Don't see your name? Add it                                        | Vous ne voyez pas votre nom ? Ajoutez-le                                                |
| Add member heading     | `family.addMember`              | Add a family member                                                | Ajouter un membre de la famille                                                         |
| Empty name validation  | `family.nameError`              | Please enter a name.                                               | Veuillez entrer un nom.                                                                 |
| Duplicate name error   | `family.nameTakenError`         | A family member with this name already exists.                     | Un membre de la famille porte déjà ce nom.                                              |
| Roster load error      | `family.loadError`              | Couldn't load family members. Check your connection and try again. | Impossible de charger les membres. Vérifiez votre connexion et réessayez.               |
| Invite validating      | `invite.joiningFamily`          | Joining your family...                                             | Connexion à votre famille...                                                            |
| Invite invalid title   | `invite.invalidTitle`           | Invalid invite link                                                | Lien d'invitation invalide                                                              |
| Invite invalid body    | `invite.invalidDescription`     | This link may have expired or been tampered with.                  | Ce lien a peut-être expiré ou été modifié.                                              |
| Invite recovery link   | `invite.goToWelcome`            | Go to welcome                                                      | Aller à l'accueil                                                                       |

## Accessibility & Layout Contract

- **Cold-start single column & 48px targets:** `/welcome` and `/onboarding` center a `max-w-sm` column on `bg-cream` that reflows cleanly at `320px` and 200% zoom in EN/FR. Passphrase input (`min-h-12`), Enter button, member rows (`min-h-16`), inline `Edit`/`Check`/`X` controls (`h-12 w-12`), and the `/invite` recovery link (`min-h-12`) meet the `>= 48px` target floor.
- **Zero-dead-end validation & recovery:** Invalid passphrases, empty/duplicate member names, failed roster loads, and inline rename errors announce via `role="alert"`. Missing/expired invite links always render a clear `Go to welcome` link. No Invite share pill appears on `/onboarding` (deferred to Profile/Settings).
- **Focus & dialog hygiene:** `DemoExplanation` renders a native `DemoDialog` returning focus to the context band button on close; `MemberPickerList` supports `Escape` dismissal with focus return to `returnFocusRef`.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/identity/DemoExplanation.tsx:43,47`: the Demo/Beta top band button uses `min-h-8` (32px) instead of the `min-h-12` (48px) touch-target floor; dialog external links (`lines 101, 134`) use `min-h-11` (44px) instead of `min-h-12`.
  - `pwa/src/app/(auth)/welcome/WelcomeForm.tsx:58` & `pwa/src/app/(auth)/onboarding/page.tsx:40`: entrance animation (`animate-in fade-in slide-in-from-bottom-4 duration-700`) omits `motion-reduce:` bypass and exceeds the `<= 150ms` motion rule.
  - `pwa/src/app/(auth)/welcome/WelcomeForm.tsx:86`: passphrase input uses translucent `focus:ring-terracotta/20` instead of solid semantic focus tokens (`focus-visible:outline-ink-body` only).
  - `pwa/src/app/(auth)/onboarding/page.tsx:60` & `pwa/src/app/(auth)/invite/page.tsx:87`: loading status paragraphs omit `role="status"` for screen-reader announcements.
  - `pwa/src/components/identity/FamilySelector.tsx:73`: Cancel button focus ring uses `focus-visible:outline-hearth-ink` without `focus-visible:outline-offset-2` (drifts from the standard `outline-ink-body` offset convention).
  - `pwa/src/components/identity/FamilyMemberList.tsx:222`: selected row Edit button uses translucent `hover:bg-white/20` instead of a solid semantic hover surface.
  - `pwa/src/app/(auth)/invite/page.tsx:70`: `Go to welcome` uses a plain `<a href="/welcome">` instead of Next.js `<Link>`.
  - `pwa/src/app/(auth)/onboarding/page.tsx:49`: fallback string for `auth.onboardingTitle` is `"Who Are You?"` while `household.json` defines `"Who are you?"` (minor casing drift).

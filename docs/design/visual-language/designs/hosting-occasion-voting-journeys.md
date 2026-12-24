# Hosting Occasion Voting Journeys

**Status:** Shipped (Era 3 · Host household setup/overview + scoped blind guest `/hosting/[token]`)

| Role                                                      | Code owner                                                                                                                                                                                                                                                                                                                 |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full-screen host dialog shell                             | `pwa/src/components/hosting/HostingFullScreenShell.tsx`                                                                                                                                                                                                                                                                    |
| Setup sheet, shortlist, participants & displaced meal     | `pwa/src/components/hosting/HostingSetupSheet.tsx`, `pwa/src/components/hosting/setup/`                                                                                                                                                                                                                                    |
| Past guests picker sheet                                  | `pwa/src/components/hosting/HostingPastGuestsSheet.tsx`                                                                                                                                                                                                                                                                    |
| Overview sheet, tallies, late guest & footer actions      | `pwa/src/components/hosting/HostingOverviewSheet.tsx`, `pwa/src/components/hosting/overview/`                                                                                                                                                                                                                              |
| In-app household voting sheet                             | `pwa/src/components/hosting/HostingFamilyVoteSheet.tsx`                                                                                                                                                                                                                                                                    |
| Invite link dialog, choose winner, cancel & find date     | `pwa/src/components/hosting/HostingGuestInviteDialog.tsx`, `pwa/src/components/hosting/HostingChooseWinnerDialog.tsx`, `pwa/src/components/hosting/HostingCancelConfirmDialog.tsx`, `pwa/src/components/hosting/HostingFindDateSheet.tsx`                                                                                  |
| Scoped guest route & session hooks                        | `pwa/src/app/hosting/[token]/page.tsx`, `pwa/src/app/hosting/[token]/_components/`                                                                                                                                                                                                                                         |
| Guest shell, welcome, swipe card, review, reveal & expiry | `pwa/src/components/hosting/HostingGuestShell.tsx`, `pwa/src/components/hosting/HostingWelcomeCard.tsx`, `pwa/src/components/hosting/HostingVoteCard.tsx`, `pwa/src/components/hosting/HostingVoteReview.tsx`, `pwa/src/components/hosting/HostingMenuRevealCard.tsx`, `pwa/src/components/hosting/HostingExpiredCard.tsx` |
| Guest pass-the-phone chooser, plus-one & borrowed dock    | `pwa/src/components/hosting/HostingPassThePhone.tsx`                                                                                                                                                                                                                                                                       |
| EN/FR strings (`hostingHost.*`, `hostingGuest.*`)         | `pwa/src/locales/en/hosting-host.json`, `pwa/src/locales/fr/hosting-host.json`, `pwa/src/locales/en/hosting-guest.json`, `pwa/src/locales/fr/hosting-guest.json`                                                                                                                                                           |

## 1 · Host Lifecycle: Setup, Sharing, Family Voting & Outcome

```mermaid
flowchart LR
  Pivot["Planner pivot: We're hosting"] --> Setup["HostingSetupSheet: name, menu ideas, family, guests"]
  Setup -->|"Optional"| PastGuests["HostingPastGuestsSheet: bring back past guests"]
  PastGuests --> Setup
  Setup -->|"Save"| Overview["HostingOverviewSheet: progress, dishes & At the table"]
  Overview -->|"Dishes < 2"| NeedsTwo["Hint: Add at least 2 menu ideas to share invites"]
  Overview -->|"Dishes >= 2"| Invite["HostingGuestInviteDialog: Copy / Share personal link"]
  Overview -->|"Family vote CTA"| FamilyVote["HostingFamilyVoteSheet: Who's voting? -> swipe & review"]
  Overview -->|"Tap Choose"| Winner["HostingChooseWinnerDialog: Set the menu?"]
  Winner -->|"Confirm"| MenuIn["Status chosen: Menu's in! + inline Change dish"]
  Overview -->|"Tap Find a new date"| MoveDate["HostingFindDateSheet: pick date & handle displaced meal"]
  Overview -->|"Tap Cancel hosting"| CancelDlg["HostingCancelConfirmDialog: keep meal or clear day"]
```

## 2 · Scoped Blind Guest Journey (`/hosting/[token]`)

```mermaid
flowchart TD
  Open["Open personal invite URL /hosting/token"] --> Shell["HostingGuestShell (wordmark + EN/FR toggle, no household nav)"]
  Shell -->|"loading"| Load["Setting the table for you…"]
  Shell -->|"error"| Err["Alert + Try again"]
  Shell -->|"expired"| Expired["HostingExpiredCard: supperPassed / cancelled / notActive"]
  Shell -->|"dishes empty"| Empty["Empty state + Refresh dishes"]
  Shell -->|"state == menuReveal"| Reveal["HostingMenuRevealCard: We're having Title! + Also on the menu + dietary"]
  Shell -->|"First visit"| Welcome["HostingWelcomeCard: Hi Name! + dish count + Start voting"]
  Welcome --> Vote["HostingVoteCard: swipe or ✕ / ♥ + savingBanner"]
  Vote -->|"All dishes voted"| WrapUp["HostingVoteReview wrap-up: Thanks, Name!"]
  WrapUp --> Dietary["Edit/save dietary restrictions (<= 200 chars)"]
  WrapUp -->|"newDishIds > 0"| NewDish["Banner: N new dishes -> Vote"]
  NewDish --> Vote
  WrapUp --> Review["Review & edit my votes + expandable ingredients -> Done"]
  Review --> WrapUp
  WrapUp -->|"Tap Pass the phone"| PassChooser["HostingPassThePhone: unvoted guests + Add a plus-one"]
```

## 3 · Guest Pass the Phone & Plus-One Borrowed Turn

```mermaid
sequenceDiagram
  actor Owner as Link Owner
  participant Chooser as HostingPassThePhone
  participant Curtain as Full-Screen Curtain
  participant Dock as HostingBorrowedTurnDock
  participant API as Hosting Guest API
  Owner->>Chooser: Select unvoted guest or submit plus-one
  Chooser->>API: Request handoff grant (or create plus-one)
  alt Grant ready
    API-->>Curtain: Show "Hand the phone to Name" (+ optional dietary input)
    Owner->>Curtain: Tap "Let's go, Name!"
    Curtain->>Dock: Start borrowed turn (URL stays owner's)
    Dock->>API: Queue guest votes (savingBanner on retry)
    alt Guest finishes all dishes
      Dock-->>Owner: "Nice picks, Name!" -> tap "← Back to Owner"
    else Early return requested
      Dock-->>Owner: Confirm "Return to Owner?" (votes saved)
    end
    Dock-->>Owner: Return to owner wrap-up + welcomeBackToast
  else Grant or plus-one fails (400/409/429)
    API-->>Chooser: Show inline alert (duplicate, invalid, throttled, or switch error)
  end
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control                  | Locale key                                                                     | English                                                                                       | French                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Host setup eyebrow & pivot       | `hostingHost.setupEyebrow` / `pivotSubtitle`                                   | We're hosting / Invite guests to vote on a menu                                               | On reçoit / Invitez vos convives à voter pour le menu                                                        |
| Share prerequisite hint          | `hostingHost.needTwoDishesHint`                                                | Add at least 2 menu ideas to share invites                                                    | Ajoutez au moins 2 idées de menu pour partager les invitations                                               |
| Table section & statuses         | `hostingHost.atTheTable` / `statusNotYet` / `statusOpened` / `statusVoted`     | At the table ({{count}}) / Not yet / Opened / Voted                                           | À table ({{count}}) / Pas encore / Ouvert / A voté                                                           |
| Choose winner confirm            | `hostingHost.setMenuHeading` / `votingClosesGuestsSee`                         | Set the menu? / Voting closes; guests will see the menu.                                      | Fixer le menu ? / Le vote se ferme ; les invités verront le menu.                                            |
| Cancel hosting choices           | `hostingHost.cancelKeepMeal` / `cancelClearDay`                                | Cancel hosting, keep meal ({{count}} dishes) / Cancel & clear day                             | Annuler la réception, garder le repas ({{count}} plats) / Annuler et libérer le jour                         |
| Guest loading & empty            | `hostingGuest.loading` / `emptyBody`                                           | Setting the table for you… / The host hasn't added any menu choices yet. Check back soon!     | Nous mettons la table pour vous… / L'hôte n'a pas encore ajouté de choix au menu. Revenez bientôt !          |
| Guest welcome privacy            | `hostingGuest.welcome.dishCountOther` / `startVoting`                          | {{count}} dishes · only you see your picks / Start voting                                     | {{count}} plats · vos choix restent privés / Commencer à voter                                               |
| Guest swipe badges & retry       | `hostingGuest.voting.likeBadge` / `passBadge` / `savingBanner`                 | LIKE / PASS / Saving your picks… we'll keep trying                                            | J'AIME / PASSER / Enregistrement de vos choix… nous réessayons                                               |
| Guest wrap-up & review           | `hostingGuest.complete.title` / `reviewVotes` / `review.done`                  | Thanks, {{name}}! / Review & edit my votes / Done                                             | Merci, {{name}} ! / Revoir et modifier mes votes / Terminé                                                   |
| Dietary privacy helper           | `hostingGuest.complete.dietaryHelper`                                          | Only the hosts see this.                                                                      | Seuls les hôtes voient ceci.                                                                                 |
| Guest handoff chooser & plus-one | `hostingGuest.passThePhone.chooserHeading` / `plusOneHeading`                  | Who's voting next? / Add a plus-one                                                           | Qui vote ensuite ? / Ajouter un invité (+1)                                                                  |
| Guest menu reveal                | `hostingGuest.menuReveal.badge` / `heading` / `alsoOnMenu`                     | Menu's in! / We're having {{title}}! / Also on the menu                                       | Le menu est prêt ! / Au menu : {{title}} ! / Aussi au menu                                                   |
| Expired invite variants          | `hostingGuest.expired.supperPassedTitle` / `cancelledTitle` / `notActiveTitle` | This supper invite has ended / Plans changed for this evening / This invite link isn't active | Cette invitation est terminée / Changement de plan pour cette soirée / Ce lien d'invitation n'est plus actif |

## Accessibility & Layout Contract

- **Separate guest locale & blind voting:** `HostingGuestShell` stores guest `EN` / `FR` selection independently under `localStorage['hosting-locale']` (falling back to browser language), updates `document.documentElement.lang`, and renders `48×48` toggle buttons with `aria-pressed`; guests never see household navigation, other guests' votes, or recipe ratings/notes.
- **Full-screen dialog & focus traps:** `HostingFullScreenShell` traps `Tab`/`Shift+Tab`, suspends `Escape` while `pending` or `childOverlayOpen`, focuses Close on mount, and restores focus on unmount; `HostingChooseWinnerDialog`, `HostingCancelConfirmDialog`, and `HostingGuestInviteDialog` use `useDialogFocus` with `409` conflict refresh messaging.
- **Mobile 320px & FR reflow:** `HostingVoteCard` uses `h-dvh` `fillViewport` layout with `68×68` Pass/Like buttons and `min-h-12` inline controls across wrap-up, review, dietary editing, and menu reveal; long occasion titles and ingredient lines wrap with `break-words`.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/hosting/HostingFullScreenShell.tsx:108,156`: Sticky header and footer use `bg-cream/95 backdrop-blur-sm` without a High Contrast opaque override.
  - `pwa/src/components/hosting/HostingChooseWinnerDialog.tsx:146`, `pwa/src/components/hosting/HostingCancelConfirmDialog.tsx:140`, `pwa/src/components/hosting/HostingGuestInviteDialog.tsx:113`: Modal scrims mix `bg-black/50` and `bg-charcoal/45`, all with `backdrop-blur-sm` and no High Contrast opaque scrim override.
  - `pwa/src/components/hosting/HostingVoteCard.tsx:152,169,180,189`: Uses `rounded-[2rem]` (vs `rounded-[2.5rem]` in `DiscoveryCard.tsx:142`), raw `bg-charcoal-100 text-icon-affordance` placeholder (vs `RecipeCardPlaceholder`), and `text-white backdrop-blur-md` on opaque swipe badges.
  - `pwa/src/components/hosting/HostingMenuRevealCard.tsx:120,252`: Hero image fallback uses `bg-charcoal-100 text-icon-affordance` while secondary "Also on the menu" dish fallbacks in the same card use `bg-cream text-garden-ink`.
  - `pwa/src/components/hosting/HostingSetupSheet.tsx:73,85,107,161` (and sibling `HostingOverviewSheet`, `HostingFamilyVoteSheet`, `HostingChooseWinnerDialog`, `HostingCancelConfirmDialog`, `HostingGuestInviteDialog`): Primary solid CTAs use `text-white` instead of `text-cream-100`, and the name input uses `focus:ring-terracotta/30` instead of `focus-visible:outline-ink-body`.
  - `pwa/src/components/hosting/HostingPassThePhone.tsx:791`: Borrowed-turn completion star renders hardcoded `fill="#E1AD01" stroke="#E1AD01"` instead of a semantic sunlight role token.

# Pass the Phone Handoff Journeys

**Status:** Shipped (Era 3 · Per-device opt-in, privacy curtain, locked kid turn & calm welcome-back dock)

| Role                                                                  | Code owner                                                                                                                               |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Per-device Settings opt-in & "How it works" flyout                    | `pwa/src/components/profile/PassThePhoneSettingsSection.tsx`                                                                             |
| Member chooser trigger & full-screen privacy curtain                  | `pwa/src/components/discovery/PassThePhone.tsx`                                                                                          |
| Handoff lock state & pending-vote settling gate                       | `pwa/src/app/(app)/discovery/_components/useDiscoveryHandoff.ts`, `pwa/src/lib/discovery/passThePhone.ts`                                |
| Locked-turn bottom dock & exit confirmation modal                     | `pwa/src/components/common/NavigationHandoffDock.tsx`                                                                                    |
| Converged handoff return & error handling                             | `pwa/src/app/(app)/discovery/_components/DiscoveryConvergedView.tsx`                                                                     |
| Scoped guest-link handoff & borrowed-turn dock                        | `pwa/src/components/hosting/HostingPassThePhone.tsx`                                                                                     |
| EN/FR strings (`settings.passThePhone.*`, `discovery.passThePhone.*`) | `pwa/src/locales/en/household.json`, `pwa/src/locales/fr/household.json`, `pwa/src/locales/en/home.json`, `pwa/src/locales/fr/home.json` |

## 1 · Per-Device Opt-In, Privacy Curtain & Locked Discovery Turn

```mermaid
flowchart LR
  Settings["/profile/settings: PassThePhoneSettingsSection"] -->|"Toggle switch (localStorage, default OFF)"| Enabled["wfs.passThePhone.enabled = true"]
  Settings -->|"Family members < 2"| Hint["Show single-member hint pill"]
  Settings -->|"Tap How it works"| Flyout["Expand inline cream well (aria-expanded)"]
  Enabled --> Ready["Parent on Quick Votes check-in or Wrap-Up"]
  Ready -->|"Tap Pass the phone"| Picker["MemberPickerList (otherMembers only)"]
  Picker -->|"Pick member"| PendingLock["setHandoffLock (pendingTargetMemberId, returnToCheckIn if from check-in)"]
  PendingLock --> Curtain["Full-screen portal curtain: Hand the phone to Name"]
  Curtain -->|"Tap Cancel or Escape (unlocked origin)"| Clear["clearHandoffLock() -> restore trigger focus"]
  Curtain -->|"Tap Cancel or Escape (chained kid turn)"| StayKid["Restore previousParticipantName lock on kid wrap-up"]
  Curtain -->|"Tap Let's go, Name!"| Settle["waitForPendingVotes() -> selectFamilyMember(target)"]
  Settle -->|"Success"| ActiveLock["setHandoffLock (preserve originMemberId & returnToCheckIn)"]
  Settle -->|"Failure"| SwitchErr["Alert: Couldn't switch + Try again"]
  SwitchErr --> Curtain
  ActiveLock --> LockedUI["Clean Discovery deck + NavigationHandoffDock"]
  LockedUI -->|"Quick Votes targetLikes hit or deck empty"| KidWrap["Nice picks, Name! (handoffTurnCompleted = true)"]
  KidWrap -->|"3+ members: Tap Pass the phone below card"| KidPicker["MemberPickerList (otherMembers incl. origin)"]
  KidPicker -->|"Pick another kid"| PendingLock
  KidPicker -->|"Pick origin parent"| DirectReturn["Immediate return-to-origin (no curtain) + toast"]
  LockedUI -->|"session.phase == converged"| ConvergedLock["Menu's in! -> Back to Origin & see matches"]
```

## 2 · Return to Origin & Pending-Vote Safety

```mermaid
sequenceDiagram
  actor Holder as Kid or Parent
  participant Dock as NavigationHandoffDock
  participant Gate as waitForPendingVotes
  participant Family as selectFamilyMember
  participant UI as uiStore Toast
  Holder->>Dock: Tap "← Back to Origin"
  alt Remaining cards and turn not completed
    Dock->>Holder: Open Modal "Return to Origin?" (votes saved)
    alt Keep voting
      Holder->>Dock: Dismiss modal & continue deck
    else Confirm Back to Origin
      Holder->>Dock: Tap confirm
      Dock->>Gate: Await in-flight vote promises
      Gate->>Family: Switch back to originMemberId
    end
  else Turn completed or stack empty
    Dock->>Gate: Await in-flight vote promises
    Gate->>Family: Switch back to originMemberId
  end
  alt Switch succeeds
    Family-->>Dock: Origin member active
    Dock->>UI: clearHandoffLock() + addToast(welcomeBackToast)
  else Switch fails
    Family-->>Dock: Error
    Dock->>Holder: Keep lock active + show alert & Try again
  end
```

## 3 · Household vs. Scoped Guest Handoff Parity

```mermaid
stateDiagram-v2
  [*] --> HouseholdOptIn: /profile/settings (localStorage)
  HouseholdOptIn --> HouseholdCurtain: MemberPickerList (no voted cue)
  HouseholdCurtain --> HouseholdDock: Fixed bottom glass-nav dock
  HouseholdDock --> HouseholdReturn: Switch cookie back + toast

  [*] --> GuestWrapUp: /hosting/token wrap-up
  GuestWrapUp --> GuestChooser: Other guests (Voted ✓ disabled) + Add plus-one
  GuestChooser --> GuestCurtain: Hand the phone + optional dietary prompt
  GuestCurtain --> GuestDock: Top white border-b dock (URL stays owner's)
  GuestDock --> GuestReturn: Return to owner wrap-up + inline toast
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control                | Locale key                                                    | English                                                                         | French                                                                                                      |
| ------------------------------ | ------------------------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Settings card title & subtitle | `settings.passThePhone.title` / `subtitle`                    | Pass the phone / Vote together on this device                                   | Passer le téléphone / Votez ensemble sur cet appareil                                                       |
| Settings disclosure toggle     | `settings.passThePhone.howItWorks` / `hideDetails`            | How it works / Hide details                                                     | Comment ça marche / Masquer les détails                                                                     |
| Settings lead & device scope   | `settings.passThePhone.howItWorksLead` / `deviceScopeNote`    | Let the kids help pick supper from your phone. / Only turns on for this device. | Laissez les enfants aider à choisir le souper depuis votre téléphone. / Activé uniquement sur cet appareil. |
| Single-member hint             | `settings.passThePhone.singleMemberHint`                      | Add another family member in Settings to use this.                              | Ajoutez un autre membre de la famille dans les paramètres pour l’utiliser.                                  |
| Trigger & chooser aria label   | `discovery.passThePhone.trigger` / `chooseMemberLabel`        | Pass the phone / Choose who votes next                                          | Passer le téléphone / Choisir qui vote ensuite                                                              |
| Curtain heading & confirm      | `discovery.passThePhone.curtainHeading` / `curtainConfirm`    | Hand the phone to {{name}} / Let's go, {{name}}!                                | Passez le téléphone à {{name}} / C'est parti, {{name}} !                                                    |
| Curtain busy & cancel          | `discovery.passThePhone.curtainBusy` / `curtainCancel`        | Getting {{name}}'s cards ready… / Cancel                                        | Préparation des cartes de {{name}}… / Annuler                                                               |
| Switch error & active guard    | `discovery.passThePhone.switchError` / `stillSelected`        | Couldn't switch to {{name}} just now. / {{name}} is still selected.             | Impossible de passer à {{name}} pour le moment. / {{name}} est toujours sélectionné.                        |
| Dock turn & return             | `discovery.passThePhone.dockTurn` / `dockReturn`              | {{name}}'s turn / ← Back to {{name}}                                            | Tour de {{name}} / ← Retour à {{name}}                                                                      |
| Early exit modal               | `discovery.passThePhone.exitConfirmTitle` / `exitConfirmBody` | Return to {{name}}? / {{name}}'s votes so far are saved.                        | Revenir à {{name}} ? / Les votes de {{name}} jusqu'ici sont enregistrés.                                    |
| Early exit buttons             | `discovery.passThePhone.exitConfirmAction` / `exitKeepVoting` | Back to {{name}} / Keep voting                                                  | Retour à {{name}} / Continuer à voter                                                                       |
| Kid wrap-up celebration        | `discovery.passThePhone.kidWrapUpTitle`                       | Nice picks, {{name}}!                                                           | Bons choix, {{name}} !                                                                                      |
| Converged locked-turn CTA      | `discovery.passThePhone.convergedReturnAction`                | Back to {{name}} & see matches                                                  | Retour à {{name}} et voir les choix                                                                         |
| Welcome-back toast             | `discovery.passThePhone.welcomeBackToast`                     | Welcome back, {{origin}} — {{participant}}'s votes are saved.                   | Bon retour, {{origin}} — les votes de {{participant}} sont enregistrés.                                     |

## Accessibility & Layout Contract

- **Focus & dialog hygiene:** Both `PassThePhone` and `HostingPassThePhone` portal their full-screen curtain (`z-[70]`, `role="dialog"`, `aria-modal="true"`) to `document.body`, move focus to the primary confirm button (or dietary input if empty on guest links), trap `Tab`/`Shift+Tab`, block `Escape` while switching, and return focus to the trigger on cancel.
- **Per-device isolation & lock durability:** Opt-in state lives in `localStorage` (`wfs.passThePhone.enabled`, default `false`); the active handoff lock lives in `sessionStorage` (`wfs.passThePhone.lock`), synced across tabs via `useSyncExternalStore`, and stays locked if switching back fails.
- **Touch targets & reduced motion:** Switch hit area is `min-h-12 min-w-14` around the `56×32` visual track; dock return button is `min-h-12 min-w-12`; curtain confirm is `min-h-14`; chevrons and switch thumb honor `motion-reduce:transition-none`.
- **Clean voting view:** Pass-the-Phone trigger stays hidden during active swiping and appears on the Quick Votes check-in, the unlocked wrap-up state, and below the locked kid wrap-up card in households with 3+ members (omitted in 2-member households where `← Back to {origin}` is already pinned in the dock). Picking another member from the kid wrap-up chains through the curtain while keeping the original `originMemberId`; cancelling restores the previous kid's locked wrap-up; picking the origin unlocks immediately with no curtain. Returning to the origin after leaving from Quick Votes check-in restores `"Your picks are in!"` while cards remain. No extra badges or voted cues appear inside the household `MemberPickerList`.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/common/NavigationHandoffDock.tsx:90` vs `pwa/src/components/hosting/HostingPassThePhone.tsx:726`: Household dock anchors `fixed bottom-0` with translucent `glass-nav`, whereas the guest borrowed-turn dock anchors at the top inside the header slot with solid `bg-white border-b border-chrome-line` (spatial/material asymmetry across sibling handoff flows).
  - `pwa/src/components/hosting/HostingPassThePhone.tsx:672`: Borrowed-turn exit modal backdrop uses `bg-charcoal/45 backdrop-blur-sm` without a High Contrast opaque scrim override, and its `HostingBorrowedTurnComplete` star (`line 791`) uses raw hex `fill="#E1AD01" stroke="#E1AD01"`.
  - `pwa/src/components/discovery/PassThePhone.tsx:148` vs `pwa/src/components/common/NavigationHandoffDock.tsx:188`: Curtain confirm/cancel use `rounded-full` pills while the exit confirmation modal uses `rounded-2xl` buttons (consistent with `HostingPassThePhone`, though visually mixed within the same handoff journey).

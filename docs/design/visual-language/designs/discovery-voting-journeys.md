# Discovery Voting Journeys

**Status:** Shipped (Era 3 · Four-card swipe deck, Quick Votes check-in, wrap-up & convergence)

| Role                                                  | Code owner                                                                                                                         |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Discovery route & state orchestration                 | `pwa/src/app/(app)/discovery/page.tsx`                                                                                             |
| Turn state, Quick Votes gate & vote dispatch          | `pwa/src/app/(app)/discovery/_components/useDiscoveryController.ts`                                                                |
| Stack hydration, silent refetch & fill-the-gap sync   | `pwa/src/app/(app)/discovery/_components/useDiscoveryStackSync.ts`                                                                 |
| Swipeable recipe card & LOVE/PASS overlays            | `pwa/src/components/discovery/DiscoveryCard.tsx`                                                                                   |
| Quick Votes check-in card                             | `pwa/src/app/(app)/discovery/_components/DiscoveryQuickVotesCheckIn.tsx`                                                           |
| Empty & wrap-up card                                  | `pwa/src/app/(app)/discovery/_components/DiscoveryEmptyState.tsx`                                                                  |
| Converged celebration & handoff return                | `pwa/src/app/(app)/discovery/_components/DiscoveryConvergedView.tsx`                                                               |
| Family voting link nudge modal                        | `pwa/src/components/discovery/FamilyNudgeDialog.tsx`                                                                               |
| EN/FR strings (`discovery.*`, `settings.discovery.*`) | `pwa/src/locales/en/home.json`, `pwa/src/locales/fr/home.json`, `pwa/src/locales/en/common.json`, `pwa/src/locales/fr/common.json` |

## 1 · Primary Swipe Deck, Quick Votes Check-In & Convergence

```mermaid
flowchart LR
  Entry["Discovery route entry"] --> Hydrate["useDiscoveryStackSync: fetch Supper stack"]
  Hydrate -->|"Loading & empty"| Loader["Loader2 spinner (discovery-loader)"]
  Hydrate -->|"Fetch error"| LoadErr["Alert: Couldn't load suggestions + Retry"]
  LoadErr -->|"Tap Retry"| Hydrate
  Hydrate -->|"Stack ready"| Deck["4-card deck (DiscoveryCard) + ✕ / ♥ action buttons"]
  Deck -->|"Swipe right or tap ♥"| Like["submitVote(1) + increment likesThisTurn"]
  Deck -->|"Swipe left or tap ✕"| Pass["submitVote(2) + remove top card"]
  Pass --> Deck
  Like -->|"Quick Votes enabled & targetLikes hit"| TurnType{"Locked Pass-the-Phone turn?"}
  TurnType -->|"Yes"| KidDone["Kid wrap-up: Nice picks, Name!"]
  TurnType -->|"No"| CheckIn["DiscoveryQuickVotesCheckIn: Your picks are in!"]
  CheckIn -->|"Tap Keep voting"| ResetLikes["Reset turn counter -> return to deck"]
  ResetLikes --> Deck
  CheckIn -->|"Tap Nudge family (ownsRound)"| Nudge["FamilyNudgeDialog: copy or share link"]
  CheckIn -->|"Tap Pass the phone"| Handoff["PassThePhone chooser & curtain"]
  Like -->|"Stack empty"| Empty["DiscoveryEmptyState: That's a wrap!"]
  Empty -->|"matchCount > 0"| GoPlan["Primary: Go to Planner / Secondary: Add a Recipe"]
  Empty -->|"matchCount == 0"| AddRecipe["Primary: Add a Recipe / Center refresh button"]
  Empty -->|"ownsRound"| Nudge
  Deck -->|"session.phase == converged"| Converged["DiscoveryConvergedView: Menu's in!"]
  CheckIn -->|"session.phase == converged"| Converged
  Converged -->|"Normal turn"| Planner["See your matches -> /planner"]
  Converged -->|"Locked handoff turn"| ReturnOrigin["Back to Name & see matches -> switch member & toast"]
```

## 2 · Optimistic Vote Sync & Error Recovery

```mermaid
sequenceDiagram
  actor Voter
  participant UI as DiscoveryPage
  participant Store as discoveryStore
  participant API as submitVote / getDiscoveryStack
  Voter->>UI: Swipe right/left or tap ♥ / ✕
  UI->>Store: Optimistically remove recipeId & track pendingVotes
  UI->>API: trackPendingVote(submitVote)
  alt Vote succeeds
    API-->>UI: 200 OK
    UI->>Store: Clear pendingVotes & bump voteRevision
    opt SSE disconnected
      UI->>Store: refreshSession()
    end
  else Vote fails
    API-->>UI: Request error
    UI->>Store: Clear pendingVotes & refreshSession()
    opt Same turn & not settling handoff
      UI->>API: refetchSupperStack()
      API-->>Store: Restore unvoted stack safely
    end
  end
```

## 3 · Family Nudge Link Sharing

```mermaid
flowchart TD
  Trigger["Tap Nudge family (check-in or wrap-up)"] --> Open["Open FamilyNudgeDialog (focus trapped)"]
  Open --> Fetch["getVotingLink(origin)"]
  Fetch -->|"Resolved"| LinkReady["Render shareUrl in selectable box"]
  Fetch -->|"Fallback on error"| FallbackUrl["Render origin/discovery"]
  LinkReady --> Copy["Tap Copy -> clipboard + Link copied! (2s)"]
  LinkReady --> Share{"navigator.share available?"}
  Share -->|"Yes"| NativeShare["Tap Share -> OS share sheet"]
  Share -->|"No"| CopyOnly["Show Copy button only"]
  Open --> Close["Close X / Escape / backdrop click -> restore focus"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control              | Locale key                                                                      | English                                                                         | French                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Time pill on card            | `common.readyIn`                                                                | READY IN {{time}}                                                               | PRÊT EN {{time}}                                                                        |
| Swipe overlay stamps         | `discovery.love` / `discovery.pass`                                             | LOVE / PASS                                                                     | J'adore / Passer                                                                        |
| Action button aria labels    | `discovery.dislikeRecipeAria` / `discovery.likeRecipeAria`                      | Dislike recipe / Like recipe                                                    | Ne pas aimer la recette / Aimer la recette                                              |
| Quick Votes check-in title   | `discovery.quickVotes.title`                                                    | Your picks are in!                                                              | Vos choix sont notés !                                                                  |
| Quick Votes check-in body    | `discovery.quickVotes.body`                                                     | Let's see what the rest of the family thinks. Come back anytime, or keep going. | Voyons ce que le reste de la famille en pense. Revenez quand vous voulez, ou continuez. |
| Quick Votes continue CTA     | `discovery.quickVotes.keepVoting`                                               | Keep voting                                                                     | Continuer à voter                                                                       |
| Wrap-up title                | `discovery.wrapUpTitle`                                                         | That's a wrap!                                                                  | C'est tout pour aujourd'hui !                                                           |
| Wrap-up with matches         | `discovery.matchesFound`                                                        | You found {{count}} matches with your family! Ready to get cooking?             | Vous avez trouvé {{count}} matchs avec votre famille ! On cuisine ?                     |
| Wrap-up zero matches         | `discovery.noMoreRecipes`                                                       | You've seen everything for now. Why not add some fresh ideas?                   | Vous avez tout vu pour le moment. De nouvelles idées ?                                  |
| Wrap-up CTAs                 | `discovery.goToPlanner` / `discovery.captureNew`                                | Go to Planner / Add a Recipe                                                    | Aller au Planning / Ajouter une recette                                                 |
| Load error card              | `discovery.loadErrorTitle` / `discovery.loadErrorBody`                          | Couldn't load suggestions / Check your connection and try again.                | Impossible de charger les suggestions / Vérifiez votre connexion et réessayez.          |
| Converged celebration        | `discovery.menuIsIn` / `discovery.seeMatches`                                   | Menu's in! / See your matches                                                   | Le menu est prêt ! / Découvrez vos recettes en commun                                   |
| Nudge modal title & subtitle | `discovery.nudge.title` / `discovery.nudge.subtitle`                            | Nudge the family / Share this week's voting link                                | Relancer la famille / Partagez le lien de vote de cette semaine                         |
| Nudge modal actions          | `discovery.nudge.copy` / `discovery.nudge.share` / `discovery.nudge.linkCopied` | Copy / Share / Link copied!                                                     | Copier / Partager / Lien copié !                                                        |
| Settings Discovery section   | `settings.discovery.inDiscoveryLabel` / `settings.discovery.inCooldownLabel`    | In discovery / In cooldown                                                      | En découverte / En pause                                                                |

## Accessibility & Layout Contract

- **Keyboard & swipe parity:** Every swipe gesture is backed by explicit `80×80` `✕` (`dislike-button`) and `♥` (`like-button`) controls with translated `aria-label`s, plus a `48×48` refresh trigger when the stack is empty; haptics trigger once at `|x| > 60px` with reset below `50px`.
- **Focus management:** `DiscoveryQuickVotesCheckIn` focuses its heading (`tabIndex={-1}`) on mount; `FamilyNudgeDialog` traps `Tab`/`Shift+Tab`, closes on `Escape`, and restores focus to its trigger on close; converged status uses `role="status"` and `aria-live="polite"`.
- **Mobile 320px & FR reflow:** `min-w-0 break-words` on card headings, body copy, and full-width pill buttons; deck switches from fixed `h-content overflow-hidden` to `overflow-y-auto` during loading, check-in, empty, and kid wrap-up states.
- **No undo contract:** Swipes commit immediately with zero undo bar; optimistic removals are reconciled by SSE or silent `refetchSupperStack()` if a vote request fails during the same turn.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/app/(app)/discovery/page.tsx:111`: Kid wrap-up star icon uses hardcoded `fill="#E1AD01" stroke="#E1AD01"` instead of a semantic sunlight role token (does not adapt in High Contrast AAA).
  - `pwa/src/app/(app)/discovery/page.tsx:182,212`: Dislike/Like buttons render raw Unicode `✕` / `♥` glyphs inside `80×80` buttons, diverging from Lucide `X` / `Heart` icons inside `68×68` buttons in `HostingVoteCard.tsx:308,323`.
  - `pwa/src/components/discovery/DiscoveryCard.tsx:142,177,190`: Card radius (`rounded-[2.5rem]`) differs from `HostingVoteCard.tsx:152` (`rounded-[2rem]`); LOVE/PASS overlays use `text-white backdrop-blur-md` on opaque fills instead of `text-cream-100` without redundant blur; bottom scrim uses `from-black/60` (`h-32`) vs `from-black/45` (`h-24`) in hosting.
  - `pwa/src/components/discovery/FamilyNudgeDialog.tsx:88`: Backdrop uses `bg-charcoal/45 backdrop-blur-sm` without a High Contrast opaque scrim override; `discovery.nudge.generatingLink` uses ASCII `...` in EN (`Generating link...`) vs typographic `…` in FR and `hostingHost.generatingLink`.

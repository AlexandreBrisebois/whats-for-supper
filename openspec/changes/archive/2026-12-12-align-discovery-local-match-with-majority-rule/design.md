# Design

## Context and Existing Ownership

- `FamilyMatchRule.RequiredLikes` (`api/src/RecipeApi/Services/Family/FamilyMatchRule.cs`) owns the rule.
- `pwa/src/lib/api/discovery.ts` sets `hasFamilyInterest` when a card has any like; `useDiscoveryController.ts` counts those on like.
- Queue cards exclude recipes the current member already voted on, so a card's `voteCount` is other members' likes.
- `VotingSession` builds the snapshot; `FamilyService` already refreshes it after a member is added or removed.

## Decisions and Tradeoffs

- **Send the threshold on the session snapshot.** It is household-wide, already loaded by Discovery and pushed live. A per-card "would match" flag was rejected: live `vote_updated` events carry only the count, so the flag would go stale. Computing the formula in the PWA was rejected: it would give the rule a second owner.
- **Name it `consensusThreshold`,** as smart defaults already does.
- **Evaluate at the moment of the like:** `voteCount + 1 >= consensusThreshold`. Earlier likes are not re-counted if others vote later, as today.
- **Unknown threshold means no match.** Under-claiming only changes a message and which button is primary.
- **Remove `hasFamilyInterest`** (type, mapping, store update, unused `DiscoveryCard` prop) instead of redefining it.

## First Observable Slice

Four members, a card with two likes: swipe like, empty the queue, and see the match message with Planner primary. With one like, see Capture primary. This crosses `VotingSession`, the contract, the client, the store and the Discovery page.

## Compatibility, Rollout and Reversal

The field is additive. The PWA treats a missing value as unknown, so a newer PWA against an older server counts no matches. No stored data changes; reverting the code reverses it.

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HostingExpiredCard } from './HostingExpiredCard';

describe('HostingExpiredCard', () => {
  it.each([
    [
      'supperPassed',
      'This supper invite has ended',
      "Grandma's Birthday on Sat, Dec 19 has passed.",
    ],
    ['cancelled', 'Plans changed for this evening', 'The host cancelled this supper vote.'],
    [
      'notActive',
      "This invite link isn't active",
      'Ask the host for a fresh invite link if you think this is a mistake.',
    ],
  ] as const)(
    'renders %s expired copy in English with no voting controls',
    (reason, title, body) => {
      render(
        <HostingExpiredCard
          reason={reason}
          occasionTitle="Grandma's Birthday"
          supperDate="2026-12-19"
          locale="en"
        />
      );

      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
      expect(screen.getByText(body)).toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByRole('link')).not.toBeInTheDocument();
    }
  );

  it.each([
    ['supperPassed', 'Cette invitation est terminée', 'On reçoit du sam. 19 déc. est passé.'],
    ['cancelled', 'Changement de plan pour cette soirée', "L'hôte a annulé ce vote."],
    [
      'notActive',
      "Ce lien d'invitation n'est plus actif",
      "Demandez un nouveau lien à l'hôte si vous pensez qu'il s'agit d'une erreur.",
    ],
  ] as const)(
    'renders %s expired copy in French with default occasion title fallback',
    (reason, title, body) => {
      render(
        <HostingExpiredCard reason={reason} occasionTitle="" supperDate="2026-12-19" locale="fr" />
      );

      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
      expect(screen.getByText(body)).toBeInTheDocument();
    }
  );
});

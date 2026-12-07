import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { HostingWelcomeCard } from './HostingWelcomeCard';

describe('HostingWelcomeCard', () => {
  it('renders welcome card in English with decorative calendar vignette, plural dish count, and no food images or other guests', () => {
    const onStartVoting = vi.fn();
    render(
      <HostingWelcomeCard
        guestName="Grandma"
        occasionTitle="Grandma's Birthday"
        supperDate="2026-12-19"
        dishCount={3}
        locale="en"
        onStartVoting={onStartVoting}
      />
    );

    expect(screen.getByRole('heading', { name: 'Hi Grandma!' })).toBeInTheDocument();
    expect(screen.getByText("Grandma's Birthday")).toBeInTheDocument();
    expect(screen.getByText('Sat, Dec 19')).toBeInTheDocument();
    expect(screen.getByText('3 dishes · only you see your picks')).toBeInTheDocument();
    expect(
      screen.getByText('Your host picks the menu once everyone chimes in.')
    ).toBeInTheDocument();
    expect(screen.getByTestId('hosting-welcome-vignette')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('hosting-welcome-vignette')).toHaveAttribute(
      'data-vignette-kind',
      'custom'
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByText('Date changed')).not.toBeInTheDocument();
    expect(screen.queryByTestId('hosting-date-changed-badge')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Start voting' }));
    expect(onStartVoting).toHaveBeenCalledOnce();
  });

  it('uses singular copy when dishCount is 1 and renders Date changed badge when dateChanged is true', () => {
    render(
      <HostingWelcomeCard
        guestName="Grandpa"
        occasionTitle=""
        supperDate="2026-12-26"
        dateChanged={true}
        dishCount={1}
        locale="en"
        onStartVoting={vi.fn()}
      />
    );

    expect(screen.getByText("We're hosting")).toBeInTheDocument();
    expect(screen.getByText('Sat, Dec 26')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-date-changed-badge')).toHaveTextContent('Date changed');
    expect(screen.getByText('1 dish · only you see your picks')).toBeInTheDocument();
  });

  it('renders French copy and sam. 19 déc. date formatting when locale is fr', () => {
    render(
      <HostingWelcomeCard
        guestName="Grandma"
        occasionTitle="Fête de Grand-maman"
        supperDate="2026-12-19"
        dishCount={3}
        locale="fr"
        onStartVoting={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: 'Bonjour Grandma !' })).toBeInTheDocument();
    expect(screen.getByText('Fête de Grand-maman')).toBeInTheDocument();
    expect(screen.getByText('sam. 19 déc.')).toBeInTheDocument();
    expect(screen.queryByTestId('hosting-date-changed-badge')).not.toBeInTheDocument();
    expect(screen.getByText('3 plats · vos choix restent privés')).toBeInTheDocument();
    expect(
      screen.getByText('Votre hôte choisira le menu quand tout le monde aura voté.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Commencer à voter' })).toBeInTheDocument();
  });

  it('renders French Date modifiée badge when dateChanged is true and locale is fr', () => {
    render(
      <HostingWelcomeCard
        guestName="Grandma"
        occasionTitle="Fête de Grand-maman"
        supperDate="2026-12-26"
        dateChanged={true}
        dishCount={2}
        locale="fr"
        onStartVoting={vi.fn()}
      />
    );

    expect(screen.getByText('sam. 26 déc.')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-date-changed-badge')).toHaveTextContent('Date modifiée');
  });
});

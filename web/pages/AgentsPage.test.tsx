import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MIN, NOW, baseState, event, session } from '../testing/state';
import { AgentsPage } from './AgentsPage';

describe('AgentsPage', () => {
  it('says so when no agent is running, without cards or feed', () => {
    render(<AgentsPage state={baseState()} shown={[]} now={NOW} />);
    expect(screen.getByText('aucun agent en cours')).toBeTruthy();
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.queryByRole('heading', { name: "fil d'activité" })).toBeNull();
  });

  it('shows each running session as a large card with all its details', () => {
    const task = 'Écris le panneau latéral avec les quatre rubriques, vérifie la mise en page à 1440 et à 1920 puis fais une capture de chaque page pour Kevin';
    const s = session({ task });
    render(<AgentsPage state={baseState({ agents: [s] })} shown={[s]} now={NOW} />);
    const card = screen.getByRole('article', { name: 'WebHome : en cours' });
    expect(card.closest('.agents-page')).not.toBeNull();
    expect(within(card).getByText(task)).toBeTruthy();
    expect(within(card).getByText('design/webhome')).toBeTruthy();
    expect(within(card).getByText('Edit')).toBeTruthy();
    expect(within(card).getByText('web/App.tsx')).toBeTruthy();
    expect(within(card).getByText('4 min')).toBeTruthy();
    expect(within(card).getByText('37 outils')).toBeTruthy();
  });

  it('keeps the last tool on a waiting card, next to the question', () => {
    const s = session({ status: 'waiting', waitingMessage: 'Claude needs your permission to use Bash', lastTool: 'Bash', lastTarget: 'docker compose up' });
    render(<AgentsPage state={baseState({ agents: [s] })} shown={[s]} now={NOW} />);
    const card = screen.getByRole('article', { name: 'WebHome : attend ta réponse' });
    expect(within(card).getByText('Claude needs your permission to use Bash')).toBeTruthy();
    expect(within(card).getByText('docker compose up')).toBeTruthy();
  });

  it('shows the activity feed of the running sessions only', () => {
    const s = session();
    const activity = [
      event(3, { target: 'npm run build' }),
      event(2, { sessionId: 'other', project: 'CyberLab', target: 'ls' }),
      event(1, { event: 'UserPromptSubmit', tool: undefined, target: undefined, prompt: 'écrire le panneau latéral' }),
    ];
    render(<AgentsPage state={baseState({ agents: [s], activity })} shown={[s]} now={NOW + MIN} />);
    const feed = screen.getByRole('heading', { name: "fil d'activité" }).closest('.panel')!;
    expect(within(feed as HTMLElement).getAllByRole('listitem')).toHaveLength(2);
    expect(within(feed as HTMLElement).queryByText('CyberLab')).toBeNull();
  });
});

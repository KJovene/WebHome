import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import type { AgentEvent, AgentSession, DashboardState } from '../../shared/types';
import { App } from '../App';
import { FakeEventSource } from '../testing/FakeEventSource';
import { AgentsPanel } from './AgentsPanel';
import { ActivityFeed } from './ActivityFeed';

const NOW = new Date(2026, 11, 17, 14, 32, 0).getTime();
const MIN = 60_000;

const session = (extra: Partial<AgentSession> = {}): AgentSession => ({
  sessionId: 's1', project: 'WebHome', branch: 'design/webhome', status: 'working',
  task: 'écrire le panneau agents', lastTool: 'Edit', lastTarget: 'web/App.tsx',
  startedAt: NOW - 4 * MIN, lastEventAt: NOW - 2000, toolCount: 37, ...extra,
});

const event = (id: number, extra: Partial<AgentEvent> = {}): AgentEvent => ({
  id, sessionId: 's1', event: 'PreToolUse', ts: NOW - (100 - id) * 1000,
  project: 'WebHome', cwd: '/Users/kevin/WebHome', tool: 'Bash', target: `npm test ${id}`, ...extra,
});

const baseState = (extra: Partial<DashboardState> = {}): DashboardState => ({
  now: NOW, agents: [], activity: [], monitors: null, vps: null,
  news: { badminton: [], devweb: [], cyber: [] }, feedErrors: [], links: [], ...extra,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Lets the mocked fetch and React settle (setTimeout stays real; only Date and setInterval are faked). */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function renderApp(state: DashboardState) {
  vi.stubGlobal('fetch', vi.fn(async () => json(state)));
  const view = render(<App />);
  await settle();
  const root = view.container.querySelector<HTMLElement>('.dash')!;
  expect(root, 'dashboard rendered').not.toBeNull();
  return root;
}

describe('agents layout (App)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    FakeEventSource.reset();
    vi.stubGlobal('EventSource', FakeEventSource);
  });
  afterEach(() => { vi.useRealTimers(); document.title = ''; });

  it('hides the panel when the only session went idle more than 60 s ago', async () => {
    const root = await renderApp(baseState({ agents: [session({ status: 'idle', idleSince: NOW - 61_000 })] }));
    expect(root.dataset.agents).toBe('off');
    expect(screen.getByText('aucun agent')).toBeTruthy();
    expect(root.querySelector('.area-agents')!.getAttribute('aria-hidden')).toBe('true');
    expect(document.title).toBe('WebHome');
  });

  it('shows an idle session for 60 s, then hides it on the next 5 s check without any new event', async () => {
    const root = await renderApp(baseState({
      agents: [session({ status: 'idle', idleSince: NOW - 59_000 })],
      activity: [event(1)],
    }));
    expect(root.dataset.agents).toBe('on');
    expect(within(root.querySelector('.area-agents')!).getByText('WebHome')).toBeTruthy();
    expect(screen.getByText('tour terminé')).toBeTruthy();
    expect(screen.queryByText('aucun agent')).toBeNull();

    act(() => { vi.advanceTimersByTime(5000); });
    expect(root.dataset.agents).toBe('off');
    expect(screen.getByText('aucun agent')).toBeTruthy();
  });

  it('turns on with a live agents message, fills the activity feed and the tab title', async () => {
    const root = await renderApp(baseState());
    expect(root.dataset.agents).toBe('off');
    const es = FakeEventSource.last;
    act(() => {
      es.open();
      es.send('agents', { type: 'agents', agents: [session(), session({ sessionId: 's2', project: 'CyberLab' })], event: event(5) }, '5');
    });
    expect(root.dataset.agents).toBe('on');
    expect(root.querySelector('.area-agents')!.getAttribute('aria-hidden')).toBeNull();
    expect(screen.getAllByText('● 2 en cours').length).toBeGreaterThan(0);
    expect(document.title).toBe('● 2 agents · WebHome');
    expect(within(root.querySelector('.area-activity')!).getByText('npm test 5')).toBeTruthy();
  });

  it('applies a heartbeat (agents without event): sessions replaced, activity untouched', async () => {
    const root = await renderApp(baseState({ agents: [session()], activity: [event(1)] }));
    expect(root.dataset.agents).toBe('on');
    const es = FakeEventSource.last;
    act(() => {
      es.open();
      es.send('agents', { type: 'agents', agents: [session({ toolCount: 99 })] });
    });
    expect(screen.getByText('99 outils')).toBeTruthy();
    expect(root.querySelectorAll('.area-activity li')).toHaveLength(1);

    // The server recomputed: silent for 10 min with no Stop, the agent is idle since long ago.
    act(() => { es.send('agents', { type: 'agents', agents: [session({ status: 'idle', idleSince: NOW - 11 * MIN })] }); });
    expect(root.dataset.agents).toBe('off');
  });

  it('prepends new events, ignores replays and keeps the last 50', async () => {
    const activity = Array.from({ length: 50 }, (_, i) => event(50 - i));
    const root = await renderApp(baseState({ agents: [session()], activity }));
    const feed = root.querySelector('.area-activity')!;
    const es = FakeEventSource.last;
    act(() => {
      es.open();
      es.send('agents', { type: 'agents', agents: [session()], event: event(51) }, '51');
      es.send('agents', { type: 'agents', agents: [session()], event: event(51) }, '51');
    });
    const lines = feed.querySelectorAll('li');
    expect(lines).toHaveLength(50);
    expect(within(lines[0] as HTMLElement).getByText('npm test 51')).toBeTruthy();
    expect(within(feed as HTMLElement).queryByText('npm test 1')).toBeNull();
  });

  it('only lists activity of shown sessions', async () => {
    const root = await renderApp(baseState({
      agents: [session(), session({ sessionId: 'old', project: 'Ancien', status: 'idle', idleSince: NOW - 5 * MIN })],
      activity: [event(2), event(1, { sessionId: 'old', project: 'Ancien', target: 'vieux' })],
    }));
    const feed = within(root.querySelector('.area-activity')! as HTMLElement);
    expect(feed.getByText('npm test 2')).toBeTruthy();
    expect(feed.queryByText('vieux')).toBeNull();
  });

  it('puts a waiting agent in the header and the tab title', async () => {
    await renderApp(baseState({ agents: [session(), session({ sessionId: 's2', status: 'waiting' })] }));
    expect(document.title).toBe('◐ 1 attend · WebHome');
    const header = within(document.querySelector('.topbar') as HTMLElement);
    expect(header.getByText('● 1 en cours')).toBeTruthy();
    expect(header.getByText('◐ 1 attend')).toBeTruthy();
  });
});

describe('AgentsPanel', () => {
  it('renders a working card: project, branch, task, last tool and target, elapsed time, tool count', () => {
    render(<AgentsPanel sessions={[session({ startedAt: NOW - 72 * MIN })]} now={NOW} />);
    const card = screen.getByRole('article');
    expect(card.dataset.status).toBe('working');
    const c = within(card);
    expect(c.getByText('WebHome')).toBeTruthy();
    expect(c.getByText('design/webhome')).toBeTruthy();
    expect(c.getByText('écrire le panneau agents')).toBeTruthy();
    expect(c.getByText('Edit')).toBeTruthy();
    expect(c.getByText('web/App.tsx')).toBeTruthy();
    expect(c.getByText('1 h 12')).toBeTruthy();
    expect(c.getByText('37 outils')).toBeTruthy();
  });

  it('shows « attend ta réponse » and the notification on a waiting card', () => {
    render(<AgentsPanel now={NOW} sessions={[session({
      status: 'waiting', waitingMessage: 'Claude needs your permission to use Bash', toolCount: 1,
    })]} />);
    const card = screen.getByRole('article');
    expect(card.dataset.status).toBe('waiting');
    expect(within(card).getByText('attend ta réponse')).toBeTruthy();
    expect(within(card).getByText('Claude needs your permission to use Bash')).toBeTruthy();
    expect(within(card).getByText('1 outil')).toBeTruthy();
  });

  it('counts sessions in its title', () => {
    render(<AgentsPanel now={NOW} sessions={[session(), session({ sessionId: 's2' }), session({ sessionId: 's3', status: 'waiting' })]} />);
    expect(screen.getByText('● 2 en cours')).toBeTruthy();
    expect(screen.getByText('◐ 1 attend')).toBeTruthy();
  });

  it('renders prompts and targets as plain text, masked secrets included', () => {
    const { container } = render(<AgentsPanel now={NOW} sessions={[session({
      task: '<img src=x onerror=alert(1)> token=[masqué]', lastTarget: '<b>x</b>',
    })]} />);
    expect(screen.getByText('<img src=x onerror=alert(1)> token=[masqué]')).toBeTruthy();
    expect(screen.getByText('<b>x</b>')).toBeTruthy();
    expect(container.querySelector('img, b')).toBeNull();
  });

  it('orders cards by start time so they do not jump on every event', () => {
    render(<AgentsPanel now={NOW} sessions={[
      session({ sessionId: 'b', project: 'Recent', startedAt: NOW - MIN }),
      session({ sessionId: 'a', project: 'Ancien', startedAt: NOW - 9 * MIN }),
    ]} />);
    const projects = screen.getAllByRole('article').map((a) => a.querySelector('.agent-project')!.textContent);
    expect(projects).toEqual(['Ancien', 'Recent']);
  });
});

describe('ActivityFeed', () => {
  const S1 = new Set(['s1']);

  it('describes each kind of event in French and hides PostToolUse duplicates', () => {
    render(<ActivityFeed sessionIds={S1} events={[
      event(6, { event: 'Stop', tool: undefined, target: undefined }),
      event(5, { event: 'Notification', notificationType: 'permission_prompt', message: 'Claude needs your permission', tool: undefined, target: undefined }),
      event(4, { event: 'PostToolUse', tool: 'Bash', target: 'post' }),
      event(3, { event: 'PreToolUse', tool: 'Edit', target: 'App.tsx' }),
      event(2, { event: 'UserPromptSubmit', prompt: 'écrire le panneau\nsuite', tool: undefined, target: undefined }),
      event(1, { event: 'SessionStart', tool: undefined, target: undefined }),
    ]} />);
    expect(screen.getByText('tour terminé')).toBeTruthy();
    expect(screen.getByText('autorisation')).toBeTruthy();
    expect(screen.queryByText('post')).toBeNull();
    expect(screen.getByText('App.tsx')).toBeTruthy();
    expect(screen.getByText('écrire le panneau')).toBeTruthy();
    expect(screen.getByText('session ouverte')).toBeTruthy();
    expect(screen.getAllByText('WebHome')).toHaveLength(5);
  });

  it('shows 50 visible lines: hidden events and other sessions do not use up the window', () => {
    const events: AgentEvent[] = [];
    for (let i = 120; i >= 1; i--) {
      events.push(event(i, i % 2 ? { event: 'PreToolUse', target: `cmd ${i}` } : { event: 'PostToolUse', target: `post ${i}` }));
    }
    events.push(...Array.from({ length: 30 }, (_, i) => event(1000 + i, { sessionId: 'other', target: `autre ${i}` })));
    events.sort((a, b) => b.ts - a.ts);
    const { container } = render(<ActivityFeed sessionIds={S1} events={events} />);
    const lines = container.querySelectorAll('li');
    expect(lines).toHaveLength(50);
    expect(lines[0]!.textContent).toContain('cmd 119');
    expect(lines[49]!.textContent).toContain('cmd 21');
    expect(container.textContent).not.toContain('post');
    expect(container.textContent).not.toContain('autre');
  });

  it('does not fade in lines it already knew, even from sessions that were not shown', () => {
    const old = event(1, { sessionId: 's2', target: 'ancien' });
    const { rerender, container } = render(<ActivityFeed sessionIds={new Set()} events={[old]} />);
    expect(container.querySelectorAll('li')).toHaveLength(0);
    // s2 shows up again with one new event: only that one fades in.
    rerender(<ActivityFeed sessionIds={new Set(['s2'])} events={[event(2, { sessionId: 's2', target: 'neuf' }), old]} />);
    const lines = [...container.querySelectorAll('li')];
    expect(lines.map((l) => [l.textContent?.includes('neuf'), l.classList.contains('is-new')]))
      .toEqual([[true, true], [false, false]]);
  });

  it('marks only events that arrive after the first render as new (fade-in)', () => {
    const { rerender, container } = render(<ActivityFeed sessionIds={S1} events={[event(1)]} />);
    expect(container.querySelectorAll('.is-new')).toHaveLength(0);
    rerender(<ActivityFeed sessionIds={S1} events={[event(2), event(1)]} />);
    const fresh = container.querySelectorAll('.is-new');
    expect(fresh).toHaveLength(1);
    expect(fresh[0]!.textContent).toContain('npm test 2');
  });
});

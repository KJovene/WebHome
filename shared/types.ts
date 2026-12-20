export type AgentEventName = 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUse'
  | 'Notification' | 'Stop' | 'SubagentStop' | 'SessionEnd';
export interface AgentEvent {
  id: number;               // server row id (monotonic), used as SSE id
  sessionId: string; event: AgentEventName; ts: number;   // ms epoch, from the hook
  project: string; cwd: string; branch?: string;
  prompt?: string; tool?: string; target?: string; toolUseId?: string;
  message?: string; notificationType?: string;
}
export type AgentStatus = 'working' | 'waiting' | 'idle' | 'ended';
export interface AgentSession {
  sessionId: string; project: string; branch?: string; status: AgentStatus;
  task?: string;            // first line of the last prompt
  lastTool?: string; lastTarget?: string; waitingMessage?: string;
  startedAt: number; lastEventAt: number; idleSince?: number; toolCount: number;
}
export interface VpsPoint { ts: number; cpu: number; mem: number }
export interface VpsSnapshot { cpuPct: number; memPct: number; diskPct: number; load1: number;
  uptimeS: number;
  /** /api/state: the last hour (≤ 360 points). SSE `vps` message: only the newest point, which the
   *  client appends to its buffer (shared/vps.ts mergeVps). */
  history: VpsPoint[] }
export interface MonitorStatus { name: string; up: boolean; responseMs?: number; certDays?: number }
export type NewsCategory = 'devweb' | 'cyber';
export interface FeedItem { id: string; category: NewsCategory; source: string; title: string;
  link: string; publishedAt: number | null;
  summary: string | null; imageUrl: string | null; points: number | null; comments: number | null }
export type NewsTagTone = 'red' | 'orange' | 'blue' | 'green' | 'grey';
export interface NewsTag { label: string; tone: NewsTagTone }
/** One story of a column: its items from every feed of the category, grouped (server/feeds/importance.ts). */
export interface NewsTopic {
  id: string;                 // representative (oldest) item id
  category: NewsCategory;
  title: string; link: string; source: string;
  otherSources: string[];     // distinct outlets besides `source`, display names
  summary: string | null;
  image: string | null;       // '/api/media/<itemId>' or null
  publishedAt: number;        // newest member time (published_at ?? fetched_at)
  tags: NewsTag[]; score: number; important: boolean;
}
/** A configured feed whose last refresh failed, with the column it feeds. */
export interface FeedError { source: string; category: NewsCategory }
export interface LinkItem { label: string; url: string; vpn?: boolean; monitor?: string }
export interface LinkGroup { title: string; links: LinkItem[] }
export interface DashboardState {
  now: number; agents: AgentSession[]; activity: AgentEvent[];
  monitors: MonitorStatus[] | null;     // null = Kuma unreachable → "état inconnu"
  vps: VpsSnapshot | null;
  news: Record<NewsCategory, NewsTopic[]>;
  une: string[];                        // topic ids of « À la une », ordered; each is in its category list
  feedErrors: FeedError[];
  links: LinkGroup[];
}
export type StreamMessage =
  // `event` absent: the stream's 25 s heartbeat, sessions recomputed with no new event.
  | { type: 'agents'; agents: AgentSession[]; event?: AgentEvent }
  | { type: 'vps'; vps: VpsSnapshot }
  | { type: 'monitors'; monitors: MonitorStatus[] | null }
  | { type: 'news'; news: DashboardState['news']; une: string[]; feedErrors: FeedError[] };

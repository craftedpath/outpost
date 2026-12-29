/** The phone's view of the desktop, matching desktop/src/remoteProjection.js. */

export type ThreadStatus = "working" | "approval" | "input" | "idle";

/** A sidebar row's state on the desktop (`rowState` in desktop/src/threadStatus.js); "" is a quiet chat. */
export type ThreadState = "approval" | "input" | "working" | "failed" | "finished" | "";

export type ThreadSummary = {
  key: string;
  threadId: string;
  title: string;
  status: ThreadStatus;
  unread: boolean;
  pinned: boolean;
  updatedAt: number;
  preview: string;
  lineage: string;
  branch: string;
  /** Whether Mark as unread has a reply to mark; missing from Macs that predate the thread menu. */
  canMarkUnread?: boolean;
  /** These three are missing from Macs that predate the desktop-style sidebar. */
  state?: ThreadState;
  startedAt?: number;
  snoozedUntil?: number | "indefinite" | null;
  /** The agent works on a cloud machine; missing from Macs before 0.15.2. */
  cloud?: boolean;
};

export type Place = {
  id: string;
  name: string;
  kind: "agent" | "folder";
  path: string;
  /** The folder's color on the desktop's Running rows. */
  color?: string;
  updatedAt: number;
  threads: ThreadSummary[];
  /** The newest closed chats; `doneCount` is how many there are. */
  done?: Pick<ThreadSummary,"key"|"threadId"|"title"|"updatedAt"|"cloud">[];
  doneCount?: number;
  /** Where a folder's next new chat runs; missing from the Agent and from Macs before 0.18.0. */
  newChatsInCloud?: boolean;
};

/** One tool step. `error` and `durationMs` are what the desktop row shows when opened; output stays on the Mac. */
export type ToolItem = { id: string; icon: string; text: string; verb?: string; target?: string; file?: boolean; status: string; error?: string; durationMs?: number };

export type WorkGroup =
  | { id: string; kind: "note"; text: string }
  | { id: string; kind: "tools"; summary: string; icon?: string; count: number; failed: boolean; items: ToolItem[] }
  | { id: string; kind: "images"; summary: string; items: { id: string; src: string; name: string }[] }
  /** One batch of generate_image calls, where the run made it. */
  | { id: string; kind: "generated"; summary: string; images: GeneratedImage[] }
  /** A canvas, where the run presented it. `messageId` is what thread.canvas takes. */
  | { id: string; kind: "canvas"; summary: string; messageId: string; title: string };

export type GeneratedImage = { id: string; src: string; prompt: string; phase: "generating" | "done" | "failed" | "stopped"; aspect: number; error?: string };

export type Work = {
  state: "working" | "completed" | "failed" | "stopped" | "steered";
  startedAt: number | null;
  endedAt: number | null;
  statusText: string;
  statusIcon: string;
  streaming: boolean;
  hasTools: boolean;
  groups: WorkGroup[];
  /** Saved images from generate_image; the fallback for Macs that predate `generated` groups. */
  images?: { id: string; src: string; prompt: string }[];
  error: string;
};

/** A thread image as the Mac sends it: a phone-sized JPEG. */
export type RemoteImage = { dataUrl: string; width: number; height: number };

export type PermissionRow = { label: string; value: string; kind: "url" | "code" | "text" };

export type Message =
  | { id: string; at: string | null; kind: "user"; text: string; attachments: string[]; pending: boolean }
  | { id: string; at: string | null; kind: "assistant"; text: string; work: Work | null }
  | {
      id: string;
      at: string | null;
      kind: "prompt";
      question: string;
      detail: string;
      choices: string[];
      allowCustom: boolean;
      permission: { category: string; icon: string; rows: PermissionRow[] } | null;
      state: "pending" | "answered" | "dismissed";
      answer: string;
    }
  | { id: string; at: string | null; kind: "error"; text: string }
  | { id: string; at: string | null; kind: "notice"; icon: string; text: string };

export type ModelChoice = { providerId: string; model: string; label: string; effort: string; speed?: string };

export type Catalog = {
  groups: { id: string; label: string; models: { value: string; label: string; detail: string; supportsFast?: boolean }[] }[];
  efforts: { value: string; label: string; detail: string }[];
  speeds?: { value: string; label: string; detail: string }[];
  defaults: { agent?: { providerId: string; model: string }; folder?: { providerId: string; model: string }; effort?: string; speed?: string };
  userName: string;
  /** The accent chosen on the Mac, as a hex. */
  accent?: string;
  /** How the Mac approves actions; missing from Macs that predate the phone's permissions picker. */
  toolMode?: ToolMode;
  /** What Send does while a run works, from Settings > Models; missing from Macs that predate steering from the phone. */
  workingSend?: WorkingSendMode;
  /** The Mac takes the sidebar thread menu's commands (rename, pin, move, mark unread, close). */
  threadActions?: boolean;
  mobileTools?: boolean;
  /** Cloud is set up on the Mac, so chats can run there; missing from Macs before 0.18.0. */
  cloudThreads?: boolean;
};

/** Where a chat runs, and whether it can still move (`threadRunPlace` in desktop/src/threadWorktrees.js). */
export type RunPlace = { cloud: boolean; canChange: boolean };

export type ToolMode = "request" | "review" | "full";

export type WorkingSendMode = "queue" | "steer";

/** The fields past `id` and `text` are missing from Macs that predate queue controls. */
export type QueuedMessage = {
  id: string;
  /** Clipped for the row; the editor reads the full text with queue.hold. */
  text: string;
  truncated?: boolean;
  attachments?: { name: string; kind: string }[];
  quotes?: string[];
  editable?: boolean;
};

export type QueueState = { count: number; paused: boolean; locked: boolean };

export type Thread = {
  key: string;
  placeId: string;
  placeName: string;
  placeKind: "agent" | "folder";
  threadId: string;
  title: string;
  status: ThreadStatus;
  running: boolean;
  model: ModelChoice | null;
  /** Null for the Agent; missing from Macs before 0.18.0. */
  runPlace?: RunPlace | null;
  lineage: string;
  queued: QueuedMessage[];
  /** Missing from Macs that predate queue controls: the phone then shows the queue read-only. */
  queue?: QueueState;
  hasOlder: boolean;
  messages: Message[];
};

export type ConnectionState =
  | "loading"
  | "unpaired"
  | "connecting"
  | "handshaking"
  | "connected"
  | "mac-offline"
  | "offline"
  | "revoked";

/** A folder's git status, matching desktop/src/remoteCode.js. */
export type GitFile = { path: string; originalPath: string; status: string; untracked: boolean };

export type GitStatus =
  | { git: true; head?:string; branch: { name: string; ahead: number; behind: number }; files: GitFile[]; insertions: number; deletions: number }
  | { git: false; error: string };

export type GitDiff = { review?:string; patch: string; truncated: boolean; error?: string };

/** The desktop Run picker's groups: Saved, Recent, package.json, composer.json. */
export type RunGroup = { id: string; label: string; entries: { id: string; command: string; source: string; running: boolean }[] };

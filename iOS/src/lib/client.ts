import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import * as Haptics from "expo-haptics";
import { useEffect, useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import type { GitReview } from "./mobileGit";
import { phoneCrypto } from "./crypto";
import { createImageLoader } from "./imageLoader";
import { NEW_THREAD_ID, applyThreadPatch, base64UrlEncode, decodePairingLink, parseRemoteThreadKey, remoteThreadKey } from "./protocol";
import { createRemoteSession, type RemoteSession, type SessionPhase } from "./remoteSession";
import { clearHistory, loadActiveHostId, loadHosts, readCache, removeHost, saveActiveHostId, saveHost, writeCache, type HostRecord } from "./storage";
import type { Catalog, ConnectionState, GitDiff, GitStatus, ModelChoice, Place, RemoteImage, RunGroup, Thread, ToolMode } from "./types";

const RECONNECT_DELAYS_MS = [300, 1_000, 2_000, 4_000, 8_000, 15_000];
const BACKGROUND_GRACE_MS = 20_000;
const CACHE_WRITE_MS = 1_500;
/** How long the Mac gets to answer when the app comes back to the front. */
const FOREGROUND_CHECK_MS = 6_000;

/** `fresh` is true once the Mac has sent the thread on the current subscription; cached and earlier copies are not. */
export type ThreadEntry = { thread: Thread | null; missing: boolean; fresh: boolean };
const EMPTY_THREAD: ThreadEntry = Object.freeze({ thread: null, missing: false, fresh: false });

type ClientState = {
  connection: ConnectionState;
  detail: string;
  host: HostRecord | null;
  hosts: HostRecord[];
  places: Place[] | null;
  catalog: Catalog | null;
  /** The place the sidebar and a new chat use: Agent or a folder, as on the desktop. */
  placeId: string;
  /** Model and effort picked for the next new chat, per place. Empty means the place's default. */
  draftModels: Record<string, ModelSettings>;
  cacheEpoch?:number;
  placesFresh?:boolean;
  syncedAt?: number;
  haptics: boolean;
};

const PREFS_KEY = "orbit.prefs";

export type ModelSettings = { providerId?: string; model?: string; effort?: string; speed?: string };

function deviceName() {
  const name = Device.deviceName || "";
  return name && name !== "iPhone" && name !== "iPad" ? name : Device.modelName || "iPhone";
}

/**
 * The phone's single connection to its Mac. Screens read state through the
 * hooks below; the client reconnects with backoff, pauses in the background,
 * resubscribes after every handshake, and keeps a cache so the app opens on
 * the last thing it saw.
 */
class OutpostClient {
  private state: ClientState = { connection: "loading", detail: "", host: null, hosts: [], places: null, catalog: null, placeId: "", draftModels: {}, haptics: true };
  private threads = new Map<string, ThreadEntry>();
  private threadRefs = new Map<string, number>();
  private listeners = new Set<() => void>();
  private session: RemoteSession | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backgroundTimer: ReturnType<typeof setTimeout> | null = null;
  private cacheTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private active = AppState.currentState !== "background";
  private started = false;
  private pairing: { resolve: (host: HostRecord) => void; reject: (error: Error) => void } | null = null;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get snapshot() {
    return this.state;
  }

  thread(key: string): ThreadEntry {
    return this.threads.get(key) || EMPTY_THREAD;
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private set(patch: Partial<ClientState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  async start() {
    if (this.started) return;
    this.started = true;
    AppState.addEventListener("change", (next) => this.onAppState(next));
    try {
      const prefs = JSON.parse((await AsyncStorage.getItem(PREFS_KEY)) || "{}");
      this.set({ placeId: String(prefs.placeId || ""), haptics: prefs.haptics !== false });
    } catch {
      // Defaults stand.
    }
    const hosts = await loadHosts();
    const activeId = hosts.length ? await loadActiveHostId().catch(()=>"") : "";
    const host = hosts.find((candidate) => candidate.id === activeId) || hosts[0] || null;
    this.set({ hosts, host, connection: host ? "connecting" : "unpaired" });
    if (!host) return;
    const [places, catalog] = await Promise.all([readCache<Place[]>(host.id, "places"), readCache<Catalog>(host.id, "catalog")]);
    if (places && !this.state.places) this.set({ places, syncedAt:await readCache<number>(host.id,"syncedAt")??0 });
    if (catalog && !this.state.catalog) this.set({ catalog });
    this.connect();
  }

  private onAppState(next: string) {
    const active = next === "active";
    if (active === this.active) return;
    this.active = active;
    if (this.backgroundTimer) clearTimeout(this.backgroundTimer);
    this.backgroundTimer = null;
    if (active) {
      // Coming back: reconnect right away instead of waiting out a backoff.
      this.reconnectAttempt = 0;
      if (!this.session || this.session.phase === "closed") this.connect();
      else void this.checkConnection(this.session);
    } else {
      // iOS suspends sockets in the background; close cleanly and reopen on return.
      this.backgroundTimer = setTimeout(() => this.session?.close("Paused in the background."), BACKGROUND_GRACE_MS);
    }
  }

  private connect(code = "") {
    const host = this.state.host;
    if (!host) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    // Detach the old session first: its close must not read as this connection (or a pairing) failing.
    const previous = this.session;
    this.session = null;
    previous?.close();
    const session = createRemoteSession({
      host,
      crypto: phoneCrypto,
      WebSocketImpl: WebSocket as never,
      deviceName: deviceName(),
      code,
      onPhase: (phase, detail) => {
        if (this.session === session) this.onPhase(session, phase, detail);
      },
      onHandshake: (result) => {
        if (this.session !== session) return;
        if (result.ok) {
          this.reconnectAttempt = 0;
          if (this.pairing) {
            const paired = { ...host, name: result.hostName || host.name, deviceId: result.deviceId };
            this.pairing.resolve(paired);
            this.pairing = null;
          } else if (result.hostName && result.hostName !== host.name) {
            const renamed = { ...host, name: result.hostName };
            void saveHost(renamed);
            this.set({ host: renamed, hosts: this.state.hosts.map((item) => (item.id === renamed.id ? renamed : item)) });
          }
        } else if (this.pairing) {
          this.pairing.reject(new Error(result.error));
          this.pairing = null;
        } else {
          this.set({ connection: "revoked", detail: result.error });
        }
      },
      onEvent: (event) => this.onEvent(event),
    });
    this.session = session;
    session.connect();
  }

  private onPhase(session: RemoteSession, phase: SessionPhase, detail = "") {
    if (phase !== "open") {this.markThreadsStale();this.set({placesFresh:false})}
    if (phase === "open") {
      this.set({ connection: "connected", detail: "" });
      void this.resubscribe(session);
      return;
    }
    if (phase === "closed") {
      if (this.pairing) {
        this.pairing.reject(new Error(detail || "Could not reach your Mac."));
        this.pairing = null;
        return;
      }
      if (session.final) return;
      this.set({ connection: "offline", detail });
      this.scheduleReconnect();
      return;
    }
    const connection: ConnectionState = phase === "mac-offline" ? "mac-offline" : phase === "handshaking" ? "handshaking" : "connecting";
    if (this.state.connection !== "revoked") this.set({ connection, detail: "" });
  }

  /**
   * iOS can drop a socket while the app is suspended without telling it, and
   * the Mac can stop answering a session that still looks open. On return,
   * ping the relay and ask the Mac for the sidebar; a Mac that does not answer
   * gets a new connection.
   */
  private async checkConnection(session: RemoteSession) {
    session.checkRelay();
    if (session.phase !== "open") return;
    try {
      const { places } = await session.request<{ places: Place[] | null }>("places.subscribe", {}, FOREGROUND_CHECK_MS);
      if (places && this.session === session) this.setPlaces(places);
    } catch {
      if (this.session === session && session.phase === "open") session.close("Your Mac did not answer.");
    }
  }

  /** Threads stop being current when their updates stop: the connection dropped or the Mac started a new session. */
  private markThreadsStale() {
    for (const [key, entry] of this.threads) if (entry.fresh) this.threads.set(key, { ...entry, fresh: false });
  }

  private scheduleReconnect() {
    if (!this.active || this.reconnectTimer || !this.state.host) return;
    const delay = RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private async resubscribe(session: RemoteSession) {
    try {
      await session.request("hello");
      const { places } = await session.request<{ places: Place[] | null }>("places.subscribe");
      if (this.session !== session) return;
      if (places) this.setPlaces(places);
      await Promise.all([...this.threadRefs.keys()].map((key) => session.request("thread.subscribe", { key })));
    } catch {
      // A dropped connection reconnects and resubscribes.
    }
  }

  private setPlaces(places: Place[]) {
    this.set({ places, placesFresh:true,syncedAt:Date.now() });
    this.scheduleCache("syncedAt",this.state.syncedAt);
    this.scheduleCache("places", places);
  }

  private scheduleCache(name: string, value: unknown) {
    const host = this.state.host;
    if (!host) return;
    const existing = this.cacheTimers.get(name);
    if (existing) clearTimeout(existing);
    this.cacheTimers.set(name, setTimeout(() => {
      this.cacheTimers.delete(name);
      void writeCache(host.id, name, value);
    }, CACHE_WRITE_MS));
  }

  private onEvent(event: any) {
    if (event?.event === "catalog" && event.catalog) {
      this.set({ catalog: event.catalog });
      this.scheduleCache("catalog", event.catalog);
      return;
    }
    if (event?.event === "places" && Array.isArray(event.places)) {
      this.setPlaces(event.places);
      return;
    }
    if (event?.event !== "thread" || typeof event.key !== "string") return;
    const current = this.threads.get(event.key);
    let next: ThreadEntry;
    if (event.missing) next = { thread: current?.thread || null, missing: true, fresh: false };
    else if (event.snapshot) next = { thread: event.snapshot, missing: false, fresh: true };
    else if (event.patch && current?.thread) next = { thread: applyThreadPatch(current.thread, event.patch), missing: false, fresh: current.fresh };
    else return;
    this.notifyArrivals(current?.thread || null, next.thread);
    this.threads.set(event.key, next);
    this.emit();
    if (next.thread) this.scheduleCache(`thread.${event.key}`, next.thread);
  }

  /** A light tap when an open chat finishes or starts waiting on you. */
  private notifyArrivals(previous: Thread | null, next: Thread | null) {
    if (!previous || !next || Platform.OS === "web" || !this.state.haptics) return;
    if (previous.status !== next.status) {
      if (next.status === "approval" || next.status === "input") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      else if (previous.status === "working" && next.status === "idle") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
  }

  retain(key: string) {
    if (parseRemoteThreadKey(key)?.threadId === NEW_THREAD_ID) return () => {};
    const count = this.threadRefs.get(key) || 0;
    this.threadRefs.set(key, count + 1);
    if (count === 0) {
      // What is here came from the cache or an earlier subscription; the Mac sends a snapshot for this one.
      const held = this.threads.get(key);
      if (held?.fresh) this.threads.set(key, { ...held, fresh: false });
      if (!held && this.state.host) {
        void readCache<Thread>(this.state.host.id, `thread.${key}`).then((thread) => {
          if (thread && !this.threads.has(key)) {
            this.threads.set(key, { thread, missing: false, fresh: false });
            this.emit();
          }
        });
      }
      if (this.session?.phase === "open") void this.session.request("thread.subscribe", { key }).catch(() => {});
    }
    return () => {
      const remaining = (this.threadRefs.get(key) || 1) - 1;
      if (remaining > 0) {
        this.threadRefs.set(key, remaining);
        return;
      }
      this.threadRefs.delete(key);
      // Updates stop here, so this copy is only as good as a cached one.
      const left = this.threads.get(key);
      if (left?.fresh) this.threads.set(key, { ...left, fresh: false });
      if (this.session?.phase === "open") void this.session.request("thread.unsubscribe", { key }).catch(() => {});
    };
  }

  private request<T = any>(method: string, params: object) {
    if (!this.session || this.session.phase !== "open") {
      return Promise.reject(new Error(this.state.connection === "mac-offline" ? "Your Mac is offline. Open Outpost on it to continue." : "Connecting to your Mac…"));
    }
    return this.session.request<T>(method, params);
  }

  async clearHistory() {
    const host=this.state.host;
    if(!host) return;
    for(const timer of this.cacheTimers.values()) clearTimeout(timer);
    this.cacheTimers.clear();
    this.threads.clear();
    this.images=createImageLoader<RemoteImage>();
    this.set({places:null,syncedAt:0,cacheEpoch:(this.state.cacheEpoch??0)+1});
    await clearHistory(host.id);
    this.retry();
  }

  mobile<T=any>(method:string, params:object={}) { return this.request<T>(method,params) }

  async sendMessage(key: string, text: string, modifier = false, photo?:string, lineage?:string) {
    if(photo && !this.state.catalog?.mobileTools) throw new Error("Update Outpost on your Mac to send photos.");
    const clientMessageId = base64UrlEncode(phoneCrypto.randomBytes(12));
    const target = parseRemoteThreadKey(key);
    const draft = target?.threadId === NEW_THREAD_ID ? this.state.draftModels[target.placeId] || {} : {};
    const result = await this.request<{ key: string; queued?: boolean; steered?: boolean }>("message.send", { key, text, clientMessageId, modifier, photo, lineage, ...draft });
    if (target?.threadId === NEW_THREAD_ID) {
      // The key now holds a chat that did not exist a moment ago. Whatever it held before is another chat.
      if (result?.key) this.resetThread(result.key);
      if (Object.keys(draft).length) {
        const { [target.placeId]: _sent, ...rest } = this.state.draftModels;
        this.set({ draftModels: rest });
      }
    }
    return result;
  }

  /** Forgets what a key held and asks the Mac for what it holds now. */
  private resetThread(key: string) {
    this.threads.set(key, { thread: null, missing: false, fresh: false });
    this.emit();
    // An open screen is already subscribed, so the Mac would send a patch against the old chat. Subscribing again gets a snapshot.
    if (this.threadRefs.has(key) && this.session?.phase === "open") void this.session.request("thread.subscribe", { key }).catch(() => {});
  }

  /**
   * Shows a chat at the key it moved to before the Mac's snapshot arrives, so
   * following a move does not blank the screen. The copy is not fresh.
   */
  carryThread(fromKey: string, toKey: string, lineage: string) {
    const from = this.threads.get(fromKey)?.thread;
    const to = this.threads.get(toKey);
    if (!from || fromKey === toKey || (lineage && from.lineage !== lineage) || to?.fresh || to?.thread?.lineage === from.lineage) return;
    this.threads.set(toKey, { thread: { ...from, key: toKey }, missing: false, fresh: false });
    this.emit();
  }

  /** The sidebar's press-and-hold menu, with the outcomes of the desktop's right-click menu. */
  renameThread(key: string, name: string) {
    return this.request<{ key: string }>("thread.rename", { key, name });
  }

  pinThread(key: string, pinned: boolean) {
    return this.request<{ key: string }>("thread.pin", { key, pinned });
  }

  markThreadUnread(key: string, unread: boolean) {
    return this.request<{ key: string }>("thread.unread", { key, unread });
  }

  closeThread(key: string) {
    return this.request<{ key: string }>("thread.close", { key });
  }

  /** Brings a snoozed chat back, as opening one does on the desktop. */
  wakeThread(key: string) {
    return this.request<{ key: string }>("thread.wake", { key });
  }

  moveThread(key: string, placeId: string) {
    return this.request<{ key: string }>("thread.move", { key, placeId });
  }

  /**
   * Moves a chat between the Mac and the cloud, or sets where a folder's new
   * chats start. `confirm` lists files that would be deleted: ask, then send
   * again with `discard`. `moving` means the Mac is still copying files.
   */
  setRunPlace(key: string, cloud: boolean, { lineage = "", discard = false } = {}) {
    return this.request<{ key: string; moving?: boolean; confirm?: { files: string[]; count: number; problem: string } }>("thread.runOn", { key, cloud, discard, lineage });
  }

  private savePrefs() {
    void AsyncStorage.setItem(PREFS_KEY, JSON.stringify({ placeId: this.state.placeId, haptics: this.state.haptics })).catch(() => {});
  }

  /** The sidebar's place, as the desktop picker: Agent or a folder. */
  setPlace(placeId: string) {
    if (placeId === this.state.placeId) return;
    this.set({ placeId });
    this.savePrefs();
  }

  setHaptics(enabled: boolean) {
    this.set({ haptics: enabled });
    this.savePrefs();
  }

  /** Changes a thread's model or effort. A new chat keeps the choice until its first message. */
  async setModel(key: string, choice: ModelSettings) {
    const target = parseRemoteThreadKey(key);
    if (!target) return;
    if (target.threadId === NEW_THREAD_ID) {
      const current = this.state.draftModels[target.placeId] || {};
      this.set({ draftModels: { ...this.state.draftModels, [target.placeId]: { ...current, ...choice } } });
      return;
    }
    const entry = this.threads.get(key);
    const current = entry?.thread?.model;
    if (entry?.thread && current) {
      // Show the choice right away; the desktop's next patch confirms it.
      const providerId = choice.providerId || current.providerId;
      const model = choice.model || current.model;
      const label = this.state.catalog?.groups.find((group) => group.id === providerId)?.models.find((option) => option.value === model)?.label || model;
      this.threads.set(key, { ...entry, thread: { ...entry.thread, model: { providerId, model, label, effort: choice.effort || current.effort, speed: choice.speed || current.speed } } });
      this.emit();
    }
    await this.request("thread.settings", { key, ...choice });
  }

  /** Sets how the Mac approves actions. Mac-wide, like the desktop composer's picker. */
  async setToolMode(mode: ToolMode) {
    const catalog = this.state.catalog;
    if (!catalog) return;
    const previous = catalog.toolMode;
    this.set({ catalog: { ...catalog, toolMode: mode } });
    try {
      await this.request("permissions.set", { mode });
    } catch (failure) {
      if (this.state.catalog?.toolMode === mode) this.set({ catalog: { ...this.state.catalog, toolMode: previous } });
      throw failure;
    }
  }

  private images = createImageLoader<RemoteImage>();

  /** An image a thread's reply shows, fetched from the Mac and kept for this session. */
  threadImage(key: string, src: string) {
    return this.images.load(`${this.state.host?.id || ""}\n${key}\n${src}`, () => this.request<RemoteImage>("thread.image", { key, src }));
  }

  /** A folder's git status, read live from the Mac. */
  codeStatus(placeId: string) {
    return this.request<GitStatus>("code.status", { placeId });
  }

  codeDiff(placeId: string, file: string, untracked: boolean) {
    return this.request<GitDiff>(this.state.catalog?.mobileTools?"code.review":"code.diff", { placeId, file, untracked });
  }

  /** The commands the desktop's Run picker offers for a folder. */
  async codeCommands(placeId: string) {
    const result = await this.request<{ groups: RunGroup[] }>("code.commands", { placeId });
    return result.groups || [];
  }


  codeGit(placeId: string, action: "commit" | "commit-push", message: string, review: GitReview | null) {
    // Never retry a rejected file selection as a commit of the whole folder.
    if (!this.state.catalog || Boolean(this.state.catalog.mobileTools) !== Boolean(review)) {
      throw new Error("Your Mac connection changed. Reopen the Git menu.");
    }
    const params = { placeId, action, message };
    return this.request<{ committed: { hash: string; message: string } | null; pushedTo: string }>(
      review ? "code.reviewed" : "code.git", review ? { ...params, review } : params,
    );
  }

  /** Runs a Run picker command in a Terminal tab on the Mac. */
  runCode(placeId: string, commandId: string) {
    return this.request<{ started: boolean }>("code.run", { placeId, commandId });
  }

  /** Opens a queued message for editing: holds it back from sending and reads its full text. Renew while the editor is open. */
  holdQueued(key: string, messageId: string) {
    return this.request<{ text: string }>("queue.hold", { key, messageId });
  }

  releaseQueued(key: string, messageId: string) {
    return this.request("queue.hold", { key, messageId, release: true });
  }

  /** Empty text removes the message, as on the desktop. */
  editQueued(key: string, messageId: string, text: string) {
    return this.request<{ key: string }>("queue.edit", { key, messageId, text });
  }

  removeQueued(key: string, messageId: string) {
    return this.request<{ key: string }>("queue.remove", { key, messageId });
  }

  clearQueued(key: string) {
    return this.request<{ key: string }>("queue.clear", { key });
  }

  moveQueuedToFront(key: string, messageId: string) {
    return this.request<{ key: string }>("queue.front", { key, messageId });
  }

  /** Steers the working run with a queued message, or sends it now when nothing is working. */
  sendQueued(key: string, messageId: string) {
    return this.request<{ key: string }>("queue.send", { key, messageId });
  }

  stop(key: string) {
    return this.request<{ stopped: boolean }>("run.stop", { key });
  }

  answer(key: string, messageId: string, answer: { choiceIndex?: number; text?: string; dismiss?: boolean }) {
    return this.request<{ key: string }>("prompt.answer", { key, messageId, ...answer });
  }

  async loadOlder(key: string) {
    const entry = this.threads.get(key);
    const first = entry?.thread?.messages[0];
    if (!entry?.thread || !first || !entry.thread.hasOlder) return;
    const result = await this.request<{ messages: Thread["messages"]; hasOlder: boolean }>("thread.older", { key, before: first.id });
    const latest = this.threads.get(key);
    if (!latest?.thread) return;
    const known = new Set(latest.thread.messages.map((message) => message.id));
    this.threads.set(key, { ...latest, thread: { ...latest.thread, hasOlder: result.hasOlder, messages: [...result.messages.filter((message) => !known.has(message.id)), ...latest.thread.messages] } });
    this.emit();
  }

  /** Pairs with the Mac in a scanned QR code and makes it the active Mac. */
  async pair(link: string) {
    const pairing = decodePairingLink(link);
    const keys = phoneCrypto.generateKeyPair();
    const pending: HostRecord = {
      id: pairing.hostId,
      name: pairing.name || "Mac",
      relayUrl: pairing.relayUrl,
      hostKey: pairing.hostKeyText,
      phonePrivateKey: base64UrlEncode(keys.privateKey),
      phonePublicKey: base64UrlEncode(keys.publicKey),
      deviceId: "",
      pairedAt: new Date().toISOString(),
    };
    const previous = this.state.host;
    this.threads.clear();
    this.set({ host: pending, places: null, syncedAt:0,catalog:null, connection: "connecting", detail: "" });
    try {
      const paired = await new Promise<HostRecord>((resolve, reject) => {
        this.pairing = { resolve, reject };
        this.connect(pairing.code);
      });
      await saveHost(paired);
      await saveActiveHostId(paired.id);
      this.set({ host: paired, hosts: [...this.state.hosts.filter((host) => host.id !== paired.id), paired] });
      return paired;
    } catch (error) {
      this.session?.close();
      this.session = null;
      this.set({ host: previous, connection: previous ? "connecting" : "unpaired" });
      if (previous) this.connect();
      throw error;
    }
  }

  async forget(hostId: string) {
    if(this.state.host?.id===hostId){
      for(const timer of this.cacheTimers.values()) clearTimeout(timer);
      this.cacheTimers.clear();
      await this.request("phone.register", {remove:true}).catch(()=>{});
    }
    await removeHost(hostId);
    const hosts = this.state.hosts.filter((host) => host.id !== hostId);
    if (this.state.host?.id === hostId) {
      this.session?.close();
      this.session = null;
      this.threads.clear();
      const next = hosts[0] || null;
      await saveActiveHostId(next?.id || "");
      this.set({ hosts, host: next, places: null, syncedAt:0,catalog:null, connection: next ? "connecting" : "unpaired", detail: "" });
      if (next) this.connect();
    } else {
      this.set({ hosts });
    }
  }

  async switchHost(hostId: string) {
    const host = this.state.hosts.find((candidate) => candidate.id === hostId);
    if (!host || host.id === this.state.host?.id) return;
    await saveActiveHostId(host.id);
    this.threads.clear();
    this.set({ host, syncedAt:0, catalog:null, places: await readCache<Place[]>(host.id, "places"), connection: "connecting", detail: "" });
    this.connect();
  }

  async updateHostAddress(hostId: string, address: string) {
    const clean = String(address || "").trim().replace(/\/+$/, "");
    if (!/^wss?:\/\//i.test(clean)) throw new Error("Address must start with ws:// or wss://");
    const target = this.state.hosts.find((candidate) => candidate.id === hostId);
    if (!target) return;
    const updated: HostRecord = { ...target, relayUrl: clean };
    await saveHost(updated);
    const hosts = this.state.hosts.map((item) => (item.id === hostId ? updated : item));
    if (this.state.host?.id === hostId) {
      this.reconnectAttempt = 0;
      this.set({ host: updated, hosts, connection: "connecting", detail: "" });
      this.connect();
    } else {
      this.set({ hosts });
    }
  }

  retry() {
    this.reconnectAttempt = 0;
    if (this.state.connection === "revoked") return;
    this.connect();
  }
}

export const outpost = new OutpostClient();

// Snapshots are immutable and replaced on change, so React (and its compiler) sees every update.
export function useOutpost() {
  return useSyncExternalStore(outpost.subscribe, () => outpost.snapshot);
}

/** Subscribes to one thread while the calling screen is mounted. */
export function useThread(key: string) {
  useEffect(() => outpost.retain(key), [key]);
  return useSyncExternalStore(outpost.subscribe, () => outpost.thread(key));
}

/**
 * The model and effort a thread shows: its own, the new-chat pick, or the
 * place default. Pure over the snapshot so React's compiler tracks it.
 */
export function resolveModelChoice(state: ClientState, thread: Thread | null, key: string): ModelChoice | null {
  const target = parseRemoteThreadKey(key);
  if (!target) return null;
  if (target.threadId !== NEW_THREAD_ID) return thread?.model || null;
  const catalog = state.catalog;
  const place = state.places?.find((candidate) => candidate.id === target.placeId);
  const fallback = place?.kind === "folder" ? catalog?.defaults.folder : catalog?.defaults.agent;
  const draft = state.draftModels[target.placeId] || {};
  const providerId = draft.providerId || fallback?.providerId || "";
  const model = draft.model || fallback?.model || "";
  if (!model) return null;
  const label = catalog?.groups.find((group) => group.id === providerId)?.models.find((option) => option.value === model)?.label || model;
  return { providerId, model, label, effort: draft.effort || catalog?.defaults.effort || "medium", speed: draft.speed || catalog?.defaults.speed || "standard" };
}

export type { ClientState };

export function newThreadKey(placeId: string) {
  return remoteThreadKey(placeId, NEW_THREAD_ID);
}

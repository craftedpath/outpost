import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Composer } from "@/components/Composer";
import { GitPill, useCodeStatus } from "@/components/GitPill";
import { connectionLabel } from "@/components/ConnectionPill";
import { AgentIcon } from "@/components/AgentIcon";
import { ArrowDown, FolderOpen, NotePencil, WifiSlash } from "@/components/icons";
import { ExpandWorkForQa, MessageView } from "@/components/Messages";
import { ReplyContext } from "@/components/ReplyButtons";
import { replyTurn } from "@/lib/chatBlocks";
import { MessageQueue } from "@/components/MessageQueue";
import { ThreadImageKey, ThreadImageViewer } from "@/components/ThreadImages";
import { TopBar } from "@/components/TopBar";
import { DomeMark } from "@/components/DomeMark";
import { outpost, resolveModelChoice, useOutpost, useThread } from "@/lib/client";
import { NEW_THREAD_ID, parseRemoteThreadKey } from "@/lib/protocol";
import { composerSendActions, sendLandsInQueue } from "@/lib/queue";
import { resolveRunPlace } from "@/lib/runPlace";
import { resolveOpenThread } from "@/lib/threadLineage";
import { transcriptMessages, undeliveredSends, type PendingSend } from "@/lib/transcript";
import type { Message } from "@/lib/types";
import { colors, fonts, radius, type } from "@/theme";

/** Within this many points of the newest message, the chat follows new messages. */
const FOLLOW_DISTANCE = 80;
/** Scrolled up past this, a button offers the way back down. */
const JUMP_DISTANCE = 320;

function HeaderTitle({ title, place, working }: { title: string; place: string; working: boolean }) {
  return (
    <View style={styles.headerTitle}>
      <Text style={styles.headerTitleText} numberOfLines={1}>{title}</Text>
      <View style={styles.headerSubtitleRow}>
        {working && <DomeMark size={16} working />}
        <Text style={styles.headerSubtitle} numberOfLines={1}>{place}</Text>
      </View>
    </View>
  );
}

export default function ThreadScreen() {
  const { key: rawKey, lineage: rawLineage, expand } = useLocalSearchParams<{ key: string; lineage?: string; expand?: string }>();
  const key = String(rawKey || "");
  // The chat this screen is on. A key can come to hold another chat; the lineage cannot.
  const expected = String(rawLineage || "");
  const parsed = parseRemoteThreadKey(key);
  const isNew = parsed?.threadId === NEW_THREAD_ID;
  const state = useOutpost();
  const navigation = useNavigation();
  const entry = useThread(key);
  const open = resolveOpenThread({ key, expected, entry, places: state.places });
  const { thread, gone } = open;
  const insets = useSafeAreaInsets();
  const [pending, setPending] = useState<PendingSend[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState("");

  const place = state.places?.find((candidate) => candidate.id === parsed?.placeId);
  const placeName = thread?.placeName || place?.name || "Outpost";
  const connected = state.connection === "connected";
  const folderId = place?.kind === "folder" || thread?.placeKind === "folder" ? parsed?.placeId || "" : "";
  const gitStatus = useCodeStatus(folderId, connected);

  /** Points this screen at the key its chat moved to. Its own route, so it works while another screen has focus. */
  function followTo(nextKey: string) {
    outpost.carryThread(key, nextKey, expected);
    navigation.setParams({ key: nextKey } as never);
  }

  // The Mac gives a chat a new key when it parks, reopens or moves it. Follow the chat, and remember which chat this is.
  useEffect(() => {
    if (open.moveTo) {
      outpost.carryThread(key, open.moveTo, expected);
      navigation.setParams({ key: open.moveTo } as never);
    } else if (open.lineage !== expected) {
      navigation.setParams({ lineage: open.lineage } as never);
    }
  }, [open.moveTo, open.lineage, expected, key, navigation]);

  useEffect(() => setError(""), [key]);

  const messages = useMemo(() => transcriptMessages(thread?.messages || []), [thread?.messages]);
  const undelivered = useMemo(() => undeliveredSends(pending, messages), [pending, messages]);
  const items = useMemo(() => {
    const rows: (Message | { id: string; kind: "pending"; text: string })[] = [...messages];
    for (const send of undelivered) rows.push({ id: send.id, kind: "pending", text: send.text });
    return rows.reverse();
  }, [messages, undelivered]);

  const list = useRef<FlatList>(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  // The screen is reused from chat to chat, and each one opens at its latest message.
  useEffect(() => setScrolledUp(false), [key]);
  const toLatest = () => list.current?.scrollToOffset({ offset: 0, animated: true });

  const dropPending = (id: string) => setPending((current) => current.filter((item) => item.id !== id));

  async function send(text: string, modifier: boolean, photo?:string) {
    setError("");
    const pendingId = `pending-${Date.now()}`;
    // A queued or steered message shows up in the queue card or the thread as soon as the Mac takes it.
    if (!sendLandsInQueue(thread)) {
      const known = messages.flatMap((message) => (message.kind === "user" ? [message.id] : []));
      setPending((current) => [...current, { id: pendingId, text, known }]);
      toLatest();
    }
    try {
      const result = await outpost.sendMessage(key, text, modifier,photo,open.lineage);
      if (result.key && result.key !== key) followTo(result.key);
      // The bubble leaves when the message arrives. This only clears one the Mac took but never showed.
      setTimeout(() => dropPending(pendingId), 5_000);
    } catch (failure) {
      dropPending(pendingId);
      setError(failure instanceof Error ? failure.message : "Could not send.");
      throw failure;
    }
  }

  const turn = useMemo(() => replyTurn(thread && { ...thread, messages }), [thread, messages]);
  const sendingReply = useRef(false);
  const canReply = connected && entry.fresh && !gone && !open.moveTo && !turn.waiting && !undelivered.length;
  async function reply(text: string) {
    if (!canReply || sendingReply.current) return;
    sendingReply.current = true;
    try {
      await send(text, false);
    } catch {
      // send already shows the error. Keep the choices available for a retry.
    } finally {
      sendingReply.current = false;
    }
  }

  async function stop() {
    setError("");
    try {
      await outpost.stop(key);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not stop.");
    }
  }

  async function answer(messageId: string, value: { choiceIndex?: number; text?: string; dismiss?: boolean }) {
    if(!entry.fresh||!connected)throw new Error("Wait for this chat to reconnect.");
    const result = await outpost.answer(key, messageId, value);
    if (result?.key && result.key !== key) followTo(result.key);
  }

  async function loadOlder() {
    if (loadingOlder) return;
    setLoadingOlder(true);
    try {
      await outpost.loadOlder(key);
    } catch {
      // Paging is best effort; the button stays for another try.
    } finally {
      setLoadingOlder(false);
    }
  }

  const title = isNew ? "New chat" : thread?.title || "Chat";
  const model = resolveModelChoice(state, thread, key);

  function newChat() {
    if (parsed) outpost.setPlace(parsed.placeId);
    router.navigate("/");
  }
  const { primary: sendAction, alternate: alternateAction } = composerSendActions(thread, state.catalog?.workingSend);
  const locked = Boolean(thread?.queue?.locked);
  const placeholder = !connected ? connectionLabel(state.connection) : gone ? "This chat was closed on your Mac" : isNew ? `Ask Outpost in ${placeName}` : locked ? "Waiting for your response" : sendAction === "steer" ? "Steer this run, or stop" : thread?.running ? "Queue a message, or stop" : "Message Outpost";
  const PlaceIcon = place?.kind === "folder" || thread?.placeKind === "folder" ? FolderOpen : AgentIcon;

  return (
    <View style={styles.screen}>
      {/* The desktop's conversation header is solid, so the transcript never shows through it. */}
      <TopBar right={{ icon: NotePencil, label: "New chat", onPress: newChat }} accessory={folderId ? <GitPill placeId={folderId} status={gitStatus} /> : null}>
        <HeaderTitle title={title} place={placeName} working={Boolean(thread?.running)} />
      </TopBar>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {gone && !thread ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>This chat is gone</Text>
            <Text style={styles.emptyBody}>It was archived or deleted on your Mac.</Text>
          </View>
        ) : isNew && !items.length ? (
          <Animated.View entering={FadeIn.duration(400)} style={styles.empty}>
            <DomeMark size={56} working />
            <Text style={styles.emptyTitle}>What should Outpost do?</Text>
            <View style={styles.placeChip}>
              <PlaceIcon size={14} color={colors.muted} />
              <Text style={styles.placeChipText}>{placeName}</Text>
            </View>
          </Animated.View>
        ) : !thread && !isNew ? (
          <View style={styles.empty}><ActivityIndicator color={colors.muted} /></View>
        ) : (
          <ThreadImageViewer threadKey={key}>
          <View style={styles.flex}>
          <FlatList
            ref={list}
            // One list per chat, so a chat opens at its newest message instead of where the last one was scrolled.
            key={open.lineage || key}
            inverted
            data={items}
            keyExtractor={(item) => item.id}
            renderItem={({ item, index }) => (
              <View style={styles.item}>
                {item.kind === "pending" ? (
                  <Animated.View entering={FadeInDown.duration(200)} style={styles.pendingRow}>
                    <View style={styles.pendingBubble}><Text style={styles.pendingText}>{item.text}</Text></View>
                  </Animated.View>
                ) : (
                  <ThreadImageKey.Provider value={key}>
                    <ExpandWorkForQa.Provider value={__DEV__ && expand === "1"}>
                      <ReplyContext.Provider value={items.length - 1 - index < turn.start ? undefined : canReply ? reply : null}>
                        <MessageView message={item} onAnswer={(value) => answer(item.id, value)} />
                      </ReplyContext.Provider>
                    </ExpandWorkForQa.Provider>
                  </ThreadImageKey.Provider>
                )}
              </View>
            )}
            contentContainerStyle={styles.list}
            keyboardDismissMode="interactive"
            keyboardShouldPersistTaps="handled"
            maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: FOLLOW_DISTANCE }}
            onScroll={(event) => setScrolledUp(event.nativeEvent.contentOffset.y > JUMP_DISTANCE)}
            scrollEventThrottle={32}
            ListFooterComponent={
              thread?.hasOlder ? (
                <Pressable onPress={loadOlder} style={styles.older} hitSlop={8}>
                  {loadingOlder ? <ActivityIndicator color={colors.muted} size="small" /> : <Text style={styles.olderText}>Load earlier messages</Text>}
                </Pressable>
              ) : null
            }
          />
          {scrolledUp ? (
            <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={styles.latest}>
              <Pressable onPress={toLatest} style={({ pressed }) => [styles.latestButton, pressed && styles.latestPressed]} hitSlop={6} accessibilityRole="button" accessibilityLabel="Go to the latest message">
                <ArrowDown size={18} color={colors.ink} />
              </Pressable>
            </Animated.View>
          ) : null}
          </View>
          </ThreadImageViewer>
        )}
        <View style={[styles.composerArea, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          {(state.connection === "mac-offline" || state.connection === "revoked") && (
            <Animated.View entering={FadeIn} style={styles.offline}>
              <WifiSlash size={14} color={colors.muted} />
              <Text style={styles.offlineText}>{state.connection === "revoked" ? "This phone is no longer paired." : `${state.host?.name || "Your Mac"} is offline.`}</Text>
            </Animated.View>
          )}
          {thread?.queued.length ? <MessageQueue thread={thread} threadKey={key} disabled={!connected} onError={setError} onThreadMoved={followTo} /> : null}
          {error ? <Text style={styles.error}>{error}</Text> : null}
          <Composer key={state.host?.id+(open.lineage||key)+state.cacheEpoch} draftId={open.lineage||key}
            placeholder={placeholder}
            disabled={!connected || gone || (!isNew && !entry.fresh)}
            running={Boolean(thread?.running)}
            locked={locked}
            sendAction={sendAction}
            alternateAction={alternateAction}
            autoFocus={isNew}
            model={model}
            catalog={state.catalog}
            runPlace={resolveRunPlace(state, thread, key)}
            lineage={open.lineage}
            threadKey={key}
            onSend={send}
            onStop={stop}
          />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface0 },
  flex: { flex: 1 },
  // The list is inverted: paddingTop is the space above the composer.
  list: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16, gap: 18 },
  item: {},
  headerTitle: { alignItems: "center", maxWidth: "100%" },
  headerTitleText: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.title },
  headerSubtitleRow: { flexDirection: "row", alignItems: "center", gap: 5 },
  headerSubtitle: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption },
  empty: { flex: 1, alignItems: "center", justifyContent: "center", gap: 14, paddingHorizontal: 32 },
  emptyTitle: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.heading, textAlign: "center" },
  emptyBody: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.body, textAlign: "center" },
  placeChip: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surface1 },
  placeChipText: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
  pendingRow: { alignItems: "flex-end" },
  pendingBubble: { maxWidth: "86%", paddingHorizontal: 16, paddingVertical: 11, borderRadius: radius.md, borderBottomRightRadius: 6, backgroundColor: colors.inverse, opacity: 0.6 },
  pendingText: { color: colors.onInverse, fontFamily: fonts.regular, fontSize: type.reading, lineHeight: 25 },
  latest: { position: "absolute", bottom: 10, alignSelf: "center" },
  latestButton: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.line, backgroundColor: colors.popup },
  latestPressed: { backgroundColor: colors.surface3 },
  older: { alignSelf: "center", paddingVertical: 10, paddingHorizontal: 16 },
  olderText: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
  composerArea: { gap: 8, paddingTop: 6 },
  offline: { flexDirection: "row", alignItems: "center", alignSelf: "center", gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surface1 },
  offlineText: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.caption },
  error: { color: colors.danger, fontFamily: fonts.regular, fontSize: type.caption, textAlign: "center", paddingHorizontal: 20 },
});

import * as Haptics from "expo-haptics";
import type { DrawerContentComponentProps } from "expo-router/drawer";
import { router } from "expo-router";
import { CommonActions } from "expo-router/react-navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View, type StyleProp, type TextStyle } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { newThreadKey, outpost, useOutpost } from "@/lib/client";
import { elapsed, snoozeLabel } from "@/lib/format";
import { isSnoozed, openThreadCountLabel, placeSections, placeThreads, threadState, type PlacedThread, type PlaceSummary } from "@/lib/places";
import { parseRemoteThreadKey } from "@/lib/protocol";
import type { Place, ThreadSummary } from "@/lib/types";
import { colors, fonts, radius, type } from "@/theme";
import { connectionLabel } from "./ConnectionPill";
import { AgentIcon } from "./AgentIcon";
import { ArrowCounterClockwise, CaretDown, CaretRight, CaretUpDown, Clock, Cloud, Folder, FolderOpen, MagnifyingGlass, NotePencil, PushPin, X } from "./icons";
import { MatrixLoader, SMOOTH_OUT } from "./Motion";
import { ThreadMenu, type ThreadMenuTarget } from "./ThreadMenu";
import { RowShimmer, ThreadStatusMark } from "./ThreadStatusMark";

const NO_THREADS: PlaceSummary = { open: 0, waiting: 0, working: 0, lastActivityAt: 0 };

/** The place the sidebar shows: the saved one, or Agent. */
export function currentPlace(places: Place[] | null, placeId: string) {
  return places?.find((place) => place.id === placeId) || places?.find((place) => place.kind === "agent") || places?.[0] || null;
}

function initials(name: string) {
  return name.replace(/[’']s\b/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase()).join("") || "M";
}

/** Running threads and the count waiting on you: a question, an approval, or an unread result. */
function PlaceMarks({ working, waiting, scope = "" }: { working: number; waiting: number; scope?: string }) {
  if (!working && !waiting) return null;
  return (
    <View style={styles.marks} accessible accessibilityLabel={[working ? `${working} working${scope}` : "", waiting ? `${waiting} waiting on you${scope}` : ""].filter(Boolean).join(", ")}>
      {working > 0 && <MatrixLoader dot={2} gap={1.5} />}
      {waiting > 0 && <Text style={styles.waitingCount}>{waiting}</Text>}
    </View>
  );
}

/** A place's name with its open thread count right after it, small and quiet: outpost (4). */
function PlaceName({ place, open, style }: { place: Place; open: number; style: StyleProp<TextStyle> }) {
  const count = openThreadCountLabel(open);
  return (
    <Text style={style} numberOfLines={1} accessibilityLabel={`${place.kind === "agent" ? "Agent" : place.name}${open ? `, ${open} open ${open === 1 ? "thread" : "threads"}` : ""}`}>
      {place.kind === "agent" ? "Agent" : place.name}
      {count ? <Text style={styles.openCount}>  {count}</Text> : null}
    </Text>
  );
}

function PlaceRow({ place, summary, onPress, selected = false, inset = false }: { place: Place; summary: PlaceSummary; onPress: () => void; selected?: boolean; inset?: boolean }) {
  const PlaceIcon = place.kind === "agent" ? AgentIcon : selected ? FolderOpen : Folder;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.rail, inset && styles.inset, (pressed || selected) && styles.railActive]}>
      <PlaceIcon size={18} color={colors.muted} />
      <PlaceName place={place} open={summary.open} style={[styles.railLabel, selected && styles.railLabelActive]} />
      <PlaceMarks working={summary.working} waiting={summary.waiting} />
    </Pressable>
  );
}

/** A thread's title with a small cloud right after it when its agent runs on a cloud machine. The title gives way first. */
function ThreadTitle({ title, cloud, style, fill = true, accessibilityLabel }: { title: string; cloud?: boolean; style: StyleProp<TextStyle>; fill?: boolean; accessibilityLabel?: string }) {
  return (
    <View style={[styles.titleLine, fill && styles.titleFill]}>
      <Text style={[style, styles.titleText]} numberOfLines={1} accessibilityLabel={`${accessibilityLabel || title}${cloud ? ", in the cloud" : ""}`}>{title}</Text>
      {cloud && <Cloud size={14} color={colors.quiet} style={styles.titleCloud} />}
    </View>
  );
}

function ThreadRow({ thread, selected, onPress, onMenu, place }: { thread: ThreadSummary; selected: boolean; onPress: () => void; onMenu?: (anchorY: number) => void; place?: string }) {
  const state = threadState(thread);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onMenu ? (event) => onMenu(event.nativeEvent.pageY) : undefined}
      delayLongPress={350}
      accessibilityHint={onMenu ? "Press and hold for more options" : undefined}
      style={({ pressed }) => [styles.thread, (pressed || selected) && styles.railActive]}
    >
      <ThreadTitle title={`${place ? `${place} · ` : ""}${thread.title}`} cloud={thread.cloud} style={[styles.threadTitle, (selected || !!state) && styles.railLabelActive, thread.unread && styles.threadUnread]} accessibilityLabel={`${thread.unread ? "Unread, " : ""}${place ? `${place}, ` : ""}${thread.title}`} />
      <ThreadStatusMark state={state} background={selected ? colors.surface2 : colors.shellFrame} />
      {thread.pinned && <PushPin size={14} color={colors.muted} weight="fill" />}
    </Pressable>
  );
}

function RunTime({ startedAt }: { startedAt?: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!startedAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);
  return <Text style={styles.shelfTime}><Text style={styles.shelfDot}>{"· "}</Text>{startedAt ? elapsed(now - startedAt) : "Running"}</Text>;
}

/**
 * A Running or Snoozed row, as on the desktop. The title leads; under it, in
 * gray, sit the folder and the run's elapsed time, or when a snoozed chat comes
 * back. A running row rests on its own fill, which the working shimmer crosses.
 */
function ShelfRow({ row: { place, thread }, asleep = false, selected = false, visible = true, onPress, onMenu }: { row: PlacedThread; asleep?: boolean; selected?: boolean; visible?: boolean; onPress: () => void; onMenu?: (anchorY: number) => void }) {
  const name = place.kind === "agent" ? "Agent" : place.name;
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onMenu ? (event) => onMenu(event.nativeEvent.pageY) : undefined}
      delayLongPress={350}
      accessibilityLabel={`${asleep ? `Unsnooze ${thread.title}, ${name}` : `${thread.title}, ${name}, working`}${thread.cloud ? ", in the cloud" : ""}`}
      accessibilityHint={onMenu ? "Press and hold for more options" : undefined}
      style={({ pressed }) => [styles.shelfRow, !asleep && styles.shelfRunning, (pressed || selected) && styles.railActive]}
    >
      {!asleep && <RowShimmer active={visible} />}
      <View style={styles.shelfText}>
        <ThreadTitle title={thread.title} cloud={thread.cloud} fill={false} style={[styles.shelfTitle, !asleep && styles.railLabelActive]} />
        <View style={styles.shelfMeta}>
          {asleep ? <Clock size={13} color={colors.muted} /> : place.kind === "agent" ? <AgentIcon size={13} color={colors.muted} /> : <Folder size={13} weight="fill" color={place.color || colors.muted} />}
          <Text style={styles.shelfPlace} numberOfLines={1}>{asleep ? snoozeLabel(thread.snoozedUntil) : name}</Text>
          {!asleep && <RunTime startedAt={thread.startedAt} />}
        </View>
      </View>
      {asleep ? <ArrowCounterClockwise size={16} color={colors.muted} /> : <ThreadStatusMark state="working" background={selected ? colors.surface2 : colors.surface1} />}
    </Pressable>
  );
}

function SectionHeading({ label, count, open, onPress }: { label: string; count: number; open: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.heading} hitSlop={4} accessibilityRole="button" accessibilityLabel={`${label}, ${count}`} accessibilityState={{ expanded: open }}>
      <Text style={styles.headingText}>{label}{open ? "" : ` ${count}`}</Text>
      {open ? <CaretDown size={12} color={colors.quiet} weight="bold" /> : <CaretRight size={12} color={colors.quiet} weight="bold" />}
    </Pressable>
  );
}

/** One of the sections at the foot of the sidebar: its name, its count, and a caret that turns as it opens. */
function ShelfSection({ label, count, open, onPress, children }: { label: string; count: number; open: boolean; onPress: () => void; children: ReactNode }) {
  const caret = useAnimatedStyle(() => ({ transform: [{ rotate: withTiming(open ? "90deg" : "0deg", { duration: 200, easing: SMOOTH_OUT }) }] }));
  return (
    <View>
      <Pressable onPress={onPress} style={styles.shelfHeading} accessibilityRole="button" accessibilityLabel={`${label}, ${count}`} accessibilityState={{ expanded: open }}>
        <Text style={styles.shelfLabel}>{label}</Text>
        <Text style={styles.shelfCount}>{count}</Text>
        <Animated.View style={caret}><CaretRight size={13} color={colors.muted} /></Animated.View>
      </Pressable>
      {open && (
        <Animated.View entering={FadeIn.duration(180)} style={styles.shelfRows}>
          {count ? children : <Text style={styles.shelfEmpty}>Nothing {label.toLowerCase()} yet</Text>}
        </Animated.View>
      )}
    </View>
  );
}

/**
 * The drawer, laid out like the desktop sidebar: Search and New chat, the
 * place picker (Agent or a folder), that place's threads and Needs you, then a
 * shelf at the foot with Running and Snoozed from every place and this place's
 * Done. The Mac and its connection sit at the bottom.
 */
export function Sidebar({ navigation, state: navState }: DrawerContentComponentProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const state = useOutpost();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({ done: true });
  const [menu, setMenu] = useState<ThreadMenuTarget | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const route = navState.routes[navState.index];
  const openKey = route?.name === "thread/[key]" ? String((route.params as { key?: string } | undefined)?.key || "") : "";
  const place = currentPlace(state.places, state.placeId);
  // The desktop sidebar's sections and counts, from the same thread list.
  const { summaries, needsYou, running, snoozed, waitingCount, workingCount } = placeSections(state.places, place?.id, now);
  const summaryOf = (candidate: Place) => summaries.get(candidate.id) || NO_THREADS;

  const threads = place ? placeThreads(place, now) : [];
  const done = place?.done || [];
  const doneCount = Math.max(done.length, place?.doneCount || 0);
  // The drawer stays mounted beside the chat; its shimmer only runs while it shows.
  const visible = ((navState as { history?: { type: string }[] }).history || []).some((entry) => entry.type === "drawer");
  const toggle = (section: string) => setCollapsed({ ...collapsed, [section]: !collapsed[section] });
  const isOpenThread = (thread: ThreadSummary) => thread.key === openKey || thread.key === menu?.thread.key;
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return (state.places || []).flatMap((candidate) => candidate.threads
      .filter((thread) => `${thread.title} ${thread.preview}`.toLowerCase().includes(needle))
      .map((thread) => ({ thread, place: candidate }))).slice(0, 40);
  }, [query, state.places]);

  function openThread(thread: ThreadSummary, placeId: string) {
    outpost.setPlace(placeId);
    if (isSnoozed(thread)) void outpost.wakeThread(thread.key).catch(() => undefined);
    // The lineage names the chat on this row. Its key can hold another chat by the time the Mac answers.
    router.navigate({ pathname: "/thread/[key]", params: { key: thread.key, lineage: thread.lineage } });
    navigation.closeDrawer();
  }

  /** A Done row puts its chat back in the thread list and opens it. */
  async function reopenThread(key: string) {
    try {
      await outpost.mobile("thread.reopen", { key });
      router.navigate({ pathname: "/thread/[key]", params: { key, lineage: "" } });
      navigation.closeDrawer();
    } catch (failure) {
      Alert.alert("Could not reopen", failure instanceof Error ? failure.message : undefined);
    }
  }

  /** Press and hold, when the Mac takes the menu's commands. */
  function threadMenu(thread: ThreadSummary, owner: Place) {
    if (!state.catalog?.threadActions) return undefined;
    return (anchorY: number) => {
      if (Platform.OS !== "web" && state.haptics) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setPickerOpen(false);
      setMenu({ thread, place: owner, anchorY });
    };
  }

  function newChat() {
    if (place) outpost.setPlace(place.id);
    router.navigate("/");
    navigation.closeDrawer();
  }

  function choosePlace(placeId: string) {
    outpost.setPlace(placeId);
    setPickerOpen(false);
    // A chat from another place would stay on screen beside the new place's threads. Show that place's new chat instead.
    if (openKey && parseRemoteThreadKey(openKey)?.placeId !== placeId) showHomeBehindSidebar();
  }

  /** Switches the screen beside the open sidebar to the new chat. A plain navigate would close the sidebar. */
  function showHomeBehindSidebar() {
    navigation.dispatch((current) => {
      const index = current.routes.findIndex((candidate) => candidate.name === "index");
      if (index < 0) return CommonActions.reset(current);
      const home = current.routes[index];
      // The drawer entry stays in the history, which is what keeps the sidebar open.
      const entries = (current.history || []) as { type: string; key?: string }[];
      const history = entries.filter((item) => !(item.type === "route" && item.key === home.key));
      const drawerAt = history.findIndex((item) => item.type === "drawer");
      history.splice(drawerAt < 0 ? history.length : drawerAt, 0, { type: "route", key: home.key });
      return CommonActions.reset({ ...current, index, history } as never);
    });
  }

  function endSearch() {
    setQuery("");
    setSearching(false);
  }

  const host = state.host;
  return (
    <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
      <View style={styles.searchRow}>
        {searching ? (
          <View style={[styles.rail, styles.searchField]}>
            <MagnifyingGlass size={18} color={colors.muted} />
            <TextInput value={query} onChangeText={setQuery} placeholder="Search chats" placeholderTextColor={colors.quiet} style={styles.searchInput} autoFocus keyboardAppearance="dark" selectionColor={colors.ink} returnKeyType="search" />
            <Pressable onPress={endSearch} hitSlop={10} accessibilityLabel="Close search"><X size={16} color={colors.muted} /></Pressable>
          </View>
        ) : (
          <Pressable onPress={() => setSearching(true)} style={({ pressed }) => [styles.rail, styles.searchButton, pressed && styles.railActive]} accessibilityLabel="Search">
            <MagnifyingGlass size={18} color={colors.muted} />
            <Text style={styles.railLabel}>Search</Text>
          </Pressable>
        )}
        <Pressable onPress={newChat} style={({ pressed }) => [styles.iconButton, pressed && styles.railActive]} accessibilityLabel="New chat" hitSlop={4}>
          <NotePencil size={20} color={colors.muted} />
        </Pressable>
      </View>

      {query.trim() ? (
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
          {results.length ? results.map(({ thread, place: owner }) => (
            <ThreadRow key={thread.key} thread={thread} place={owner.kind === "agent" ? "Agent" : owner.name} selected={isOpenThread(thread)} onPress={() => openThread(thread, owner.id)} onMenu={threadMenu(thread, owner)} />
          )) : <Text style={styles.empty}>No chats match</Text>}
        </ScrollView>
      ) : (
        <>
          {place && (
            <View style={styles.picker}>
              <Pressable onPress={() => setPickerOpen(!pickerOpen)} style={({ pressed }) => [styles.pickerTrigger, (pressed || pickerOpen) && styles.pickerTriggerActive]} accessibilityLabel={`Place, ${place.kind === "agent" ? "Agent" : place.name}`} accessibilityState={{ expanded: pickerOpen }}>
                {place.kind === "folder" ? <FolderOpen size={18} color={colors.muted} /> : <AgentIcon size={18} color={colors.muted} />}
                <PlaceName place={place} open={summaryOf(place).open} style={styles.pickerName} />
                {/* What the other places are doing, since only this one's threads are listed. */}
                <PlaceMarks working={workingCount} waiting={waitingCount} scope=" elsewhere" />
                <CaretUpDown size={15} color={colors.muted} />
              </Pressable>
              {pickerOpen && (
                // Floats over the thread list and scrolls once it reaches about half the screen.
                <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={[styles.pickerSurface, { maxHeight: Math.round(windowHeight * 0.55) }]}>
                  <ScrollView contentContainerStyle={styles.pickerList} showsVerticalScrollIndicator bounces={false}>
                  {(state.places || []).filter((candidate) => candidate.kind === "agent").map((candidate) => (
                    <PlaceRow key={candidate.id} place={candidate} summary={summaryOf(candidate)} selected={candidate.id === place.id} onPress={() => choosePlace(candidate.id)} />
                  ))}
                  <Text style={styles.pickerHeading}>Folders</Text>
                  {(state.places || []).filter((candidate) => candidate.kind === "folder").map((candidate) => (
                    <PlaceRow key={candidate.id} place={candidate} summary={summaryOf(candidate)} selected={candidate.id === place.id} onPress={() => choosePlace(candidate.id)} />
                  ))}
                  {!(state.places || []).some((candidate) => candidate.kind === "folder") && <Text style={styles.empty}>Open folders in Outpost on your Mac</Text>}
                  </ScrollView>
                </Animated.View>
              )}
            </View>
          )}
          <View style={styles.list}>
            <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
              {place ? (
                <Animated.View key={place.id} entering={FadeIn.duration(200)} layout={LinearTransition.duration(200)}>
                  {threads.map((thread) => (
                    <ThreadRow key={thread.key} thread={thread} selected={isOpenThread(thread)} onPress={() => openThread(thread, place.id)} onMenu={threadMenu(thread, place)} />
                  ))}
                  {!place.threads.length && <Text style={styles.empty}>No chats yet</Text>}
                </Animated.View>
              ) : (
                <Text style={styles.empty}>{state.connection === "connected" ? "Loading…" : connectionLabel(state.connection)}</Text>
              )}
              {needsYou.length > 0 && (
                <View style={styles.section}>
                  <SectionHeading label="Needs you" count={needsYou.length} open={!collapsed.needs} onPress={() => toggle("needs")} />
                  {!collapsed.needs && needsYou.map((candidate) => <PlaceRow key={candidate.id} inset place={candidate} summary={summaryOf(candidate)} onPress={() => choosePlace(candidate.id)} />)}
                </View>
              )}
            </ScrollView>
            {place && (
              <ScrollView style={styles.shelf} contentContainerStyle={styles.shelfContent} bounces={false}>
                <ShelfSection label="Running" count={running.length} open={!collapsed.running} onPress={() => toggle("running")}>
                  {running.map((row) => (
                    <ShelfRow key={row.thread.key} row={row} visible={visible} selected={isOpenThread(row.thread)} onPress={() => openThread(row.thread, row.place.id)} onMenu={threadMenu(row.thread, row.place)} />
                  ))}
                </ShelfSection>
                {snoozed.length > 0 && (
                  <ShelfSection label="Snoozed" count={snoozed.length} open={!collapsed.snoozed} onPress={() => toggle("snoozed")}>
                    {snoozed.map((row) => <ShelfRow key={row.thread.key} asleep row={row} onPress={() => openThread(row.thread, row.place.id)} />)}
                  </ShelfSection>
                )}
                <ShelfSection label="Done" count={doneCount} open={!collapsed.done} onPress={() => toggle("done")}>
                  {done.map((thread) => (
                    <Pressable key={thread.key} disabled={state.connection !== "connected"} onPress={() => void reopenThread(thread.key)} accessibilityLabel={`Reopen ${thread.title}${thread.cloud ? ", in the cloud" : ""}`} style={({ pressed }) => [styles.thread, styles.doneRow, pressed && styles.railActive]}>
                      <ThreadTitle title={thread.title} cloud={thread.cloud} style={styles.threadTitle} />
                      <ArrowCounterClockwise size={16} color={colors.quiet} />
                    </Pressable>
                  ))}
                  {doneCount > done.length && <Text style={styles.shelfEmpty}>Older ones are on your Mac</Text>}
                </ShelfSection>
              </ScrollView>
            )}
          </View>
          {pickerOpen && <Pressable style={styles.pickerBackdrop} onPress={() => setPickerOpen(false)} accessibilityLabel="Close place picker" />}
        </>
      )}

      {host && (
        <Pressable onPress={() => router.push("/settings")} style={({ pressed }) => [styles.mac, { paddingBottom: Math.max(insets.bottom, 12) }, pressed && styles.macPressed]} accessibilityLabel={`${host.name}, ${connectionLabel(state.connection)}. Settings`}>
          <View style={styles.avatar}><Text style={styles.avatarText}>{initials(host.name)}</Text></View>
          <View style={styles.macText}>
            <Text style={styles.macName} numberOfLines={1}>{host.name}</Text>
            <View style={styles.macStatus}>
              <View style={[styles.macDot, { backgroundColor: state.connection === "connected" ? colors.success : state.connection === "revoked" ? colors.danger : colors.quiet }]} />
              <Text style={styles.macState}>{connectionLabel(state.connection)}</Text>
            </View>
          </View>
        </Pressable>
      )}

      {menu && (
        <ThreadMenu
          target={menu}
          places={state.places || []}
          connected={state.connection === "connected"}
          onClose={() => setMenu(null)}
          onClosed={(thread) => {
            if (thread.key === openKey) router.navigate("/");
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.shellFrame },
  searchRow: { flexDirection: "row", alignItems: "center", gap: 2, marginHorizontal: 8 },
  rail: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, borderRadius: radius.base },
  railActive: { backgroundColor: colors.surface2 },
  inset: { marginHorizontal: 8 },
  railLabel: { flex: 1, color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
  railLabelActive: { color: colors.ink },
  searchButton: { flex: 1 },
  searchField: { flex: 1, backgroundColor: colors.surface4 },
  searchInput: { flex: 1, padding: 0, color: colors.ink, fontFamily: fonts.regular, fontSize: type.body },
  iconButton: { width: 42, height: 42, borderRadius: radius.base, alignItems: "center", justifyContent: "center" },
  picker: { marginHorizontal: 8, marginTop: 8, zIndex: 10 },
  pickerTrigger: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, borderRadius: radius.base, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.fillQuiet },
  pickerTriggerActive: { backgroundColor: colors.surface2 },
  pickerName: { flex: 1, color: colors.ink, fontFamily: fonts.medium, fontSize: type.body },
  pickerSurface: { position: "absolute", top: 50, left: 0, right: 0, borderRadius: 12, backgroundColor: colors.popup, shadowColor: "#000", shadowOpacity: 0.42, shadowRadius: 19, shadowOffset: { width: 0, height: 16 } },
  pickerList: { padding: 4, gap: 2 },
  pickerBackdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 5 },
  pickerHeading: { paddingTop: 10, paddingBottom: 4, paddingHorizontal: 12, color: colors.quiet, fontFamily: fonts.bold, fontSize: type.caption, letterSpacing: 1.4, textTransform: "uppercase" },
  list: { flex: 1 },
  listContent: { paddingTop: 6, paddingBottom: 16 },
  thread: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: 8, paddingLeft: 14, paddingRight: 10, borderRadius: radius.base },
  titleLine: { flexDirection: "row", alignItems: "center", gap: 6, minWidth: 0 },
  titleFill: { flex: 1 },
  titleText: { flexShrink: 1 },
  titleCloud: { flexShrink: 0 },
  threadTitle: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
  // The desktop's unread row: ink and semibold, beside the green check.
  threadUnread: { color: colors.ink, fontFamily: fonts.semibold },
  openCount: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption, fontVariant: ["tabular-nums"] },
  marks: { flexDirection: "row", alignItems: "center", gap: 6 },
  waitingCount: { minWidth: 17, paddingHorizontal: 4, borderRadius: 8.5, overflow: "hidden", color: colors.onInverse, backgroundColor: colors.success, fontFamily: fonts.bold, fontSize: 11, lineHeight: 17, textAlign: "center", fontVariant: ["tabular-nums"] },
  section: { marginTop: 14 },
  heading: { minHeight: 28, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20 },
  headingText: { color: colors.quiet, fontFamily: fonts.medium, fontSize: type.caption, fontVariant: ["tabular-nums"] },
  // The shelf keeps to the foot of the sidebar and scrolls on its own past half its height.
  shelf: { flexGrow: 0, flexShrink: 0, maxHeight: "55%" },
  shelfContent: { paddingHorizontal: 8, paddingTop: 4, paddingBottom: 10 },
  shelfHeading: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 12, paddingRight: 10 },
  shelfLabel: { flex: 1, color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
  shelfCount: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.body, fontVariant: ["tabular-nums"] },
  shelfRows: { gap: 4, paddingBottom: 4 },
  shelfEmpty: { paddingHorizontal: 12, paddingVertical: 6, color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption },
  shelfRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 12, paddingRight: 10, paddingVertical: 8, borderRadius: radius.base, overflow: "hidden" },
  shelfRunning: { backgroundColor: colors.surface1 },
  shelfText: { flex: 1, gap: 3 },
  shelfTitle: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
  shelfMeta: { flexDirection: "row", alignItems: "center", gap: 5 },
  shelfPlace: { flexShrink: 1, color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption },
  shelfTime: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption, fontVariant: ["tabular-nums"] },
  shelfDot: { color: colors.quiet },
  doneRow: { marginHorizontal: 0, paddingLeft: 12 },
  empty: { paddingHorizontal: 20, paddingVertical: 10, color: colors.quiet, fontFamily: fonts.regular, fontSize: type.body },
  mac: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  macPressed: { backgroundColor: colors.fillQuiet },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface3 },
  avatarText: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.body },
  macText: { flex: 1, gap: 2 },
  macName: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.body },
  macStatus: { flexDirection: "row", alignItems: "center", gap: 6 },
  macDot: { width: 6, height: 6, borderRadius: 3 },
  macState: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption },
});

import {options,configure,usePhone} from "@/lib/phone";
import * as Clipboard from "expo-clipboard";
import { useState, type ComponentType, type ReactNode } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { outpost } from "@/lib/client";
import type { Place, ThreadSummary } from "@/lib/types";
import { colors, fonts, radius, type } from "@/theme";
import { CaretLeft, CaretRight, Check, EnvelopeSimple, FolderOpen, FolderSimple, GitBranch, PencilSimple, PushPin } from "./icons";
import { AgentIcon } from "./AgentIcon";

export type ThreadMenuTarget = { thread: ThreadSummary; place: Place; anchorY: number };

type Props = {
  target: ThreadMenuTarget;
  places: Place[];
  /** Every action but Copy branch name runs on the Mac. */
  connected: boolean;
  onClose: () => void;
  /** The thread was closed on the Mac. */
  onClosed: (thread: ThreadSummary) => void;
};

const ROW_HEIGHT = 44;
/** From the touch to the edge of the held row, with a little air. */
const ROW_GAP = 28;

function placeLabel(place: Place) {
  return place.kind === "agent" ? "Agent" : place.name;
}

function MenuRow({ icon: IconComponent, label, onPress, disabled = false, trailing = null }: { icon: ComponentType<{ size?: number; color?: string }>; label: string; onPress: () => void; disabled?: boolean; trailing?: ReactNode }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled }} style={({ pressed }) => [styles.row, pressed && styles.rowPressed, disabled && styles.rowDisabled]}>
      <IconComponent size={18} color={colors.muted} />
      <Text style={styles.rowLabel} numberOfLines={1}>{label}</Text>
      {trailing}
    </Pressable>
  );
}

/**
 * A sidebar thread's press-and-hold menu: the desktop's right-click menu, less
 * what only makes sense at the Mac. It opens under the row that was held;
 * renaming moves it to the top so the field stays above the keyboard.
 */
export function ThreadMenu({ target, places, connected, onClose, onClosed }: Props) {
  const { thread, place } = target;
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const [mode, setMode] = useState<"menu" | "move" | "rename">("menu");
  const [name, setName] = useState(thread.title);
  const destinations = places.filter((candidate) => candidate.id !== place.id);
  const idle = thread.status === "idle";

  async function run(action: () => Promise<unknown>, failed: string) {
    onClose();
    try {
      await action();
    } catch (failure) {
      Alert.alert(failed, failure instanceof Error ? failure.message : undefined);
    }
  }

  function close() {
    const closeIt = () => run(async () => {
      await outpost.closeThread(thread.key);
      onClosed(thread);
    }, "Could not close this chat");
    if (thread.status !== "working") {
      void closeIt();
      return;
    }
    // Closing stops the run, as on the desktop. Worth a second tap from a phone.
    onClose();
    Alert.alert("Close this chat?", "Its run is still working and will stop.", [
      { text: "Cancel", style: "cancel" },
      { text: "Stop and close", style: "destructive", onPress: () => void closeIt() },
    ]);
  }

  function saveName() {
    void run(() => outpost.renameThread(thread.key, name.trim()), "Could not rename this chat");
  }

  usePhone();
  const host=outpost.snapshot.host?.id??"";
  const {alerts,watched}=options(host);
  const watch=alerts && thread.status==="working" && !!thread.lineage;
  const watching=watched.includes(thread.lineage);
  const rows = 5 + Number(watch) + Number(destinations.length > 0) + Number(Boolean(thread.branch));
  const height = mode === "move" ? Math.min(destinations.length + 1, 8) * ROW_HEIGHT + 8 : rows * ROW_HEIGHT + 17;
  // Just under the held row, which stays in view; above it when there is no room below.
  const below = target.anchorY + ROW_GAP;
  const lowest = windowHeight - height - Math.max(insets.bottom, 12) - 8;
  const top = mode === "rename" ? insets.top + 58 : below <= lowest ? below : Math.max(insets.top + 8, target.anchorY - ROW_GAP - height);

  return (
    <View style={styles.layer} accessibilityViewIsModal>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close menu" />
      <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={[styles.surface, { top }]}>
        {mode === "rename" ? (
          <View style={styles.rename}>
            <TextInput
              value={name}
              onChangeText={setName}
              onSubmitEditing={saveName}
              placeholder="Chat name"
              placeholderTextColor={colors.quiet}
              style={styles.renameInput}
              autoFocus
              selectTextOnFocus
              maxLength={200}
              returnKeyType="done"
              keyboardAppearance="dark"
              selectionColor={colors.ink}
              accessibilityLabel="Chat name"
            />
            <View style={styles.renameActions}>
              <Pressable onPress={onClose} style={({ pressed }) => [styles.renameButton, pressed && styles.rowPressed]} accessibilityRole="button">
                <Text style={styles.renameCancel}>Cancel</Text>
              </Pressable>
              <Pressable onPress={saveName} style={({ pressed }) => [styles.renameButton, styles.renameSave, pressed && styles.renameSavePressed]} accessibilityRole="button">
                <Text style={styles.renameSaveText}>Save</Text>
              </Pressable>
            </View>
          </View>
        ) : mode === "move" ? (
          <ScrollView style={{ maxHeight: 8 * ROW_HEIGHT + 8 }} contentContainerStyle={styles.list} bounces={false}>
            <MenuRow icon={CaretLeft} label="Move to" onPress={() => setMode("menu")} />
            {destinations.map((destination) => (
              <MenuRow
                key={destination.id}
                icon={destination.kind === "folder" ? FolderOpen : AgentIcon}
                label={placeLabel(destination)}
                onPress={() => void run(() => outpost.moveThread(thread.key, destination.id), "Could not move this chat")}
              />
            ))}
          </ScrollView>
        ) : (
          <View style={styles.list}>
            <MenuRow icon={FolderOpen} label="Show on Mac" disabled={!connected} onPress={()=>void run(()=>outpost.mobile("thread.show",{key:thread.key,lineage:thread.lineage}),"Could not open this chat")}/>
            {watch && <MenuRow icon={EnvelopeSimple} label={watching?"Cancel finish alert":"Notify when finished"} onPress={()=>void run(()=>configure(host,{watched:watching?watched.filter(t=>t!==thread.lineage):[...watched,thread.lineage]}),"Could not save alert")}/>}
            <MenuRow icon={PencilSimple} label="Rename" disabled={!connected} onPress={() => setMode("rename")} />
            <MenuRow icon={PushPin} label={thread.pinned ? "Unpin" : "Pin"} disabled={!connected} onPress={() => void run(() => outpost.pinThread(thread.key, !thread.pinned), "Could not pin this chat")} />
            {destinations.length > 0 && (
              <MenuRow icon={FolderSimple} label="Move to" disabled={!connected || !idle} onPress={() => setMode("move")} trailing={<CaretRight size={14} color={colors.quiet} />} />
            )}
            <MenuRow
              icon={EnvelopeSimple}
              label={thread.unread ? "Mark as read" : "Mark as unread"}
              disabled={!connected || thread.canMarkUnread === false}
              onPress={() => void run(() => outpost.markThreadUnread(thread.key, !thread.unread), "Could not change this chat")}
            />
            {thread.branch ? (
              <MenuRow icon={GitBranch} label="Copy branch name" onPress={() => void run(() => Clipboard.setStringAsync(thread.branch), "Could not copy")} />
            ) : null}
            <View style={styles.divider} />
            <MenuRow icon={Check} label="Close" disabled={!connected} onPress={close} />
          </View>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 20 },
  backdrop: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0, 0, 0, 0.3)" },
  surface: { position: "absolute", left: 10, right: 10, borderRadius: 12, backgroundColor: colors.popup, shadowColor: "#000", shadowOpacity: 0.42, shadowRadius: 19, shadowOffset: { width: 0, height: 16 } },
  list: { padding: 4 },
  row: { minHeight: ROW_HEIGHT, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, borderRadius: radius.base },
  rowPressed: { backgroundColor: colors.surface3 },
  rowDisabled: { opacity: 0.4 },
  rowLabel: { flex: 1, color: colors.ink, fontFamily: fonts.medium, fontSize: type.body },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4, marginHorizontal: 8, backgroundColor: colors.line },
  rename: { padding: 12, gap: 12 },
  renameInput: { minHeight: 44, paddingHorizontal: 12, borderRadius: radius.base, color: colors.ink, backgroundColor: colors.surface4, fontFamily: fonts.regular, fontSize: type.prose },
  renameActions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  renameButton: { minHeight: 40, minWidth: 76, paddingHorizontal: 14, borderRadius: radius.base, alignItems: "center", justifyContent: "center" },
  renameCancel: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
  renameSave: { backgroundColor: colors.inverse },
  renameSavePressed: { opacity: 0.8 },
  renameSaveText: { color: colors.onInverse, fontFamily: fonts.semibold, fontSize: type.body },
});

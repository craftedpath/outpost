import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { ActionSheetIOS, ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeInDown, FadeOut } from "react-native-reanimated";
import { outpost } from "@/lib/client";
import { queueControlsAvailable, queueCount, queueStatus } from "@/lib/queue";
import type { QueuedMessage, Thread } from "@/lib/types";
import { colors, fonts, radius, type } from "@/theme";
import { DotsThree, File, FileText, ImageSquare, PencilSimple, Quotes, Trash, X } from "./icons";

// The Mac lets a hold lapse after 45 seconds, so a phone that drops off cannot stall the queue.
const HOLD_RENEW_MS = 15_000;
const ROW_LIST_HEIGHT = 168;

type Props = {
  thread: Thread;
  threadKey: string;
  disabled: boolean;
  onError: (message: string) => void;
  /** A parked thread comes back as the live thread when one of its queued messages sends. */
  onThreadMoved: (key: string) => void;
};

function tap() {
  if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
}

function Context({ message }: { message: QueuedMessage }) {
  return (
    <>
      {message.quotes?.map((quote) => (
        <View key={quote} style={styles.quote}>
          <Quotes size={13} color={colors.muted} />
          <Text style={styles.contextText} numberOfLines={1}>{quote}</Text>
        </View>
      ))}
      {message.attachments?.length ? (
        <View style={styles.files}>
          {message.attachments.map((file) => {
            const FileIcon = file.kind === "image" ? ImageSquare : file.kind === "text" ? FileText : File;
            return (
              <View key={file.name} style={styles.file}>
                <FileIcon size={13} color={colors.muted} />
                <Text style={styles.contextText} numberOfLines={1}>{file.name}</Text>
              </View>
            );
          })}
        </View>
      ) : null}
    </>
  );
}

/**
 * The message's text becomes a growing field, keeping its place in line, with
 * Cancel and Save below it. Return adds a line on a phone, so Save is the only
 * way to save. The Mac holds this message back while the editor is open. With
 * the keyboard up the card has little room, so the editor replaces the rows
 * and Save stays in view.
 */
function QueuedEditor({ threadKey, message, text, onClose, onError }: { threadKey: string; message: QueuedMessage; text: string; onClose: () => void; onError: Props["onError"] }) {
  const [value, setValue] = useState(text);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const renew = setInterval(() => void outpost.holdQueued(threadKey, message.id).catch(() => {}), HOLD_RENEW_MS);
    return () => {
      clearInterval(renew);
      void outpost.releaseQueued(threadKey, message.id).catch(() => {});
    };
  }, [threadKey, message.id]);

  async function save() {
    setSaving(true);
    onError("");
    tap();
    try {
      await outpost.editQueued(threadKey, message.id, value);
      onClose();
    } catch (failure) {
      onError(failure instanceof Error ? failure.message : "Could not save that.");
      setSaving(false);
    }
  }

  return (
    <View style={[styles.row, styles.rowEditing]}>
      <View style={styles.editorBody}>
        <Context message={message} />
        <TextInput value={value} onChangeText={setValue} style={styles.input} multiline autoFocus scrollEnabled keyboardAppearance="dark" selectionColor={colors.ink} accessibilityLabel="Edit queued message" />
      </View>
      <View style={styles.editActions}>
        <Pressable onPress={onClose} disabled={saving} style={styles.textButton} hitSlop={6}><Text style={styles.textButtonLabel}>Cancel</Text></Pressable>
        <Pressable onPress={save} disabled={saving} style={styles.save} hitSlop={6}>
          {saving ? <ActivityIndicator color={colors.surface0} size="small" /> : <Text style={styles.saveLabel}>Save</Text>}
        </Pressable>
      </View>
    </View>
  );
}

/**
 * The desktop's queue card, docked above the composer: `{N} Queued`, a status
 * only when dispatch is blocked, and an X that clears the queue, then one filled
 * row per message. Steer (Send when idle), edit, remove and more stay visible,
 * as the desktop shows them on touch screens. A Mac that predates queue controls
 * gets the same card with no actions.
 */
export function MessageQueue({ thread, threadKey, disabled, onError, onThreadMoved }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const controls = queueControlsAvailable(thread);
  const locked = Boolean(thread.queue?.locked);
  const status = queueStatus(thread);
  const sendWord = thread.running ? "Steer" : "Send";
  const keyRef = useRef(threadKey);
  keyRef.current = threadKey;

  // The desktop or a finished run can take the message out from under the editor.
  const editingId = editing?.id;
  useEffect(() => {
    if (editingId && !thread.queued.some((message) => message.id === editingId)) setEditing(null);
  }, [editingId, thread.queued]);

  async function run(id: string, action: () => Promise<{ key?: string } | null | undefined>, failureText: string) {
    if (busy || disabled) return;
    setBusy(id);
    onError("");
    tap();
    try {
      const result = await action();
      if (result?.key && result.key !== keyRef.current) onThreadMoved(result.key);
    } catch (failure) {
      onError(failure instanceof Error ? failure.message : failureText);
    } finally {
      setBusy(null);
    }
  }

  function sendNow(message: QueuedMessage) {
    void run(message.id, () => outpost.sendQueued(threadKey, message.id), "Could not send that.");
  }

  function remove(message: QueuedMessage) {
    void run(message.id, () => outpost.removeQueued(threadKey, message.id), "Could not remove that.");
  }

  function edit(message: QueuedMessage) {
    void run(message.id, async () => {
      const { text } = await outpost.holdQueued(threadKey, message.id);
      setEditing({ id: message.id, text });
      return null;
    }, "Could not open that message.");
  }

  function more(message: QueuedMessage, index: number) {
    const sendLabel = thread.running ? "Steer now" : "Send now";
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: ["Move to front", sendLabel, "Cancel"],
        cancelButtonIndex: 2,
        disabledButtonIndices: [...(index === 0 ? [0] : []), ...(locked ? [1] : [])],
        userInterfaceStyle: "dark",
      },
      (choice) => {
        if (choice === 0) void run(message.id, () => outpost.moveQueuedToFront(threadKey, message.id), "Could not move that.");
        if (choice === 1) sendNow(message);
      },
    );
  }

  const off = disabled || busy !== null;
  const editingMessage = thread.queued.find((message) => message.id === editing?.id);
  return (
    <Animated.View entering={FadeInDown.duration(200)} exiting={FadeOut.duration(150)} style={styles.card} accessibilityLabel={`${queueCount(thread)} queued ${queueCount(thread) === 1 ? "message" : "messages"}`}>
      <View style={styles.header}>
        <Text style={styles.count}>{queueCount(thread)} Queued</Text>
        {status ? <Text style={styles.status} numberOfLines={1}>{status}</Text> : null}
        {controls ? (
          <Pressable onPress={() => void run("clear", () => outpost.clearQueued(threadKey), "Could not clear the queue.")} disabled={off} style={styles.clear} hitSlop={8} accessibilityLabel="Clear queued messages">
            <X size={16} color={colors.inkSoft} />
          </Pressable>
        ) : null}
      </View>
      {editingMessage && editing ? (
        <QueuedEditor key={editingMessage.id} threadKey={threadKey} message={editingMessage} text={editing.text} onClose={() => setEditing(null)} onError={onError} />
      ) : (
      <ScrollView style={{ maxHeight: ROW_LIST_HEIGHT }} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {thread.queued.map((message, index) => (
          <Animated.View key={message.id} entering={FadeIn.duration(180)} style={styles.row}>
            <View style={styles.rowMain}>
              <View style={styles.body}>
                <Context message={message} />
                {message.text ? <Text style={styles.text} numberOfLines={2}>{message.text}</Text> : null}
              </View>
              {controls ? (
                <View style={styles.actions}>
                  {busy === message.id ? <ActivityIndicator color={colors.muted} size="small" style={styles.spinner} /> : (
                    <Pressable onPress={() => sendNow(message)} disabled={off || locked} style={[styles.textButton, (off || locked) && styles.dimmed]} hitSlop={4} accessibilityLabel={`${sendWord} queued message: ${message.text}`}>
                      <Text style={styles.textButtonLabel}>{sendWord}</Text>
                    </Pressable>
                  )}
                  <Pressable onPress={() => edit(message)} disabled={off || !message.editable} style={[styles.icon, (off || !message.editable) && styles.dimmed]} hitSlop={2} accessibilityLabel={`Edit queued message: ${message.text}`}>
                    <PencilSimple size={17} color={colors.inkSoft} />
                  </Pressable>
                  <Pressable onPress={() => remove(message)} disabled={off} style={[styles.icon, off && styles.dimmed]} hitSlop={2} accessibilityLabel={`Remove queued message: ${message.text}`}>
                    <Trash size={17} color={colors.inkSoft} />
                  </Pressable>
                  <Pressable onPress={() => more(message, index)} disabled={off} style={[styles.icon, off && styles.dimmed]} hitSlop={2} accessibilityLabel={`More options for queued message: ${message.text}`}>
                    <DotsThree size={19} color={colors.inkSoft} weight="bold" />
                  </Pressable>
                </View>
              ) : null}
            </View>
          </Animated.View>
        ))}
      </ScrollView>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // desktop .composer-queue: a borderless --surface-popup card at the composer's width.
  card: { marginHorizontal: 10, paddingTop: 2, paddingBottom: 6, paddingHorizontal: 6, gap: 2, borderRadius: radius.md, backgroundColor: colors.popup },
  header: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 10 },
  count: { color: colors.inkSoft, fontFamily: fonts.medium, fontSize: type.body },
  status: { flexShrink: 1, color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption },
  clear: { width: 32, height: 32, marginLeft: "auto", alignItems: "center", justifyContent: "center", borderRadius: 8 },
  list: { gap: 4 },
  row: { minHeight: 44, justifyContent: "center", paddingVertical: 5, paddingLeft: 12, paddingRight: 4, borderRadius: radius.sm, backgroundColor: colors.fillQuiet },
  rowEditing: { gap: 6, paddingRight: 8, paddingBottom: 8, backgroundColor: colors.fill },
  rowMain: { flexDirection: "row", alignItems: "center", gap: 4 },
  body: { flex: 1, minWidth: 0, gap: 5 },
  editorBody: { gap: 5 },
  text: { color: colors.ink, fontFamily: fonts.regular, fontSize: type.body, lineHeight: 20 },
  input: { maxHeight: 120, padding: 0, color: colors.ink, fontFamily: fonts.regular, fontSize: type.body, lineHeight: 20 },
  actions: { flexDirection: "row", alignItems: "center" },
  spinner: { width: 44 },
  icon: { width: 32, height: 34, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  dimmed: { opacity: 0.35 },
  textButton: { minHeight: 34, paddingHorizontal: 8, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  textButtonLabel: { color: colors.inkSoft, fontFamily: fonts.medium, fontSize: type.body },
  editActions: { flexDirection: "row", justifyContent: "flex-end", alignItems: "center", gap: 6 },
  save: { minHeight: 34, minWidth: 58, paddingHorizontal: 12, alignItems: "center", justifyContent: "center", borderRadius: 8, backgroundColor: colors.ink },
  saveLabel: { color: colors.surface0, fontFamily: fonts.medium, fontSize: type.body },
  quote: { flexDirection: "row", alignItems: "center", gap: 5 },
  files: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  file: { maxWidth: "100%", height: 24, flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 8, borderRadius: 6, backgroundColor: colors.fillQuiet },
  contextText: { flexShrink: 1, color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption },
});

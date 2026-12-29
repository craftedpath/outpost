import { clearShare, phone, usePhone } from "@/lib/phone";
import { readCache, writeCache } from "@/lib/storage";
import { useOutpost } from "@/lib/client";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { useEffect, useState, useRef } from "react";
import { Alert, Image, ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { ZoomIn, ZoomOut } from "react-native-reanimated";
import type { SendAction } from "@/lib/queue";
import type { Catalog, ModelChoice, RunPlace } from "@/lib/types";
import { colors, fonts, radius, type } from "@/theme";
import { ArrowUp, Stop, Plus, Microphone } from "./icons";
import { ModelPicker } from "./ModelPicker";
import { PermissionsButton } from "./PermissionsButton";
import { RunPlaceButton } from "./RunPlaceButton";
import { PressScale } from "./Motion";

type Props = {
  placeholder: string;
  disabled: boolean;
  running: boolean;
  /** A question or approval is waiting: keep the draft, but nothing sends until it is answered. */
  locked?: boolean;
  /** What the send button does while a run works. */
  sendAction?: SendAction;
  /** The other of Queue and Steer, the desktop's Cmd+Enter. */
  alternateAction?: Exclude<SendAction, "send"> | null;
  autoFocus?: boolean;
  model?: ModelChoice | null;
  catalog?: Catalog | null;
  /** Local or Cloud, or null when this chat has no choice. */
  runPlace?: RunPlace | null;
  /** Which chat `threadKey` holds, so a change never lands on another one. */
  lineage?: string;
  /** The chat the model button changes; it opens the model sheet for this key. */
  threadKey?: string;
  draftId?: string;
  onSend: (text: string, modifier: boolean, photo?: string) => Promise<void>;
  onStop: () => Promise<void>;
};

const SEND_LABELS: Record<SendAction, string> = { send: "Send", queue: "Queue message", steer: "Steer the run" };

/**
 * The desktop composer on the phone: one --surface-popup card, the message on
 * top, and a toolbar with the permissions and Local/Cloud pickers on the left and the model
 * picker beside the ink send button on the right.
 * Stop replaces Send while a run is working and the field is empty. With a
 * draft, Send does the Mac's working-send choice and a small button beside it
 * does the other, since a phone has no Cmd+Enter.
 */
export function Composer({
  placeholder,
  disabled,
  running,
  locked = false,
  sendAction = "send",
  alternateAction = null,
  autoFocus = false,
  model,
  catalog = null,
  runPlace = null,
  lineage = "",
  threadKey = "",
  draftId = threadKey,
  onSend,
  onStop,
}: Props) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [photo, setPhoto] = useState("");
  const [recording, setRecording] = useState(false);
  const { host } = useOutpost();
  const { share } = usePhone();
  const id = host?.id ?? "";
  const cache = "draft." + draftId;
  const edited = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    let alive = true;
    if (id && draftId)
      void readCache<{ text: string; photo: string }>(id, cache).then((value) => {
        if (value && alive && !edited.current) {
          setText(value.text);
          setPhoto(value.photo);
        }
      });
    return () => {
      alive = false;
      mounted.current = false;
    };
  }, [id, cache, draftId]);
  function save(value: string, image = photo) {
    edited.current = true;
    setText(value);
    setPhoto(image);
    if (id && draftId) void writeCache(id, cache, { text: value, photo: image });
  }
  async function dictate() {
    if (recording) {
      await phone("stopSpeech");
      return;
    }
    setRecording(true);
    try {
      const result = await phone("dictate");
      if (!mounted.current) return;
      if (result) save([text, result].filter(Boolean).join(" "));
      else Alert.alert("No speech captured", "Check microphone and speech recognition permissions.");
    } finally {
      setRecording(false);
    }
  }
  function attach() {
    const choose = async (source: string) => {
      const image = await phone(source);
      if (image && mounted.current) save(text, image);
    };
    Alert.alert("Attach an image", undefined, [
      { text: "Photo library", onPress: () => void choose("photo") },
      { text: "Camera", onPress: () => void choose("camera") },
      { text: "Cancel", style: "cancel" },
    ]);
  }
  const trimmed = text.trim() || (photo ? "Review this image." : "");
  const showStop = running && !trimmed;

  async function submit(modifier = false) {
    if (busy || disabled || recording) return;
    if (showStop) {
      setBusy(true);
      if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Rigid);
      try {
        await onStop();
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!trimmed || locked) return;
    setBusy(true);
    if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await onSend(trimmed, modifier, photo || undefined);
      save("", "");
    } catch {
      // The parent displays the error. Keep the draft for retry.
    } finally {
      setBusy(false);
    }
  }

  const active = !recording && !disabled && (showStop || (Boolean(trimmed) && !locked));
  const showAlternate = Boolean(alternateAction && trimmed && !locked && !disabled);
  return (
    <View style={styles.card}>
      {(share.text || share.photo) && (
        <View style={{ flexDirection: "row", gap: 15, padding: 8 }}>
          <Pressable
            disabled={busy || recording}
            style={{ flex: 1 }}
            onPress={() => {
              save([text, share.text].filter(Boolean).join("\n"), share.photo || photo);
              void clearShare();
            }}
          >
            <Text style={{ color: colors.accent }} numberOfLines={1}>
              Add shared {share.photo ? "photo" : share.text}
            </Text>
          </Pressable>
          <Pressable onPress={() => void clearShare()}>
            <Text style={{ color: colors.muted }}>Discard</Text>
          </Pressable>
        </View>
      )}
      {!!photo && (
        <Pressable accessibilityLabel="Remove attachment" disabled={busy || recording} onPress={() => save(text, "")}>
          <Image source={{ uri: photo }} style={{ width: 78, height: 78, borderRadius: 12 }} />
          <Text style={{ color: colors.muted }}>Remove</Text>
        </Pressable>
      )}
      <TextInput
        value={text}
        onChangeText={(value) => save(value)}
        placeholder={recording ? "Listening… Tap stop when done" : placeholder}
        placeholderTextColor={colors.quiet}
        style={styles.input}
        multiline
        autoFocus={autoFocus}
        editable={!busy && !recording}
        keyboardAppearance="dark"
        selectionColor={colors.ink}
        accessibilityLabel="Message"
      />
      <View style={styles.toolbar}>
        <Pressable disabled={busy || recording} hitSlop={6} accessibilityLabel="Attach photo" onPress={attach}>
          <Plus size={22} color={colors.ink} />
        </Pressable>
        <Pressable
          disabled={busy}
          hitSlop={6}
          accessibilityLabel={recording ? "Finish dictation" : "Dictate"}
          onPress={() => void dictate()}
        >
          {recording ? <Stop size={22} color={colors.danger} weight="fill" /> : <Microphone size={22} color={colors.ink} />}
        </Pressable>
        {catalog?.toolMode ? <PermissionsButton mode={catalog.toolMode} disabled={disabled} /> : null}
        {runPlace && threadKey ? <RunPlaceButton runPlace={runPlace} threadKey={threadKey} lineage={lineage} disabled={disabled} /> : null}
        <View style={styles.trailing}>
          {model && threadKey ? (
            <ModelPicker
              choice={model}
              catalog={catalog}
              disabled={disabled}
              onPress={() => router.push({ pathname: "/model", params: { key: threadKey } })}
            />
          ) : null}
          {showAlternate ? (
            <Animated.View entering={ZoomIn.duration(150)} exiting={ZoomOut.duration(120)}>
              <Pressable
                onPress={() => submit(true)}
                disabled={busy}
                style={({ pressed }) => [styles.alternate, pressed && styles.alternatePressed]}
                accessibilityLabel={alternateAction ? SEND_LABELS[alternateAction] : undefined}
                hitSlop={4}
              >
                <Text style={styles.alternateText}>{alternateAction === "steer" ? "Steer" : "Queue"}</Text>
              </Pressable>
            </Animated.View>
          ) : null}
          <PressScale
            onPress={() => submit()}
            disabled={!active || busy}
            style={[styles.send, !active && styles.sendDisabled]}
            accessibilityLabel={showStop ? "Stop" : SEND_LABELS[sendAction]}
            scaleTo={0.9}
          >
            {busy ? (
              <ActivityIndicator color={colors.surface0} size="small" />
            ) : showStop ? (
              <Animated.View key="stop" entering={ZoomIn.duration(150)} exiting={ZoomOut.duration(120)}>
                <Stop size={16} color={colors.surface0} weight="fill" />
              </Animated.View>
            ) : (
              <Animated.View key="send" entering={ZoomIn.duration(150)} exiting={ZoomOut.duration(120)}>
                <ArrowUp size={19} color={colors.surface0} weight="bold" />
              </Animated.View>
            )}
          </PressScale>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 10,
    paddingTop: 12,
    paddingBottom: 10,
    paddingHorizontal: 10,
    gap: 8,
    borderRadius: radius.lg,
    backgroundColor: colors.popup,
    shadowColor: "#000",
    shadowOpacity: 0.25,
    shadowRadius: 23,
    shadowOffset: { width: 0, height: 18 },
  },
  input: {
    minHeight: 44,
    maxHeight: 160,
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 0,
    color: colors.ink,
    fontFamily: fonts.regular,
    fontSize: type.prose + 1,
    lineHeight: 23,
  },
  toolbar: { flexDirection: "row", alignItems: "center", gap: 8 },
  trailing: { flexShrink: 1, marginLeft: "auto", flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: colors.ink },
  sendDisabled: { opacity: 0.2 },
  alternate: {
    height: 36,
    paddingHorizontal: 11,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.fill,
  },
  alternatePressed: { backgroundColor: colors.fillStrong },
  alternateText: { color: colors.ink, fontFamily: fonts.medium, fontSize: type.body },
});

import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet } from "react-native";
import { Group, Row } from "@/components/Controls";
import { Check, Cloud, Laptop } from "@/components/icons";
import { SheetHeader } from "@/components/SheetHeader";
import { outpost, useOutpost, useThread } from "@/lib/client";
import { NEW_THREAD_ID, parseRemoteThreadKey } from "@/lib/protocol";
import { RUN_PLACES, discardQuestion, resolveRunPlace, runPlaceNote } from "@/lib/runPlace";
import { colors } from "@/theme";

/** Whether a chat works on the Mac or on a cloud machine. A new chat's choice is the folder's, shared with the desktop composer. */
export default function RunPlaceSheet() {
  const { key: rawKey, lineage } = useLocalSearchParams<{ key: string; lineage?: string }>();
  const key = String(rawKey || "");
  const state = useOutpost();
  const { thread } = useThread(key);
  const target = parseRemoteThreadKey(key);
  const isNew = target?.threadId === NEW_THREAD_ID;
  const placeName = state.places?.find((place) => place.id === target?.placeId)?.name || "this folder";
  const runPlace = resolveRunPlace(state, thread, key);
  const [moving, setMoving] = useState<boolean | null>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  async function choose(cloud: boolean, discard = false) {
    if (moving !== null) return;
    if (cloud === runPlace?.cloud) return router.back();
    if (Platform.OS !== "web" && state.haptics) void Haptics.selectionAsync();
    setMoving(cloud);
    try {
      const result = await outpost.setRunPlace(key, cloud, { lineage: String(lineage || ""), discard });
      if (result.confirm) {
        const { title, body } = discardQuestion(result.confirm);
        if (open.current) setMoving(null);
        Alert.alert(title, body, [
          { text: "Cancel", style: "cancel" },
          { text: "Move and delete", style: "destructive", onPress: () => void choose(cloud, true) },
        ]);
        return;
      }
      if (result.moving) Alert.alert("Still copying files", "This chat switches to Local when its files are on your Mac.");
      if (open.current) router.back();
    } catch (failure) {
      if (open.current) setMoving(null);
      Alert.alert("Could not change where this runs", failure instanceof Error ? failure.message : "Your Mac did not respond.");
    }
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <SheetHeader title="Runs on" />
      {runPlace ? (
        <Group footer={runPlaceNote(runPlace, { isNew, placeName, running: Boolean(thread?.running) })}>
          {RUN_PLACES.map((option, index) => (
            <Row
              key={option.label}
              first={index === 0}
              icon={option.cloud ? Cloud : Laptop}
              title={option.label}
              detail={option.detail}
              trailing={moving === option.cloud ? <ActivityIndicator size="small" color={colors.muted} /> : moving === null && option.cloud === runPlace.cloud ? <Check size={18} color={colors.ink} weight="bold" /> : null}
              onPress={runPlace.canChange && state.connection === "connected" ? () => void choose(option.cloud) : undefined}
            />
          ))}
        </Group>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.modal },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 14 },
});

import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { Platform, Pressable, StyleSheet } from "react-native";
import type { RunPlace } from "@/lib/types";
import { colors } from "@/theme";
import { Cloud, Laptop } from "./icons";

/** The desktop composer's Local and Cloud trigger, as an icon. It opens the run location sheet, which also says why a chat can't move. */
export function RunPlaceButton({ runPlace, threadKey, lineage = "", disabled = false }: { runPlace: RunPlace; threadKey: string; lineage?: string; disabled?: boolean }) {
  const PlaceIcon = runPlace.cloud ? Cloud : Laptop;
  return (
    <Pressable
      onPress={() => {
        if (Platform.OS !== "web") void Haptics.selectionAsync();
        router.push({ pathname: "/run-place", params: { key: threadKey, lineage } });
      }}
      disabled={disabled}
      style={({ pressed }) => [styles.button, pressed && styles.pressed, disabled && styles.disabled]}
      accessibilityRole="button"
      accessibilityLabel={`Run location, ${runPlace.cloud ? "Cloud" : "Local"}`}
      hitSlop={4}
    >
      <PlaceIcon size={19} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  pressed: { backgroundColor: colors.fill },
  disabled: { opacity: 0.4 },
});

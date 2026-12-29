import * as Haptics from "expo-haptics";
import { Platform, StyleSheet, Text } from "react-native";
import { colors, fonts, type } from "@/theme";
import { AgentIcon } from "./AgentIcon";
import { CaretDown, FolderOpen } from "./icons";
import { PressScale } from "./Motion";

/** Where a new chat runs, above the composer: Agent or a folder. Tapping it opens the place sheet. */
export function PlacePill({ name, kind, onPress, disabled = false }: { name: string; kind: "agent" | "folder"; onPress: () => void; disabled?: boolean }) {
  const PlaceIcon = kind === "folder" ? FolderOpen : AgentIcon;
  return (
    <PressScale
      onPress={() => {
        if (Platform.OS !== "web") void Haptics.selectionAsync();
        onPress();
      }}
      disabled={disabled}
      style={[styles.pill, disabled && styles.disabled]}
      accessibilityLabel={`Start in ${name}. Change place`}
      hitSlop={6}
      scaleTo={0.96}
    >
      <PlaceIcon size={15} color={colors.muted} />
      <Text style={styles.label} numberOfLines={1}>{name}</Text>
      <CaretDown size={12} color={colors.muted} weight="bold" />
    </PressScale>
  );
}

const styles = StyleSheet.create({
  pill: { alignSelf: "flex-start", maxWidth: "80%", height: 34, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 13, borderRadius: 17, backgroundColor: colors.popup, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  disabled: { opacity: 0.4 },
  label: { flexShrink: 1, color: colors.inkSoft, fontFamily: fonts.semibold, fontSize: type.body - 1 },
});

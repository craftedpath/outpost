import * as Haptics from "expo-haptics";
import { Platform, Pressable, StyleSheet, Text } from "react-native";
import { compactModelLabel, effortLabel, supportsFast } from "@/lib/models";
import type { Catalog, ModelChoice } from "@/lib/types";
import { colors, fonts, type } from "@/theme";
import { CaretDown, Lightning } from "./icons";

/** The desktop composer's model button: model in semibold, effort muted, a caret, and lightning when Fast is on. It opens the model sheet. */
export function ModelPicker({ choice, catalog, onPress, disabled = false }: { choice: ModelChoice; catalog: Catalog | null; onPress: () => void; disabled?: boolean }) {
  const off = disabled || !catalog;
  return (
    <Pressable
      onPress={() => {
        if (Platform.OS !== "web") void Haptics.selectionAsync();
        onPress();
      }}
      disabled={off}
      style={({ pressed }) => [styles.trigger, pressed && styles.pressed, off && styles.disabled]}
      accessibilityLabel={`Choose model, current model ${choice.label}, ${effortLabel(choice, catalog)} reasoning`}
      hitSlop={4}
    >
      {supportsFast(choice, catalog) && choice.speed === "fast" ? <Lightning size={15} color={colors.ink} weight="fill" /> : null}
      <Text style={styles.label} numberOfLines={1}>{compactModelLabel(choice.label)}</Text>
      <Text style={styles.effort}>{effortLabel(choice, catalog)}</Text>
      <CaretDown size={13} color={colors.muted} weight="bold" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  trigger: { flexShrink: 1, height: 36, flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 9, borderRadius: 10 },
  pressed: { backgroundColor: colors.fill },
  disabled: { opacity: 0.4 },
  label: { flexShrink: 1, maxWidth: 140, color: colors.inkSoft, fontFamily: fonts.semibold, fontSize: type.body },
  effort: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.caption + 1 },
});

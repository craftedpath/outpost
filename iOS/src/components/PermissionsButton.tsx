import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { Platform, Pressable, StyleSheet } from "react-native";
import { toolModeOption } from "@/lib/permissions";
import type { ToolMode } from "@/lib/types";
import { colors } from "@/theme";
import { HandPalm, ShieldCheck, ShieldWarning } from "./icons";

export const TOOL_MODE_ICONS = { request: HandPalm, review: ShieldCheck, full: ShieldWarning } as const;

/** The desktop composer's permissions trigger: the current mode's icon, in the accent for Full access. It opens the permissions sheet. */
export function PermissionsButton({ mode, disabled = false }: { mode: ToolMode; disabled?: boolean }) {
  const option = toolModeOption(mode);
  const ModeIcon = TOOL_MODE_ICONS[option.value];
  return (
    <Pressable
      onPress={() => {
        if (Platform.OS !== "web") void Haptics.selectionAsync();
        router.push("/permissions");
      }}
      disabled={disabled}
      style={({ pressed }) => [styles.button, pressed && styles.pressed, disabled && styles.disabled]}
      accessibilityLabel={`Permissions, ${option.label}`}
      hitSlop={4}
    >
      <ModeIcon size={19} color={option.value === "full" ? colors.accent : colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  pressed: { backgroundColor: colors.fill },
  disabled: { opacity: 0.4 },
});

import {phone} from "@/lib/phone";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { Alert, Platform, ScrollView, StyleSheet } from "react-native";
import { Group, Row } from "@/components/Controls";
import { Check } from "@/components/icons";
import { TOOL_MODE_ICONS } from "@/components/PermissionsButton";
import { SheetHeader } from "@/components/SheetHeader";
import { outpost, useOutpost } from "@/lib/client";
import { TOOL_MODES, toolModeOption } from "@/lib/permissions";
import type { ToolMode } from "@/lib/types";
import { colors } from "@/theme";

/** How Outpost on the Mac approves actions. The setting is Mac-wide, as on the desktop. */
export default function PermissionsSheet() {
  const state = useOutpost();
  const selected = toolModeOption(state.catalog?.toolMode).value;

  async function choose(mode: ToolMode) {
    if(mode==="full" && !await phone("unlock"))return;
    if (Platform.OS !== "web" && state.haptics) void Haptics.selectionAsync();
    router.back();
    outpost.setToolMode(mode).catch((failure) => {
      Alert.alert("Could not change permissions", failure instanceof Error ? failure.message : "Your Mac did not respond.");
    });
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <SheetHeader title="Permissions" />
      <Group footer="Applies to every chat on your Mac.">
        {TOOL_MODES.map((mode, index) => {
          const tone = mode.value === "full" ? "accent" : "default";
          return (
            <Row
              key={mode.value}
              first={index === 0}
              icon={TOOL_MODE_ICONS[mode.value]}
              tone={tone}
              title={mode.label}
              detail={mode.detail}
              trailing={mode.value === selected ? <Check size={18} color={tone === "accent" ? colors.accent : colors.ink} weight="bold" /> : null}
              onPress={() => choose(mode.value)}
            />
          );
        })}
      </Group>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.modal },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 14 },
});

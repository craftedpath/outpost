import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { colors, fonts, type } from "@/theme";
import { RoundButton } from "./Controls";
import { CaretLeft, X, type Icon } from "./icons";

/** A sheet's header: a round close button (or back, on a page inside the sheet), the title, and an optional round action. */
export function SheetHeader({ title, right = null, onBack }: { title: string; right?: { icon: Icon; label: string; onPress: () => void } | null; onBack?: () => void }) {
  return (
    <View style={styles.header}>
      {onBack ? <RoundButton icon={CaretLeft} label="Back" onPress={onBack} /> : <RoundButton icon={X} label="Close" onPress={() => router.back()} />}
      <Text style={styles.title} numberOfLines={1}>{title}</Text>
      {right ? <RoundButton icon={right.icon} label={right.label} onPress={right.onPress} /> : <View style={styles.spacer} />}
    </View>
  );
}

const styles = StyleSheet.create({
  // No side padding: sheets pad their content, so the buttons line up with the cards below.
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 16, paddingBottom: 8 },
  title: { flex: 1, color: colors.ink, fontFamily: fonts.semibold, fontSize: type.title, textAlign: "center" },
  spacer: { width: 44 },
});

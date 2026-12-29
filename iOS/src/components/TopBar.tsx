import { useNavigation } from "expo-router";
import { DrawerActions } from "expo-router/react-navigation";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { RoundButton } from "./Controls";
import { List, type Icon } from "./icons";

type Props = {
  children?: ReactNode;
  right?: { icon: Icon; label: string; onPress: () => void } | null;
  /** Shown just left of the right action, such as a folder's Git pill. */
  accessory?: ReactNode;
};

/** The floating header: the sidebar button, an optional centre title, an optional accessory, and one optional action. */
export function TopBar({ children, right = null, accessory = null }: Props) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + 6 }]}>
      <RoundButton icon={List} label="Open sidebar" onPress={() => navigation.dispatch(DrawerActions.openDrawer())} />
      <View style={styles.center}>{children}</View>
      {accessory}
      {right ? <RoundButton icon={right.icon} label={right.label} onPress={right.onPress} /> : accessory ? null : <View style={styles.spacer} />}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingBottom: 8, backgroundColor: "transparent" },
  center: { flex: 1, alignItems: "center", minWidth: 0 },
  spacer: { width: 44 },
});

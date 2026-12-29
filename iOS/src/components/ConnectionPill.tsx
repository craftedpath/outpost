import { StyleSheet, Text, View } from "react-native";
import type { ConnectionState } from "@/lib/types";
import { colors, fonts, type } from "@/theme";
import { MatrixLoader } from "./Motion";

export function connectionLabel(connection: ConnectionState) {
  switch (connection) {
    case "connected":
      return "Connected";
    case "mac-offline":
      return "Mac is offline";
    case "offline":
      return "Reconnecting…";
    case "revoked":
      return "No longer paired";
    case "unpaired":
      return "Not paired";
    default:
      return "Connecting…";
  }
}

/** The Mac's name with a live connection state, under screen titles. */
export function ConnectionPill({ name, connection }: { name: string; connection: ConnectionState }) {
  const connecting = connection === "connecting" || connection === "handshaking" || connection === "offline" || connection === "loading";
  const dotColor = connection === "connected" ? colors.success : connection === "revoked" ? colors.danger : colors.quiet;
  return (
    <View style={styles.row} accessibilityLabel={`${name}, ${connectionLabel(connection)}`}>
      {connecting ? <MatrixLoader dot={2} gap={1.5} /> : <View style={[styles.dot, { backgroundColor: dotColor }]} />}
      <Text style={styles.name} numberOfLines={1}>{name}</Text>
      <Text style={styles.state}>· {connectionLabel(connection)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 7 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  name: { flexShrink: 1, color: colors.inkSoft, fontFamily: fonts.medium, fontSize: type.body },
  state: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.body },
});

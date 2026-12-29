import * as Clipboard from "expo-clipboard";
import type { ErrorBoundaryProps } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "@/theme";

/**
 * Shown in place of the app when a screen throws while rendering, instead of
 * the Release build closing. The message and stack can be copied for a report.
 * System fonts only: this can render before Manrope has loaded.
 */
export function CrashScreen({ error, retry }: ErrorBoundaryProps) {
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState(false);
  const details = `${error?.name || "Error"}: ${error?.message || String(error)}\n\n${error?.stack || ""}`.trim();
  useEffect(() => {
    console.error(`Outpost render error: ${details}`);
    // An error before fonts load would otherwise stay behind the splash screen.
    void SplashScreen.hideAsync();
  }, [details]);
  return (
    <View style={[styles.screen, { paddingTop: insets.top + 24, paddingBottom: Math.max(insets.bottom, 16) }]}>
      <Text style={styles.title}>Outpost hit a problem</Text>
      <Text style={styles.body}>This screen failed to draw. Your chats on your Mac are fine.</Text>
      <ScrollView style={styles.details} contentContainerStyle={styles.detailsContent}>
        <Text style={styles.code} selectable>{details}</Text>
      </ScrollView>
      <View style={styles.actions}>
        <Pressable
          onPress={async () => {
            await Clipboard.setStringAsync(details);
            setCopied(true);
          }}
          style={({ pressed }) => [styles.button, styles.secondary, pressed && styles.pressed]}
        >
          <Text style={styles.secondaryText}>{copied ? "Copied" : "Copy details"}</Text>
        </Pressable>
        <Pressable onPress={() => { void retry(); }} style={({ pressed }) => [styles.button, styles.primary, pressed && styles.pressed]}>
          <Text style={styles.primaryText}>Try again</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, gap: 12, paddingHorizontal: 20, backgroundColor: colors.surface0 },
  title: { color: colors.ink, fontSize: 22, fontWeight: "600" },
  body: { color: colors.muted, fontSize: 16, lineHeight: 22 },
  details: { flex: 1, borderRadius: 14, backgroundColor: colors.surface1 },
  detailsContent: { padding: 14 },
  code: { color: colors.inkSoft, fontFamily: "Menlo", fontSize: 12, lineHeight: 18 },
  actions: { flexDirection: "row", gap: 10 },
  button: { flex: 1, height: 48, borderRadius: 24, alignItems: "center", justifyContent: "center" },
  secondary: { borderWidth: 1, borderColor: colors.line },
  primary: { backgroundColor: colors.ink },
  pressed: { opacity: 0.7 },
  secondaryText: { color: colors.ink, fontSize: 16, fontWeight: "500" },
  primaryText: { color: colors.surface0, fontSize: 16, fontWeight: "600" },
});

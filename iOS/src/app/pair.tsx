import { CameraView, useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CheckCircle, LockSimple, X } from "@/components/icons";
import { enterSoft, PressScale } from "@/components/Motion";
import { DomeMark } from "@/components/DomeMark";
import { outpost } from "@/lib/client";
import { PAIRING_LINK_PREFIX as PAIRING_PREFIX, decodePairingLink } from "@/lib/protocol";
import { colors, fonts, radius, type } from "@/theme";

type Stage = { kind: "scan" } | { kind: "pairing"; name: string } | { kind: "paired"; name: string } | { kind: "error"; message: string };

/** Scans the pairing QR code from Outpost Settings > Mobile on the Mac, or takes one from a deep link. */
export default function PairScreen() {
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ p?: string }>();
  const [permission, requestPermission] = useCameraPermissions();
  const [stage, setStage] = useState<Stage>({ kind: "scan" });
  const [manual, setManual] = useState(false);
  const [pasted, setPasted] = useState("");
  const handled = useRef(false);

  async function pair(link: string) {
    if (handled.current) return;
    handled.current = true;
    let name = "your Mac";
    try {
      name = decodePairingLink(link).name || name;
    } catch {
      // The name is only for the progress copy.
    }
    setStage({ kind: "pairing", name });
    if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const host = await outpost.pair(link);
      setStage({ kind: "paired", name: host.name });
      if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setTimeout(() => {
        // Land on the blank new chat for the Mac just paired, not a chat from before.
        if (router.canDismiss()) router.dismissAll();
        router.navigate("/");
      }, 1400);
    } catch (error) {
      setStage({ kind: "error", message: error instanceof Error ? error.message : "Pairing failed." });
      if (Platform.OS !== "web") void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    }
  }

  useEffect(() => {
    if (params.p) void pair(`${PAIRING_PREFIX}${params.p}`);
  }, [params.p]);

  function close() {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  function retry() {
    handled.current = false;
    setStage({ kind: "scan" });
  }

  return (
    <View style={styles.screen}>
      {stage.kind === "scan" && permission?.granted && !manual && Platform.OS !== "web" && (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={({ data }) => {
            if (typeof data === "string" && data.startsWith(PAIRING_PREFIX)) void pair(data);
          }}
        />
      )}
      <View style={[styles.overlay, { paddingTop: insets.top + 12, paddingBottom: insets.bottom + 24 }]}>
        <View style={styles.topBar}>
          <Pressable onPress={close} style={styles.closeButton} hitSlop={10} accessibilityLabel="Close">
            <X size={20} color={colors.ink} weight="bold" />
          </Pressable>
        </View>

        {stage.kind === "scan" && (
          <Animated.View entering={FadeIn.duration(300)} style={styles.center}>
            {!manual && permission?.granted && Platform.OS !== "web" ? (
              <View style={styles.frame}>
                <View style={[styles.corner, styles.cornerTL]} />
                <View style={[styles.corner, styles.cornerTR]} />
                <View style={[styles.corner, styles.cornerBL]} />
                <View style={[styles.corner, styles.cornerBR]} />
              </View>
            ) : manual || Platform.OS === "web" ? (
              <View style={styles.manual}>
                <Text style={styles.title}>Paste a pairing code</Text>
                <TextInput value={pasted} onChangeText={setPasted} placeholder="orbit://pair?p=…" placeholderTextColor={colors.quiet} style={styles.manualInput} autoCapitalize="none" autoCorrect={false} keyboardAppearance="dark" />
                <PressScale onPress={() => pasted.trim() && pair(pasted.trim())} style={styles.primaryButton}><Text style={styles.primaryButtonText}>Pair</Text></PressScale>
              </View>
            ) : (
              <View style={styles.manual}>
                <DomeMark size={88} />
                <Text style={styles.title}>Allow the camera</Text>
                <Text style={styles.body}>Outpost scans the pairing code shown on your Mac. Nothing else is recorded.</Text>
                <PressScale onPress={requestPermission} style={styles.primaryButton}><Text style={styles.primaryButtonText}>Continue</Text></PressScale>
              </View>
            )}
          </Animated.View>
        )}

        {stage.kind === "pairing" && (
          <Animated.View entering={FadeIn.duration(300)} style={styles.center}>
            <DomeMark size={96} working />
            <Text style={styles.title}>Pairing with {stage.name}…</Text>
            <Text style={styles.body}>Exchanging keys. Messages between this phone and your Mac are end-to-end encrypted.</Text>
          </Animated.View>
        )}

        {stage.kind === "paired" && (
          <Animated.View entering={enterSoft} style={styles.center}>
            <CheckCircle size={72} color={colors.ink} weight="fill" />
            <Text style={styles.title}>Paired with {stage.name}</Text>
          </Animated.View>
        )}

        {stage.kind === "error" && (
          <Animated.View entering={FadeInDown.duration(250)} style={styles.center}>
            <Text style={styles.title}>That didn't work</Text>
            <Text style={styles.body}>{stage.message}</Text>
            <PressScale onPress={retry} style={styles.primaryButton}><Text style={styles.primaryButtonText}>Scan again</Text></PressScale>
          </Animated.View>
        )}

        {stage.kind === "scan" && (
          <View style={styles.footer}>
            <View style={styles.hint}>
              <LockSimple size={16} color={colors.inkSoft} />
              <Text style={styles.hintText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>On your Mac, open Settings › Mobile</Text>
            </View>
            {Platform.OS !== "web" && (
              <Pressable onPress={() => setManual(!manual)} hitSlop={8} style={({ pressed }) => [styles.linkPill, pressed && styles.linkPillPressed]}>
                <Text style={styles.link}>{manual ? "Use the camera" : "Paste a code instead"}</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    </View>
  );
}

const CORNER = 34;
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface0 },
  overlay: { flex: 1, paddingHorizontal: 24, justifyContent: "space-between" },
  topBar: { flexDirection: "row", justifyContent: "flex-end" },
  closeButton: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(12, 12, 12, 0.6)" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 16 },
  frame: { width: 250, height: 250 },
  corner: { position: "absolute", width: CORNER, height: CORNER, borderColor: colors.ink },
  cornerTL: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 18 },
  cornerTR: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 18 },
  cornerBL: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 18 },
  cornerBR: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 18 },
  manual: { width: "100%", alignItems: "center", gap: 16 },
  manualInput: { width: "100%", minHeight: 50, paddingHorizontal: 16, borderRadius: radius.sm, backgroundColor: colors.surface4, color: colors.ink, fontFamily: fonts.mono, fontSize: 13 },
  title: { color: colors.ink, fontFamily: fonts.bold, fontSize: type.heading + 2, textAlign: "center" },
  body: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.body, lineHeight: 21, textAlign: "center", maxWidth: 320 },
  primaryButton: { minWidth: 200, height: 50, paddingHorizontal: 28, borderRadius: radius.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", marginTop: 8 },
  primaryButtonText: { color: colors.surface0, fontFamily: fonts.bold, fontSize: type.prose },
  footer: { alignItems: "center", gap: 16 },
  hint: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderRadius: radius.pill, backgroundColor: "rgba(12, 12, 12, 0.72)" },
  hintText: { flexShrink: 1, color: colors.inkSoft, fontFamily: fonts.medium, fontSize: type.body },
  linkPill: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.lineFaint },
  linkPillPressed: { backgroundColor: colors.fillQuiet },
  link: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.body },
});

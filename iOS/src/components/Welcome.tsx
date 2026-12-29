import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, fonts, radius, type } from "@/theme";
import { QrCode } from "./icons";
import { PressScale } from "./Motion";
import { DomeMark } from "./DomeMark";

/** Each line stays whole: text shrinks a little before it would wrap, and system text sizes stop where the screen still fits. */
const MAX_TEXT_SCALE = 1.3;
const ONE_LINE = { numberOfLines: 1, adjustsFontSizeToFit: true, minimumFontScale: 0.8, maxFontSizeMultiplier: MAX_TEXT_SCALE };

function Step({ number, children }: { number: number; children: string }) {
  return (
    <Text style={styles.step} {...ONE_LINE}>
      <Text style={styles.stepNumber}>{number}  </Text>{children}
    </Text>
  );
}

/** The first screen before any Mac is paired. */
export function Welcome() {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.welcome, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 28 }]}>
      <View style={styles.hero}>
        <Animated.View entering={FadeIn.duration(900)}>
          <DomeMark size={128} working />
        </Animated.View>
        <Animated.Text entering={FadeInDown.delay(250).duration(500)} style={styles.title} {...ONE_LINE}>Outpost, in your pocket</Animated.Text>
        <Animated.View entering={FadeInDown.delay(400).duration(500)} style={styles.body}>
          <Text style={styles.bodyLine} {...ONE_LINE}>Follow runs, answer approvals, and reply.</Text>
          <Text style={styles.bodyLine} {...ONE_LINE}>Your files and tools stay on your Mac.</Text>
        </Animated.View>
      </View>
      <Animated.View entering={FadeInDown.delay(600).duration(500)} style={styles.actions}>
        <View style={styles.steps}>
          <Step number={1}>On your Mac, open Outpost Settings.</Step>
          <Step number={2}>Go to Mobile, allow phone access.</Step>
          <Step number={3}>Show the pairing code and scan it.</Step>
        </View>
        <PressScale onPress={() => router.push("/pair")} style={styles.primaryButton}>
          <QrCode size={20} color={colors.surface0} weight="bold" />
          <Text style={styles.primaryButtonText} {...ONE_LINE}>Scan pairing code</Text>
        </PressScale>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  welcome: { flex: 1, backgroundColor: colors.surface0, paddingHorizontal: 28, justifyContent: "space-between" },
  hero: { flex: 1, alignItems: "center", justifyContent: "center", gap: 18 },
  title: { color: colors.ink, fontFamily: fonts.bold, fontSize: type.display + 4, letterSpacing: -0.8, textAlign: "center" },
  body: { width: "100%", maxWidth: 330 },
  bodyLine: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.prose, lineHeight: 24, textAlign: "center" },
  actions: { gap: 22 },
  steps: { gap: 10, padding: 18, borderRadius: radius.md, backgroundColor: colors.surface2 },
  step: { color: colors.inkSoft, fontFamily: fonts.regular, fontSize: type.body, lineHeight: 21 },
  stepNumber: { color: colors.quiet, fontFamily: fonts.semibold },
  primaryButton: { height: 50, borderRadius: radius.sm, backgroundColor: colors.ink, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  primaryButtonText: { color: colors.surface0, fontFamily: fonts.bold, fontSize: type.prose },
});

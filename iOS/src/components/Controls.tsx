import * as Haptics from "expo-haptics";
import { useEffect, type ComponentType, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { colors, fonts, radius, type } from "@/theme";
import { CaretRight, type Icon } from "./icons";
import { PressScale, SMOOTH_OUT } from "./Motion";

/** A round floating header button: --surface-popup with a hairline, like the desktop's popup chrome. */
export function RoundButton({ icon: IconComponent, label, onPress, style }: { icon: Icon; label: string; onPress: () => void; style?: StyleProp<ViewStyle> }) {
  return (
    <PressScale onPress={onPress} accessibilityLabel={label} hitSlop={6} scaleTo={0.92} style={[styles.round, style]}>
      <IconComponent size={20} color={colors.ink} />
    </PressScale>
  );
}

/** The desktop toggle: --toggle-on (the accent) with an accent-ink thumb when on. */
export function Toggle({ value, onChange, label }: { value: boolean; onChange: (next: boolean) => void; label: string }) {
  const progress = useSharedValue(value ? 1 : 0);
  useEffect(() => {
    progress.value = withTiming(value ? 1 : 0, { duration: 150, easing: SMOOTH_OUT });
  }, [progress, value]);
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(progress.value, [0, 1], [colors.surface3, colors.accent]) }));
  const thumb = useAnimatedStyle(() => ({
    transform: [{ translateX: progress.value * 18 }],
    backgroundColor: interpolateColor(progress.value, [0, 1], [colors.muted, colors.accentInk]),
  }));
  return (
    <Pressable
      onPress={() => {
        if (Platform.OS !== "web") void Haptics.selectionAsync();
        onChange(!value);
      }}
      accessibilityRole="switch"
      accessibilityState={{ checked: value }}
      accessibilityLabel={label}
      hitSlop={8}
    >
      <Animated.View style={[styles.track, track]}>
        <Animated.View style={[styles.thumb, thumb]} />
      </Animated.View>
    </Pressable>
  );
}

/** A grouped settings card. Rows inside it are separated by inset hairlines. */
export function Group({ title, children, footer }: { title?: string; children: ReactNode; footer?: string }) {
  return (
    <View style={styles.groupWrap}>
      {title ? <Text style={styles.groupTitle}>{title}</Text> : null}
      <View style={styles.group}>{children}</View>
      {footer ? <Text style={styles.groupFooter}>{footer}</Text> : null}
    </View>
  );
}

type RowProps = {
  icon?: ComponentType<{ size?: number; color?: string }>;
  title: string;
  detail?: string;
  value?: string;
  /** Danger is for destructive rows; accent marks Full access, as the desktop does. */
  tone?: "default" | "danger" | "accent";
  first?: boolean;
  chevron?: boolean;
  trailing?: ReactNode;
  onPress?: () => void;
};

export function Row({ icon: IconComponent, title, detail, value, tone = "default", first = false, chevron = false, trailing, onPress }: RowProps) {
  const color = tone === "danger" ? colors.danger : tone === "accent" ? colors.accent : colors.ink;
  const content = (
    <View style={styles.row}>
      {IconComponent ? <IconComponent size={21} color={tone === "default" ? colors.muted : color} /> : null}
      <View style={[styles.rowBody, !first && styles.rowDivider]}>
        <View style={styles.rowText}>
          <Text style={[styles.rowTitle, { color }]} numberOfLines={1}>{title}</Text>
          {detail ? <Text style={styles.rowDetail} numberOfLines={2}>{detail}</Text> : null}
        </View>
        {value ? <Text style={styles.rowValue} numberOfLines={1}>{value}</Text> : null}
        {trailing}
        {chevron ? <CaretRight size={16} color={colors.quiet} /> : null}
      </View>
    </View>
  );
  if (!onPress) return content;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => pressed && styles.rowPressed}>
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  round: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: colors.popup, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  track: { width: 46, height: 28, borderRadius: 14, padding: 3 },
  thumb: { width: 22, height: 22, borderRadius: 11 },
  groupWrap: { gap: 8 },
  groupTitle: { color: colors.quiet, fontFamily: fonts.medium, fontSize: type.body, paddingHorizontal: 20 },
  group: { borderRadius: radius.lg, backgroundColor: colors.surface1, overflow: "hidden" },  groupFooter: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption, lineHeight: 17, paddingHorizontal: 20 },
  row: { flexDirection: "row", alignItems: "center", gap: 14, paddingLeft: 18 },
  rowBody: { flex: 1, minHeight: 58, flexDirection: "row", alignItems: "center", gap: 10, paddingRight: 18, paddingVertical: 12 },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontFamily: fonts.medium, fontSize: type.prose },
  rowDetail: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption, lineHeight: 17 },
  rowValue: { maxWidth: 160, color: colors.quiet, fontFamily: fonts.regular, fontSize: type.body },
  rowPressed: { backgroundColor: colors.fillQuiet },
});

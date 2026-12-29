import { createContext, useContext } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors, fonts, radius, type } from "@/theme";

// Undefined for past turns, null while the latest turn is busy or offline.
export const ReplyContext = createContext<((text: string) => void) | null | undefined>(undefined);

export function ReplyButtons({ options, complete }: { options: string[]; complete: boolean }) {
  const send = useContext(ReplyContext);
  if (send === undefined) return null;
  const disabled = !complete || !send;
  return (
    <View style={styles.group}>
      {options.map(option => (
        <Pressable key={option} accessibilityRole="button" accessibilityState={{ disabled }}
          disabled={disabled} onPress={() => send?.(option)}
          style={({ pressed }) => [styles.button, pressed && styles.pressed, disabled && styles.disabled]}>
          <Text style={styles.label}>{option}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  button: { maxWidth: "100%", minHeight: 44, paddingHorizontal: 16, paddingVertical: 10, justifyContent: "center", borderRadius: radius.sm, backgroundColor: colors.surface1 },
  pressed: { backgroundColor: colors.surface3 },
  disabled: { opacity: 0.55 },
  label: { fontFamily: fonts.semibold, color: colors.ink, fontSize: type.body },
});

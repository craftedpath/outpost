import { router } from "expo-router";
import { Pressable, ScrollView, Text, View } from "react-native";
import { outpost, useOutpost } from "@/lib/client";
import { homeSections, threadState } from "@/lib/places";
import { shortAge } from "@/lib/format";
import { colors, fonts } from "@/theme";
import { ThreadStatusMark } from "./ThreadStatusMark";

export function HomeActivity() {
  const state = useOutpost();
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
      {homeSections(state.places).map(
        ({ label, rows }) =>
          rows.length > 0 && (
            <View key={label} style={{ marginTop: 22 }}>
              <Text style={{ color: colors.ink, fontFamily: fonts.bold, fontSize: 21, marginBottom: 7 }}>{label}</Text>
              {rows.map(({ place, thread }) => (
                <Pressable
                  key={thread.key}
                  accessibilityRole="button"
                  onPress={() => {
                    outpost.setPlace(place.id);
                    router.navigate({ pathname: "/thread/[key]", params: { key: thread.key, lineage: thread.lineage } });
                  }}
                  style={({ pressed }) => ({
                    paddingVertical: 12,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    borderBottomWidth: 0.5,
                    borderColor: colors.line,
                    opacity: pressed ? 0.5 : 1,
                  })}
                >
                  <ThreadStatusMark state={threadState(thread)} />
                  <View style={{ flex: 1, gap: 4 }}>
                    <Text numberOfLines={2} style={{ color: colors.ink, fontFamily: fonts.semibold, fontSize: 16 }}>
                      {thread.title}
                    </Text>
                    <Text numberOfLines={1} style={{ color: colors.muted, fontFamily: fonts.medium, fontSize: 13 }}>
                      {place.name}
                      {thread.status === "approval" ? " · Approval requested" : thread.status === "input" ? " · Question" : ""}
                    </Text>
                    {!!thread.preview && thread.preview !== thread.title && (
                      <Text numberOfLines={2} style={{ fontSize: 14, color: colors.inkSoft }}>
                        {thread.preview}
                      </Text>
                    )}
                  </View>
                  <Text style={{ color: colors.muted }}>{shortAge(thread.updatedAt, Date.now())}</Text>
                </Pressable>
              ))}
            </View>
          ),
      )}
    </ScrollView>
  );
}

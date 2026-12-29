import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { Platform, ScrollView, StyleSheet } from "react-native";
import { Group, Row } from "@/components/Controls";
import { AgentIcon } from "@/components/AgentIcon";
import { Check, FolderOpen } from "@/components/icons";
import { SheetHeader } from "@/components/SheetHeader";
import { currentPlace } from "@/components/Sidebar";
import { outpost, useOutpost } from "@/lib/client";
import { shortPath } from "@/lib/format";
import { colors } from "@/theme";

/** Where a new chat runs: Agent for Work, or a folder for Code. Same list as the desktop picker. */
export default function PlaceSheet() {
  const state = useOutpost();
  const selected = currentPlace(state.places, state.placeId);
  const agent = (state.places || []).filter((place) => place.kind === "agent");
  const folders = (state.places || []).filter((place) => place.kind === "folder");

  function choose(placeId: string) {
    if (Platform.OS !== "web" && state.haptics) void Haptics.selectionAsync();
    outpost.setPlace(placeId);
    router.back();
  }

  const check = (id: string) => (selected?.id === id ? <Check size={18} color={colors.ink} weight="bold" /> : null);
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <SheetHeader title="Start in" />
      <Group>
        {agent.map((place, index) => (
          <Row key={place.id} first={index === 0} icon={AgentIcon} title="Agent" detail="Works across your Projects and tools" trailing={check(place.id)} onPress={() => choose(place.id)} />
        ))}
      </Group>
      {folders.length > 0 && (
        <Group title="Folders">
          {folders.map((place, index) => (
            <Row key={place.id} first={index === 0} icon={FolderOpen} title={place.name} detail={shortPath(place.path)} trailing={check(place.id)} onPress={() => choose(place.id)} />
          ))}
        </Group>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.modal },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 22 },
});

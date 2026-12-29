import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, Platform, ScrollView, StyleSheet } from "react-native";
import Animated, { FadeInLeft, FadeInRight } from "react-native-reanimated";
import { Group, Row, Toggle } from "@/components/Controls";
import { Check } from "@/components/icons";
import { SheetHeader } from "@/components/SheetHeader";
import { outpost, resolveModelChoice, useOutpost, useThread, type ModelSettings } from "@/lib/client";
import { effortLabel, supportsFast } from "@/lib/models";
import type { Catalog, ModelChoice } from "@/lib/types";
import { colors } from "@/theme";

type Page = "models" | "effort" | "provider";

const TITLES: Record<Page, string> = { models: "Select model", effort: "Effort", provider: "Provider" };

function ModelRows({ group, choice, onPick }: { group: Catalog["groups"][number]; choice: ModelChoice; onPick: (next: ModelSettings) => void }) {
  return group.models.map((model, index) => (
    <Row
      key={model.value}
      first={index === 0}
      title={model.label}
      detail={model.detail}
      trailing={group.id === choice.providerId && model.value === choice.model ? <Check size={18} color={colors.ink} weight="bold" /> : null}
      onPress={() => onPick({ providerId: group.id, model: model.value })}
    />
  ));
}

/**
 * The composer's model sheet. The first page lists one provider's models, with
 * Effort and Provider as rows that open their own page inside the sheet.
 * Picking a model applies it and closes the sheet. Picking an effort applies
 * it and returns to the first page; picking a provider only switches which
 * models that page lists.
 */
export default function ModelSheet() {
  const { key = "", page: initialPage } = useLocalSearchParams<{ key?: string; page?: Page }>();
  const state = useOutpost();
  const { thread } = useThread(key);
  const choice = resolveModelChoice(state, thread, key);
  const catalog = state.catalog;
  // Development only: orbit:///model?key=...&page=effort opens a page, for simulator screenshots.
  const [page, setPage] = useState<Page>(__DEV__ && initialPage ? initialPage : "models");
  const [forward, setForward] = useState(true);
  const groups = catalog?.groups || [];
  const [providerId, setProviderId] = useState(choice?.providerId || "");
  const provider = groups.find((group) => group.id === providerId) || groups.find((group) => group.id === choice?.providerId) || groups[0];
  const fastOption = catalog?.speeds?.find((option) => option.value === "fast");

  function go(next: Page) {
    setForward(next !== "models");
    setPage(next);
  }

  function change(next: ModelSettings) {
    if (Platform.OS !== "web" && state.haptics) void Haptics.selectionAsync();
    outpost.setModel(key, next).catch((failure) => {
      Alert.alert("Could not change the model", failure instanceof Error ? failure.message : "Your Mac did not respond.");
    });
  }

  function pickModel(next: ModelSettings) {
    change(next);
    router.back();
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <SheetHeader title={TITLES[page]} onBack={page === "models" ? undefined : () => go("models")} />
        {choice && catalog ? (
          <Animated.View key={page} entering={(forward ? FadeInRight : FadeInLeft).duration(200)} style={styles.page}>
            {page === "models" && (
              <>
                {provider ? <Group><ModelRows group={provider} choice={choice} onPick={pickModel} /></Group> : null}
                <Group>
                  <Row first title="Effort" value={effortLabel(choice, catalog)} chevron onPress={() => go("effort")} />
                </Group>
                {supportsFast(choice, catalog) && (
                  <Group>
                    <Row first title={fastOption?.label || "Fast"} detail={fastOption?.detail} trailing={<Toggle value={choice.speed === "fast"} onChange={(on) => change({ speed: on ? "fast" : "standard" })} label="Fast" />} />
                  </Group>
                )}
                {groups.length > 1 && provider && (
                  <Group>
                    <Row first title="Provider" value={provider.label} chevron onPress={() => go("provider")} />
                  </Group>
                )}
              </>
            )}
            {page === "effort" && (
              <Group>
                {catalog.efforts.map((option, index) => (
                  <Row
                    key={option.value}
                    first={index === 0}
                    title={option.label}
                    detail={option.detail}
                    trailing={option.value === choice.effort ? <Check size={18} color={colors.ink} weight="bold" /> : null}
                    onPress={() => {
                      change({ effort: option.value });
                      go("models");
                    }}
                  />
                ))}
              </Group>
            )}
            {page === "provider" && (
              <Group>
                {groups.map((group, index) => (
                  <Row
                    key={group.id}
                    first={index === 0}
                    title={group.label}
                    detail={group.models.map((model) => model.label).join(", ")}
                    trailing={group.id === provider?.id ? <Check size={18} color={colors.ink} weight="bold" /> : null}
                    onPress={() => {
                      if (Platform.OS !== "web" && state.haptics) void Haptics.selectionAsync();
                      setProviderId(group.id);
                      go("models");
                    }}
                  />
                ))}
              </Group>
            )}
          </Animated.View>
        ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.modal },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 14 },
  page: { gap: 18 },
});

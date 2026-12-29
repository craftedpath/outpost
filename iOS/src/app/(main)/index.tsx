import {HomeActivity} from "@/components/HomeActivity";
import {homeSections} from "@/lib/places";
import {CalendarBlank} from "@/components/icons";
import { router, useLocalSearchParams, useNavigation } from "expo-router";
import { DrawerActions } from "expo-router/react-navigation";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Composer } from "@/components/Composer";
import { GitPill, useCodeStatus } from "@/components/GitPill";
import { connectionLabel } from "@/components/ConnectionPill";
import { PlacePill } from "@/components/PlacePill";
import { currentPlace } from "@/components/Sidebar";
import { DomeMark } from "@/components/DomeMark";
import { MatrixLoader } from "@/components/Motion";
import { TopBar } from "@/components/TopBar";
import { Welcome } from "@/components/Welcome";
import { newThreadKey, outpost, resolveModelChoice, useOutpost } from "@/lib/client";
import { resolveRunPlace } from "@/lib/runPlace";
import { colors, fonts, type } from "@/theme";

function greeting(name: string, hour = new Date().getHours()) {
  const part = hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  return name ? `${part}, ${name}` : part;
}

/** The blank slate: a new chat in the sidebar's place, with the composer ready. */
export default function Home() {
  const state = useOutpost();
  const insets = useSafeAreaInsets();
  const [error, setError] = useState("");
  const navigation = useNavigation();
  const { drawer,compose } = useLocalSearchParams<{ drawer?: string;compose?:string }>();
  const shownPlace = currentPlace(state.places, state.placeId);
  const folderId = shownPlace?.kind === "folder" ? shownPlace.id : "";
  const gitStatus = useCodeStatus(folderId, state.connection === "connected");

  // Development only: orbit:///?drawer=1 opens the sidebar, for screenshots from the simulator.
  useEffect(() => {
    if (__DEV__ && drawer === "1") navigation.dispatch(DrawerActions.openDrawer());
  }, [drawer, navigation]);

  if (state.connection === "loading") {
    return <View style={styles.loading}><DomeMark size={56} working /></View>;
  }
  if (!state.host) return <Welcome />;

  const place = currentPlace(state.places, state.placeId);
  const key = place ? newThreadKey(place.id) : "";
  const model = key ? resolveModelChoice(state, null, key) : null;
  const connected = state.connection === "connected";
  const connecting = state.connection === "connecting" || state.connection === "handshaking" || state.connection === "offline";

  async function send(text: string, modifier:boolean, photo?:string) {
    setError("");
    try {
      const result = await outpost.sendMessage(key, text,modifier,photo);
      // No lineage yet: the screen takes the new chat's first message as its own.
      router.navigate({ pathname: "/thread/[key]", params: { key: result.key, lineage: "" } });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not send.");
      throw failure;
    }
  }

  return (
    <View style={styles.screen}>
      <TopBar right={{icon:CalendarBlank,label:"Today and Projects",onPress:()=>router.push("/today" as never)}} accessory={folderId ? <GitPill placeId={folderId} status={gitStatus} /> : null} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {!connected && !!state.syncedAt && <Text style={[styles.statusText,{textAlign:"center"}]}>{connectionLabel(state.connection)} · Last synced {new Date(state.syncedAt).toLocaleString()}</Text>}
        {homeSections(state.places).some(s=>s.rows.length)?<HomeActivity/>:<View style={styles.hero}>
          <Animated.View entering={FadeIn.duration(500)} style={styles.heroInner}>
            <DomeMark size={56} working />
            <Text style={styles.greeting}>{greeting(state.catalog?.userName || "")}</Text>
            {!connected && (
              <View style={styles.status}>
                {connecting ? <MatrixLoader dot={2} gap={1.5} /> : <View style={[styles.dot, state.connection === "revoked" && { backgroundColor: colors.danger }]} />}
                <Text style={styles.statusText}>{state.connection === "mac-offline" ? `${state.host.name} is offline` : connectionLabel(state.connection)}</Text>
              </View>
            )}
          </Animated.View>
        </View>}
        <View style={[styles.composerArea, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          {error ? <Text style={styles.error}>{error}</Text> : null}
          {place ? (
            <View style={styles.placeRow}>
              <PlacePill name={place.kind === "agent" ? "Agent" : place.name} kind={place.kind} onPress={() => router.push("/place")} disabled={!connected} />
            </View>
          ) : null}
          <Composer autoFocus={compose==="1"} key={state.host.id+key+state.cacheEpoch}
            placeholder={place?.kind === "folder" ? `Ask Outpost in ${place.name}` : "Ask Outpost anything"}
            disabled={!connected || !place}
            running={false}
            model={model}
            catalog={state.catalog}
            runPlace={resolveRunPlace(state, null, key)}
            threadKey={key}
            onSend={send}
            onStop={async () => {}}
          />
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface0 },
  flex: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface0 },
  hero: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 32 },
  heroInner: { alignItems: "center", gap: 14 },
  greeting: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.display, letterSpacing: -0.6, textAlign: "center" },
  status: { flexDirection: "row", alignItems: "center", gap: 7 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.quiet },
  statusText: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.body },
  composerArea: { gap: 10, paddingTop: 6 },
  placeRow: { paddingHorizontal: 10 },
  error: { color: colors.danger, fontFamily: fonts.regular, fontSize: type.caption, textAlign: "center", paddingHorizontal: 20 },
});

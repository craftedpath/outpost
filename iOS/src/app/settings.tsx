import {configure,options,phone,usePhone} from "@/lib/phone";
import Constants from "expo-constants";
import { router } from "expo-router";
import { Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { connectionLabel } from "@/components/ConnectionPill";
import { Group, Row, Toggle } from "@/components/Controls";
import { Check, Info, Plus, SignOut, Vibrate } from "@/components/icons";
import { SheetHeader } from "@/components/SheetHeader";
import { outpost, useOutpost } from "@/lib/client";
import { colors, fonts, radius, type } from "@/theme";

function initials(name: string) {
  return name.replace(/[’']s\b/g, "").split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase()).join("") || "M";
}

function showSecurity() {
  Alert.alert(
    "End-to-end encrypted",
    "This phone and your Mac agree on keys with a Noise handshake when you pair. Your phone connects straight to your Mac over Wi-Fi, Tailscale, or your own relay. No Outpost server sits in the middle. Outpost caches recent chats and drafts on this phone, and photos you send travel directly to your paired Mac.",
  );
}

export default function Settings() {
  const state = useOutpost();
  const host = state.host;
  const prefs=usePhone();
  const id=host?.id??"";
  const config=options(id);
  const others = state.hosts.filter((item) => item.id !== host?.id);

  function editAddress() {
    if (!host) return;
    if (typeof Alert.prompt === "function") {
      Alert.prompt(
        "Mac address",
        "Enter your Mac's Wi-Fi, Tailscale, tunnel, or self-hosted relay URL (ws:// or wss://).",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Save",
            onPress: (value?: string) => {
              if (!value?.trim()) return;
              void outpost.updateHostAddress(host.id, value).catch((error) => {
                Alert.alert("Invalid address", error instanceof Error ? error.message : "Could not update address.");
              });
            },
          },
        ],
        "plain-text",
        host.relayUrl,
      );
    } else {
      Alert.alert("Mac address", host.relayUrl);
    }
  }

  function forget() {
    if (!host) return;
    Alert.alert(`Forget ${host.name}?`, "This phone stops connecting to it. To use it again, pair from Outpost Settings on that Mac. You can also remove this phone there.", [
      { text: "Cancel", style: "cancel" },
      { text: "Forget", style: "destructive", onPress: () => { void outpost.forget(host.id).then(() => router.back()); } },
    ]);
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <SheetHeader title="Settings" right={{ icon: Info, label: "About encryption", onPress: showSecurity }} />

      {host && (
        <Group>
          <View style={styles.mac}>
            <View style={styles.avatar}><Text style={styles.avatarText}>{initials(host.name)}</Text></View>
            <View style={styles.macText}>
              <Text style={styles.macName} numberOfLines={1}>{host.name}</Text>
              <View style={styles.macStatus}>
                <View style={[styles.dot, { backgroundColor: state.connection === "connected" ? colors.success : state.connection === "revoked" ? colors.danger : colors.quiet }]} />
                <Text style={styles.macState}>{connectionLabel(state.connection)}</Text>
              </View>
            </View>
          </View>
          <Row title="Connection address" detail={host.relayUrl} onPress={editAddress} />
          {others.map((item) => (
            <Row key={item.id} title={item.name} detail="Tap to switch" onPress={() => outpost.switchHost(item.id)} />
          ))}
          <Row icon={Plus} title="Pair another Mac" onPress={() => router.push("/pair")} />
        </Group>
      )}

      <Group title="Activity" footer={state.catalog?.mobileTools?"Long press a running chat to get a completion alert.":"Update Outpost on your Mac for background alerts and remote updates."}>
        <Row first title="Questions and approvals" trailing={<Toggle label="Push notifications" value={config.alerts} onChange={async next=>{
          if(next && !await phone("notify")){ Alert.alert("Allow notifications for Outpost in Settings.");return }
          await configure(id,{alerts:next});
        }}/>}/>
        <Row title="Live Activities" trailing={<Toggle label="Live Activities" value={config.live} onChange={live=>void configure(id,{live})}/>}/>
      </Group>
      <Group title="Privacy" footer="Recent chats and drafts are cached on this phone. Clearing them keeps your pairing. Open chats sync again when connected.">
        <Row first title="Lock Outpost" detail="Face ID or device passcode" trailing={<Toggle label="Lock Outpost" value={prefs.lock} onChange={async next=>{if(await phone("unlock"))await configure(id,{},next)}}/>}/>
        <Row title="Clear cached chats and drafts" tone="danger" onPress={()=>Alert.alert("Clear local history?", "This removes saved drafts and cached chats for this Mac.",[{text:"Cancel"},{text:"Clear",style:"destructive",onPress:()=>void outpost.clearHistory()}])}/>
      </Group>
      <Group title="App">
        <Row first icon={Vibrate} title="Haptic feedback" detail="A tap when a chat finishes or needs you" trailing={<Toggle value={state.haptics} onChange={(next) => outpost.setHaptics(next)} label="Haptic feedback" />} />
      </Group>

      {host && (
        <Group>
          <Row first icon={SignOut} title={`Forget ${host.name}`} tone="danger" onPress={forget} />
        </Group>
      )}

      <Text style={styles.version}>Outpost for iPhone {Constants.expoConfig?.version || ""}</Text>
      {state.hosts.length > 1 && host ? <View style={styles.activeHint}><Check size={12} color={colors.quiet} /><Text style={styles.activeHintText}>Connected to {host.name}</Text></View> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.modal },
  content: { paddingHorizontal: 16, paddingBottom: 48, gap: 24 },
  mac: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 18, paddingVertical: 16 },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface3 },
  avatarText: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.title },
  macText: { flex: 1, gap: 4 },
  macName: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.title },
  macStatus: { flexDirection: "row", alignItems: "center", gap: 7 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  macState: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.body },
  version: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption, textAlign: "center" },
  activeHint: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, marginTop: -16, borderRadius: radius.pill },
  activeHintText: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption },
});

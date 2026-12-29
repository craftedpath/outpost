import { useEffect, useRef, useState, type ReactNode } from "react";
import { Alert, AppState, Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { outpost, useOutpost } from "@/lib/client";
import { configure, loadOptions, options, phone, receiveShare, usePhone } from "@/lib/phone";
import { homeSections } from "@/lib/places";
import { colors } from "@/theme";

export function PhoneSession({ children }: { children: ReactNode }) {
  const state = useOutpost();
  const prefs = usePhone();
  const [locked, setLocked] = useState(true);
  const [foreground, setForeground] = useState(AppState.currentState !== "background");
  const [route, setRoute] = useState("");
  const last = useRef("");
  const id = state.host?.id ?? "";
  const { live, alerts, watched } = options(id);
  useEffect(() => {
    void loadOptions().catch(() => Alert.alert("Unlock your phone and reopen Outpost."));
    const listener = AppState.addEventListener("change", (next) => {
      setForeground(next === "active");
      if (next === "background") {
        setLocked(true);
        void phone("stopSpeech");
      }
    });
    return () => listener.remove();
  }, []);
  const blocked = !prefs.ready || (prefs.lock && locked);
  useEffect(() => {
    if (!prefs.ready || state.connection === "loading") return;
    if (!id) {
      void phone("sync");
      return;
    }
    if (!foreground || blocked || !state.placesFresh || !state.places || state.connection !== "connected") return;
    const [waiting, running] = homeSections(state.places);
    const sync = () => void phone("sync", { host: id, live, running: running.rows.length, waiting: waiting.rows.length });
    sync();
    const next = watched.filter((lineage) => [...waiting.rows, ...running.rows].some((r) => r.thread.lineage === lineage));
    if (next.length !== watched.length) void configure(id, { watched: next });
    // The foreground app can refresh locally even when push delivery is delayed.
    if (live && running.rows.length + waiting.rows.length > 0) {
      const timer = setInterval(sync, 120_000);
      return () => clearInterval(timer);
    }
  }, [id, state.places, state.placesFresh, state.connection, foreground, blocked, live, prefs.ready, watched]);
  useEffect(() => {
    if (!foreground || blocked || !id) return;
    let cancelled = false;
    last.current = "";
    const poll = async () => {
      const data = await phone("inbox");
      if (!data || cancelled) return;
      if (data.route) setRoute(data.route);
      if (JSON.stringify(data.share) !== JSON.stringify(prefs.share)) receiveShare(data.share);
      if (!state.catalog?.mobileTools || state.connection !== "connected") return;
      const registration = {
        token: alerts ? data.token : "",
        activity: live ? data.activity : "",
        watched: alerts ? watched : [],
        host: id,
      };
      const key = JSON.stringify(registration);
      if (last.current === key) return;
      last.current = key;
      outpost.mobile("phone.register", registration).catch(() => {
        last.current = "";
      });
    };
    void poll();
    const timer = setInterval(poll, 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [foreground, blocked, id, alerts, live, watched, state.connection, state.catalog?.mobileTools, prefs.share]);
  useEffect(() => {
    if (!route || blocked || !foreground || state.connection !== "connected" || !state.places || !state.placesFresh) return;
    const [host, lineage] = route.split("|");
    if (host !== id) {
      if (state.hosts.some((h) => h.id === host)) void outpost.switchHost(host);
      else setRoute("");
      return;
    }
    const target = state.places.flatMap((p) => p.threads).find((t) => t.lineage === lineage);
    setRoute("");
    if (target) router.navigate({ pathname: "/thread/[key]", params: { key: target.key, lineage } });
    else router.navigate("/");
  }, [route, blocked, foreground, id, state.connection, state.places, state.placesFresh, state.hosts]);
  if (!prefs.ready) return null;
  if (blocked)
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface0 }}>
        <Pressable
          accessibilityRole="button"
          onPress={async () => {
            if (await phone("unlock")) setLocked(false);
          }}
        >
          <Text style={{ fontSize: 19, padding: 22, color: colors.ink }}>Unlock Outpost</Text>
        </Pressable>
      </View>
    );
  return <>{children}</>;
}

import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SheetHeader } from "@/components/SheetHeader";
import { Row } from "@/components/Controls";
import { Plus } from "@/components/icons";
import { outpost, useOutpost } from "@/lib/client";
import { colors, fonts } from "@/theme";

type Project = { id: string; name: string };
type Todo = {
  id: string;
  title: string;
  project?: string;
  due?: string;
  today: boolean;
  completed: boolean;
  canComplete: boolean;
};
type Work = { projects: Project[]; tasks: Todo[]; name: string };
export default function Today() {
  const { host, connection, catalog } = useOutpost();
  const [project, setProject] = useState<Project>();
  const [work, setWork] = useState<Work>();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const available = connection === "connected" && catalog?.mobileTools;
  async function load(action?: string, id?: string) {
    if (!available || busy) return;
    setBusy(true);
    setError("");
    try {
      const projectId = project?.id;
      if (action) {
        await outpost.mobile("phone.workspace", { action, id, projectId, title });
        if (action === "add") setTitle("");
        if (action === "start") Alert.alert("Sent to Outpost", "Follow the run in Agent.");
      }
      setWork(await outpost.mobile<Work>("phone.workspace", { projectId }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    setWork(undefined);
    void load();
  }, [project, available, host?.id]);
  function open(t: Todo) {
    Alert.alert(t.title, [t.project, t.due].filter(Boolean).join(" · "), [
      { text: "Run with Outpost", onPress: () => void load("start", t.id) },
      ...(t.canComplete ? [{ text: "Mark complete", onPress: () => void load("finish", t.id) }] : []),
      { text: "Cancel", style: "cancel" },
    ]);
  }
  return (
    <SafeAreaView style={{ flex: 1, paddingHorizontal: 18 }}>
      <SheetHeader
        title={project?.name ?? "Today"}
        onBack={
          project
            ? () => {
                if (!busy) setProject(undefined);
              }
            : undefined
        }
      />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={busy} onRefresh={() => void load()} />}
      >
        {!available && (
          <Text style={{ color: colors.muted }}>
            {connection !== "connected"
              ? "Connect to your Mac to see your workspace."
              : "Update Outpost on your Mac to use Today and Projects."}
          </Text>
        )}
        {!!error && <Text style={{ color: colors.danger }}>{error}</Text>}
        {available && work && (
          <>
            {!project && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 14 }}>
                <TextInput
                  value={title}
                  onChangeText={setTitle}
                  maxLength={200}
                  editable={!busy}
                  placeholder={"Add a " + work.name}
                  placeholderTextColor={colors.muted}
                  style={{
                    flex: 1,
                    backgroundColor: colors.surface1,
                    borderRadius: 14,
                    padding: 14,
                    color: colors.ink,
                    fontSize: 16,
                  }}
                  onSubmitEditing={() => {
                    if (title.trim()) void load("add");
                  }}
                />
                <Pressable
                  accessibilityLabel="Add"
                  disabled={busy || !title.trim()}
                  style={{ padding: 10 }}
                  onPress={() => void load("add")}
                >
                  {busy ? <ActivityIndicator /> : <Plus size={24} color={title.trim() ? colors.ink : colors.muted} />}
                </Pressable>
              </View>
            )}
            {(project ? ["Open work"] : ["Today and this week", "Projects", "Other open work"]).map((label) => {
              const tasks = work.tasks.filter((t) => !t.completed && (project || t.today === (label === "Today and this week")));
              return (
                <View key={label} style={{ marginVertical: 12 }}>
                  <Text style={{ color: colors.ink, fontFamily: fonts.bold, fontSize: 19, marginBottom: 10 }}>{label}</Text>
                  {label === "Projects" ? (
                    work.projects.map((p) => (
                      <Row title={p.name} key={p.id} chevron onPress={busy ? undefined : () => setProject(p)} />
                    ))
                  ) : tasks.length ? (
                    tasks.map((t) => (
                      <Row
                        key={t.id}
                        title={t.title}
                        detail={[t.project, t.due].filter(Boolean).join(" · ")}
                        onPress={busy ? undefined : () => open(t)}
                        chevron
                      />
                    ))
                  ) : (
                    <Text style={{ color: colors.muted }}>Nothing pending</Text>
                  )}
                </View>
              );
            })}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

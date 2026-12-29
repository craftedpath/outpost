import * as Haptics from "expo-haptics";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeInLeft, FadeInRight } from "react-native-reanimated";
import { Group, Row } from "@/components/Controls";
import { useCodeStatus } from "@/components/GitPill";
import { GitBranch, Play } from "@/components/icons";
import { PressScale } from "@/components/Motion";
import { SheetHeader } from "@/components/SheetHeader";
import { outpost, useOutpost } from "@/lib/client";
import { checkLegacyStatus, commitPaths, MAX_DIFF_LINES, prepareReview, reviewToken, type GitReview } from "@/lib/mobileGit";
import type { GitDiff, GitFile, RunGroup } from "@/lib/types";
import { colors, fonts, radius, type } from "@/theme";

/** desktop/src/codeChanges.js CHANGE_STATUS_LABELS, with the Changes panel's colors. */
const STATUS_LETTERS: Record<string, string> = { modified: "M", added: "A", deleted: "D", renamed: "R", copied: "C", typechange: "T", untracked: "U", conflicted: "!" };

function statusColor(status: string) {
  if (status === "added" || status === "untracked") return colors.success;
  if (status === "deleted" || status === "conflicted") return colors.danger;
  if (status === "modified" || status === "renamed") return colors.accent;
  return colors.quiet;
}

function splitPath(path: string) {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? { name: path, folder: "" } : { name: path.slice(slash + 1), folder: path.slice(0, slash) };
}

function DiffLines({ patch }: { patch: string }) {
  // File headers repeat what the page title says; hunks and lines stay.
  const lines = patch.split("\n").filter((line) => !/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode|similarity index|rename (from|to) )/.test(line));
  const shown = lines.slice(0, MAX_DIFF_LINES);
  return (
    <View style={styles.diff}>
      {shown.map((line, index) => {
        const hunk = line.startsWith("@@");
        const added = !hunk && line.startsWith("+");
        const removed = !hunk && line.startsWith("-");
        return (
          <Text key={index} style={[styles.diffLine, hunk && styles.diffHunk, added && styles.diffAdded, removed && styles.diffRemoved]}>{line || " "}</Text>
        );
      })}
      {lines.length > shown.length ? <Text style={styles.diffNote}>Showing the first {MAX_DIFF_LINES} lines.</Text> : null}
    </View>
  );
}

type Page = { kind: "main" } | { kind: "changes" } | { kind: "diff"; file: GitFile };

/**
 * A folder's code tools from the phone: its branch, its changed files and
 * their diffs, and the commands the desktop's Run picker offers. Running one
 * opens a Terminal tab for it on the Mac.
 */
export default function CodeSheet() {
  const { placeId = "", file: qaFile } = useLocalSearchParams<{ placeId?: string; file?: string }>();
  const state = useOutpost();
  const connected = state.connection === "connected";
  const place = state.places?.find((candidate) => candidate.id === placeId);
  const [statusKey, setStatusKey] = useState(0);
  const status = useCodeStatus(placeId, connected, statusKey);
  const [selection, select] = useState<Record<string, string>>({});
  const reviewed = Boolean(state.catalog?.mobileTools);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [commitMessage, setCommitMessage] = useState("");
  const [gitBusy, setGitBusy] = useState<"" | "commit" | "commit-push">("");
  const [gitResult, setGitResult] = useState<{ tone: "done" | "error"; text: string } | null>(null);
  // Development only: orbit:///code?placeId=...&file=path opens that file's diff, for simulator screenshots.
  const [page, setPage] = useState<Page>(__DEV__ && qaFile ? { kind: "diff", file: { path: qaFile, originalPath: "", status: "modified", untracked: false } } : { kind: "main" });
  const [forward, setForward] = useState(true);
  const [groups, setGroups] = useState<RunGroup[] | null>(null);
  const [starting, setStarting] = useState("");
  const [runError, setRunError] = useState("");
  const [diff, setDiff] = useState<{ path: string; result: GitDiff | null }>({ path: "", result: null });

  function go(next: Page) {
    setForward(next.kind !== "main" && !(next.kind === "changes" && page.kind === "diff"));
    setPage(next);
  }

  function loadCommands() {
    outpost.codeCommands(placeId).then(setGroups).catch((failure) => {
      setGroups([]);
      setRunError(failure instanceof Error ? failure.message : "Could not read this folder's commands.");
    });
  }

  useEffect(() => {
    if (placeId && connected) loadCommands();
    // Commands load once per open; running one reloads them.
  }, [placeId, connected]);

  useEffect(() => {
    if (page.kind !== "diff") return undefined;
    let cancelled = false;
    setDiff({ path: page.file.path, result: null });
    outpost.codeDiff(placeId, page.file.path, page.file.untracked)
      .then((result) => { if (!cancelled) setDiff({ path: page.file.path, result }); })
      .catch((failure) => { if (!cancelled) setDiff({ path: page.file.path, result: { patch: "", truncated: false, error: failure instanceof Error ? failure.message : "Could not read this file's changes." } }); });
    return () => { cancelled = true; };
  }, [page, placeId]);

  async function run(commandId: string) {
    if (starting) return;
    if (Platform.OS !== "web" && state.haptics) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setStarting(commandId);
    setRunError("");
    try {
      await outpost.runCode(placeId, commandId);
      loadCommands();
    } catch (failure) {
      setRunError(failure instanceof Error ? failure.message : "Your Mac did not start the command.");
    } finally {
      setStarting("");
    }
  }

  /** Commit, or Commit & Push, after a confirmation that names the branch and file count. */
  async function confirmGit(action: "commit" | "commit-push", pushOnly = false) {
    if (!status?.git || gitBusy || !connected || !state.catalog) return;
    const skipFiles = pushOnly || !status.files.length;
    const paths = skipFiles ? [] : commitPaths(status, selection);
    if (!reviewed && Object.keys(selection).length) {
      setGitResult({ tone: "error", text: "This Mac cannot commit a selection. Reopen the Git menu." });
      return;
    }
    const count = paths.length;
    const what = count ? `${count} file${count === 1 ? "" : "s"}` : `${status.branch.ahead} unpushed commit${status.branch.ahead === 1 ? "" : "s"}`;
    const title = action === "commit-push" ? (count ? `Commit and push ${what}?` : `Push ${what}?`) : `Commit ${what}?`;
    const detail = [
      status.branch.name && `On ${status.branch.name}.`,
      count && !reviewed ? "This Mac commits all changes in the folder." : "",
      ...paths,
      count && !commitMessage.trim() ? "Outpost will write the commit message." : "",
    ].filter(Boolean).join("\n");
    setGitBusy(action);
    setGitResult(null);
    try {
      const review = reviewed ? await prepareReview(skipFiles ? { ...status, files: [] } : status, skipFiles ? {} : selection, file => {
        if (!active.current) throw new Error("Git menu closed.");
        return outpost.codeDiff(placeId, file.path, file.untracked);
      }) : null;
      if (!active.current) return;
      Alert.alert(title, detail, [
        { text: "Cancel", style: "cancel", onPress: () => setGitBusy("") },
        { text: action === "commit-push" ? (count ? "Commit & Push" : "Push") : "Commit", onPress: () => { void runGit(action, review); } },
      ]);
    } catch (failure) {
      setGitBusy("");
      setGitResult({ tone: "error", text: failure instanceof Error ? failure.message : "Could not read the changes." });
    }
  }

  async function runGit(action: "commit" | "commit-push", review: GitReview | null) {
    if (!status?.git || !active.current) return;
    if (Platform.OS !== "web" && state.haptics) void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      if (!review) checkLegacyStatus(status, await outpost.codeStatus(placeId));
      const result = await outpost.codeGit(placeId, action, commitMessage, review);
      select({});
      const parts = [result.committed ? `Committed ${result.committed.hash}: ${result.committed.message}` : "", result.pushedTo ? `Pushed to ${result.pushedTo}` : ""].filter(Boolean);
      setGitResult({ tone: "done", text: parts.join(" · ") || "Done" });
      if (result.committed) setCommitMessage("");
      if (Platform.OS !== "web" && state.haptics) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (failure) {
      setGitResult({ tone: "error", text: failure instanceof Error ? failure.message : "Your Mac could not finish that." });
    } finally {
      setGitBusy("");
      setStatusKey((key) => key + 1);
    }
  }

  const title = page.kind === "changes" ? "Changes" : page.kind === "diff" ? splitPath(page.file.path).name : place?.name || "Code";
  const files = status?.git ? status.files : [];
  const picked = Object.keys(selection).length;
  const hasChanges = files.length > 0;
  const disabled = Boolean(gitBusy) || !connected || !state.catalog;
  const sync = status?.git ? [status.branch.ahead ? `↑${status.branch.ahead}` : "", status.branch.behind ? `↓${status.branch.behind}` : ""].filter(Boolean).join(" ") : "";

  return (
    <ScrollView style={styles.screen} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
      <SheetHeader title={title} onBack={page.kind === "main" ? undefined : () => go(page.kind === "diff" ? { kind: "changes" } : { kind: "main" })} />
      <Animated.View key={page.kind === "diff" ? `diff:${page.file.path}` : page.kind} entering={(forward ? FadeInRight : FadeInLeft).duration(200)} style={styles.page}>
        {page.kind === "main" && (
          <>
            {status === null ? (
              <View style={styles.loading}><ActivityIndicator color={colors.muted} /></View>
            ) : status.git ? (
              <Group>
                <Row first icon={GitBranch} title={status.branch.name || "No branch"} value={sync || undefined} />
                <Row
                  title="Changes"
                  value={files.length ? `${files.length} file${files.length === 1 ? "" : "s"}` : "None"}
                  trailing={status.insertions || status.deletions ? (
                    <View style={styles.stats}>
                      {status.insertions ? <Text style={[styles.stat, styles.plus]}>+{status.insertions}</Text> : null}
                      {status.deletions ? <Text style={[styles.stat, styles.minus]}>-{status.deletions}</Text> : null}
                    </View>
                  ) : null}
                  chevron={files.length > 0}
                  onPress={files.length && !gitBusy ? () => go({ kind: "changes" }) : undefined}
                />
              </Group>
            ) : (
              <Group footer={status.error || undefined}>
                <Row first icon={GitBranch} title="Not a git repository" />
              </Group>
            )}
            {status?.git && (hasChanges || status.branch.ahead > 0) ? (
              <View style={styles.commit}>
                {hasChanges && (
                  <Text style={styles.diffNote}>
                    {picked ? `${picked} selected for commit` : reviewed ? "All changes included. Open Changes to pick individual files." : "This Mac commits all changes in the folder."}
                  </Text>
                )}
                {hasChanges ? (
                  <TextInput
                    value={commitMessage}
                    onChangeText={setCommitMessage}
                    placeholder="Commit message (optional)"
                    placeholderTextColor={colors.quiet}
                    style={styles.commitInput}
                    keyboardAppearance="dark"
                    selectionColor={colors.ink}
                    multiline
                    editable={!gitBusy}
                  />
                ) : null}
                <View style={styles.commitActions}>
                  <View style={styles.gitSlot}>
                  <PressScale accessibilityRole="button" onPress={() => confirmGit("commit-push")} disabled={disabled} style={[styles.gitButton, styles.gitPrimary, disabled && styles.gitDisabled]} accessibilityLabel={hasChanges ? "Commit and push" : "Push"}>
                    {gitBusy === "commit-push" ? <ActivityIndicator color={colors.onInverse} /> : <Text style={styles.gitPrimaryText}>{hasChanges ? "Commit & Push" : "Push"}</Text>}
                  </PressScale>
                  </View>
                  {hasChanges ? (
                    <View style={styles.gitSlot}>
                    <PressScale accessibilityRole="button" onPress={() => confirmGit("commit")} disabled={disabled} style={[styles.gitButton, styles.gitSecondary, disabled && styles.gitDisabled]} accessibilityLabel="Commit">
                      {gitBusy === "commit" ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.gitSecondaryText}>Commit</Text>}
                    </PressScale>
                    </View>
                  ) : null}
                </View>
                {reviewed && !picked && hasChanges && status.branch.ahead > 0 && (
                  <PressScale accessibilityRole="button" disabled={disabled} style={styles.gitButton} onPress={() => confirmGit("commit-push", true)}>
                    <Text style={styles.gitSecondaryText}>Push existing commits only</Text>
                  </PressScale>
                )}
                {gitResult ? <Text style={[styles.gitResult, gitResult.tone === "error" && styles.gitResultError]} selectable>{gitResult.text}</Text> : null}
              </View>
            ) : gitResult ? <Text style={[styles.gitResult, gitResult.tone === "error" && styles.gitResultError]} selectable>{gitResult.text}</Text> : null}
            {groups === null ? null : groups.length ? groups.map((group) => (
              <Group key={group.id} title={group.label}>
                {group.entries.map((entry, index) => (
                  <Row
                    key={entry.id}
                    first={index === 0}
                    title={entry.command}
                    detail={entry.running ? "Running on your Mac" : undefined}
                    trailing={starting === entry.id ? <ActivityIndicator color={colors.muted} /> : <Play size={18} color={entry.running ? colors.accent : colors.muted} weight={entry.running ? "fill" : "regular"} />}
                    onPress={connected ? () => { void run(entry.id); } : undefined}
                  />
                ))}
              </Group>
            )) : (
              <Group footer="Save a command in Run on your Mac, or add scripts to package.json.">
                <Row first title="No commands" />
              </Group>
            )}
            {runError ? <Text style={styles.error}>{runError}</Text> : null}
          </>
        )}
        {page.kind === "changes" && (
          <Group>
            {files.map((file, index) => {
              const { name, folder } = splitPath(file.path);
              return (
                <Row
                  key={file.path}
                  first={index === 0}
                  title={(selection[file.path]?"Selected · ":"")+name}
                  detail={folder || undefined}
                  trailing={<Text style={[styles.letter, { color: statusColor(file.status) }]}>{STATUS_LETTERS[file.status] || "M"}</Text>}
                  chevron
                  onPress={() => go({ kind: "diff", file })}
                />
              );
            })}
          </Group>
        )}
        {page.kind === "diff" && (
          diff.path !== page.file.path || !diff.result ? (
            <View style={styles.loading}><ActivityIndicator color={colors.muted} /></View>
          ) : diff.result.error ? (
            <Text style={styles.error}>{diff.result.error}</Text>
          ) : (
            <>
              <Text style={styles.path} numberOfLines={2}>{page.file.path}</Text>
              {reviewToken(diff.result) ? <PressScale accessibilityLabel="Toggle file selection" style={[styles.gitButton, styles.gitPrimary]} onPress={()=>{
                const next={...selection};
                if(next[page.file.path])delete next[page.file.path];
                else next[page.file.path]=diff.result!.review!;
                select(next);
                go({kind:"changes"});
              }}><Text style={styles.gitPrimaryText}>{selection[page.file.path]?"Remove from commit":"Include in commit"}</Text></PressScale>:<Text style={styles.diffNote}>{reviewed ? "Review and commit this file on your Mac." : "This Mac commits all changes together."}</Text>}
              {diff.result.patch ? <DiffLines patch={diff.result.patch} /> : <Text style={styles.empty}>No text changes to show.</Text>}
              {diff.result.truncated ? <Text style={styles.diffNote}>This diff is long. Open it on your Mac to see all of it.</Text> : null}
            </>
          )
        )}
      </Animated.View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.modal },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 14 },
  page: { gap: 18 },
  loading: { paddingVertical: 28, alignItems: "center" },
  stats: { flexDirection: "row", gap: 6 },
  stat: { fontFamily: fonts.monoMedium, fontSize: 13 },
  plus: { color: colors.success },
  minus: { color: colors.danger },
  letter: { minWidth: 16, fontFamily: fonts.monoMedium, fontSize: type.caption + 1, textAlign: "center" },
  path: { color: colors.quiet, fontFamily: fonts.mono, fontSize: type.caption, paddingHorizontal: 4 },
  diff: { paddingVertical: 8, borderRadius: radius.lg, backgroundColor: colors.surface1, overflow: "hidden" },
  diffLine: { paddingHorizontal: 12, color: colors.inkSoft, fontFamily: fonts.mono, fontSize: 12, lineHeight: 18 },
  diffHunk: { color: colors.quiet, paddingTop: 6 },
  diffAdded: { color: colors.success, backgroundColor: "rgba(134, 185, 143, 0.1)" },
  diffRemoved: { color: colors.danger, backgroundColor: "rgba(239, 114, 95, 0.08)" },
  diffNote: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption, paddingHorizontal: 4 },
  empty: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.body, textAlign: "center", paddingVertical: 18 },
  error: { color: colors.danger, fontFamily: fonts.regular, fontSize: type.caption, paddingHorizontal: 4 },
  commit: { gap: 10 },
  commitInput: { minHeight: 48, maxHeight: 120, paddingHorizontal: 16, paddingTop: 14, paddingBottom: 14, borderRadius: radius.lg, backgroundColor: colors.surface1, color: colors.ink, fontFamily: fonts.regular, fontSize: type.prose, lineHeight: 22 },
  commitActions: { flexDirection: "row", gap: 10 },
  // PressScale styles its inner view, so each button sits in a flexible slot that sets its width.
  gitSlot: { flex: 1 },
  gitButton: { height: 48, paddingHorizontal: 16, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  gitPrimary: { backgroundColor: colors.inverse },
  gitSecondary: { borderWidth: 1, borderColor: colors.line },
  gitDisabled: { opacity: 0.5 },
  gitPrimaryText: { color: colors.onInverse, fontFamily: fonts.semibold, fontSize: type.prose },
  gitSecondaryText: { color: colors.ink, fontFamily: fonts.medium, fontSize: type.prose },
  gitResult: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption, lineHeight: 17, paddingHorizontal: 4 },
  gitResultError: { color: colors.danger },
});

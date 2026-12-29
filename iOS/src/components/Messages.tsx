import {CanvasPreview} from "./CanvasPreview";
import * as Haptics from "expo-haptics";
import { createContext, memo, useContext, useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, FadeInDown } from "react-native-reanimated";
import { workDuration } from "@/lib/format";
import { isOutput, unplacedImages } from "@/lib/transcript";
import type { Message, ToolItem, Work, WorkGroup } from "@/lib/types";
import { colors, fonts, radius, type } from "@/theme";
import {
  Browser,
  CalendarBlank,
  CaretRight,
  CirclesFour,
  DownloadSimple,
  File,
  FolderOpen,
  Globe,
  ImageSquare,
  Key,
  MagnifyingGlass,
  PencilSimple,
  Plug,
  ShieldCheck,
  Sparkle,
  SpeakerHigh,
  Terminal,
  Warning,
  Wrench,
  X,
  type Icon,
} from "./icons";
import { ReplyContext } from "./ReplyButtons";
import { Markdown } from "./Markdown";
import { ImageThumbs, ThreadImages } from "./ThreadImages";
import { PressScale, Shimmer, ShimmerIcon } from "./Motion";

/** Development only: orbit:///thread/<key>?expand=1 opens every work section and group, for simulator screenshots. */
export const ExpandWorkForQa = createContext(false);

const TOOL_ICONS: Record<string, Icon> = { command: Terminal, file: File, folder: FolderOpen, search: MagnifyingGlass, web: Globe, edit: PencilSimple, tool: Wrench, image: ImageSquare, sound: SpeakerHigh, integration: CirclesFour, browser: Browser, skill: Sparkle };
const PERMISSION_ICONS: Record<string, Icon> = { file: File, pencil: PencilSimple, terminal: Terminal, globe: Globe, orbit: Sparkle, browser: Browser, plug: Plug, warning: Warning, key: Key, download: DownloadSimple };

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

const UserMessage = memo(function UserMessage({ message }: { message: Extract<Message, { kind: "user" }> }) {
  return (
    <View style={styles.userRow}>
      <View style={[styles.userBubble, message.pending && styles.userPending]}>
        {message.attachments.length > 0 && <Text style={styles.attachments}>{message.attachments.join(", ")}</Text>}
        <Text style={styles.userText} selectable>{message.text}</Text>
      </View>
      {message.pending && <Text style={styles.pendingLabel}>Steering after the current step</Text>}
    </View>
  );
});

/**
 * One tool step, as the desktop's row: icon, one-line description, and Running,
 * Interrupted, or Failed at the end. A run that still finished shows its failed
 * steps with a gray warning instead of red. Steps with a reason or duration open.
 */
function ToolAction({ item, working, recovered }: { item: ToolItem; working: boolean; recovered: boolean }) {
  const [open, setOpen] = useState(false);
  const ItemIcon = TOOL_ICONS[item.icon] || Wrench;
  const quiet = recovered && item.status === "failed";
  const failed = item.status === "failed" && !quiet;
  const status = item.status === "in_progress" ? (working ? "Running" : "Interrupted") : failed ? "Failed" : item.status === "interrupted" ? "Interrupted" : "";
  const color = failed ? colors.dangerInk : colors.quiet;
  const hasResult = Boolean(item.error) || Number.isFinite(item.durationMs);
  const row = (
    <View style={styles.toolItem}>
      <ItemIcon size={16} color={color} />
      <Text style={[styles.toolItemText, { color }]} numberOfLines={1}>
        {item.verb ? item.verb : item.text}
        {item.verb && item.target ? <>{" "}<Text style={item.file && styles.toolTargetFile}>{item.target}</Text></> : null}
      </Text>
      {status ? <Text style={[styles.toolStatus, { color }]}>{status}</Text> : null}
      {quiet ? <Warning size={14} color={colors.muted} weight="bold" /> : null}
    </View>
  );
  if (!hasResult) return row;
  return (
    <View>
      <Pressable onPress={() => setOpen(!open)} hitSlop={4} accessibilityState={{ expanded: open }}>{row}</Pressable>
      {open && (
        <Animated.View entering={FadeIn.duration(200)} style={styles.toolResult}>
          {Number.isFinite(item.durationMs) ? <Text style={styles.toolMeta}>{((item.durationMs || 0) / 1000).toFixed(1)}s</Text> : null}
          {item.error ? <Text style={[styles.toolError, quiet && { color: colors.ink }]} selectable>{item.error}</Text> : null}
        </Animated.View>
      )}
    </View>
  );
}

/** "Viewed 2 images": the images the agent looked at, opening to thumbnails. */
function ImagesGroup({ group }: { group: Extract<WorkGroup, { kind: "images" }> }) {
  const [open, setOpen] = useState(useContext(ExpandWorkForQa));
  return (
    <View>
      <Pressable onPress={() => setOpen(!open)} style={styles.toolSummary} hitSlop={6} accessibilityState={{ expanded: open }}>
        <ImageSquare size={16} color={colors.quiet} />
        <Text style={styles.toolSummaryText} numberOfLines={1}>{group.summary}</Text>
        <CaretRight size={12} color={colors.quiet} style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }} />
      </Pressable>
      {open && (
        <Animated.View entering={FadeIn.duration(200)} style={styles.toolItems}>
          <ImageThumbs images={group.items.map((item) => ({ src: item.src, alt: item.name }))} />
        </Animated.View>
      )}
    </View>
  );
}

function ToolGroup({ group, working, recovered }: { group: Extract<WorkGroup, { kind: "tools" }>; working: boolean; recovered: boolean }) {
  const [open, setOpen] = useState(false);
  const GroupIcon = (group.icon && TOOL_ICONS[group.icon]) || Wrench;
  const qaOpen = useContext(ExpandWorkForQa);
  useEffect(() => { if (qaOpen) setOpen(true); }, [qaOpen]);
  return (
    <View>
      <Pressable onPress={() => setOpen(!open)} style={styles.toolSummary} hitSlop={6} accessibilityState={{ expanded: open }}>
        <GroupIcon size={16} color={colors.quiet} />
        <Text style={styles.toolSummaryText} numberOfLines={2}>{group.summary}{!recovered && group.failed ? " · Failed" : ""}</Text>
        <CaretRight size={12} color={colors.quiet} style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }} />
      </Pressable>
      {open && (
        <Animated.View entering={FadeIn.duration(200)} style={styles.toolItems}>
          {group.count > group.items.length && <Text style={styles.toolMore}>{group.count - group.items.length} earlier actions are on your Mac</Text>}
          {group.items.map((item) => <ToolAction key={item.id} item={item} working={working} recovered={recovered} />)}
        </Animated.View>
      )}
    </View>
  );
}

/**
 * The desktop's work transcript: a "Worked for" toggle over a hairline, then
 * the agent's notes as Markdown, its tool groups, and the live status line.
 * Galleries and canvases sit where the run made them, with later steps below,
 * and stay when the toggle folds the rest.
 * Failed and stopped runs keep it open and end with a recovery note.
 */
function WorkSection({ work, hasAnswer }: { work: Work; hasAnswer: boolean }) {
  const live = work.state === "working" && !hasAnswer;
  const now = useNow(work.state === "working");
  const elapsed = (work.endedAt ?? now) - (work.startedAt ?? now);
  const [expanded, setExpanded] = useState<boolean | null>(useContext(ExpandWorkForQa) ? true : null);
  const open = expanded ?? (live || work.state === "failed" || work.state === "stopped");
  const showHeader = work.hasTools && (!live || elapsed >= 5000);
  const label = work.state === "stopped" ? "Stopped after" : work.state === "failed" ? "Failed after" : live ? "Working for" : "Worked for";
  const StatusIcon = work.statusIcon ? TOOL_ICONS[work.statusIcon] : null;
  const recovered = work.state === "completed";
  const working = work.state === "working";
  const failedCount = work.groups.reduce((sum, group) => sum + (group.kind === "tools" ? group.items.filter((item) => item.status === "failed").length : 0), 0);
  const showWork = !hasAnswer || work.hasTools;
  const shown = work.groups.filter((group) => isOutput(group) || (showWork && (open || !showHeader)));
  const showStatus = Boolean(work.statusText) && (open || !showHeader);
  if (!showWork && !shown.length) return null;
  return (
    <View>
      {showHeader && (
        <Pressable onPress={() => setExpanded(!open)} style={styles.workToggle} hitSlop={6} accessibilityState={{ expanded: open }}>
          <Text style={styles.workToggleText}>{elapsed >= 5000 ? `${label} ${workDuration(elapsed)}` : work.state === "failed" ? "Work failed" : work.state === "stopped" ? "Work stopped" : "Activity"}</Text>
          <CaretRight size={14} color={colors.muted} style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }} />
        </Pressable>
      )}
      {(shown.length > 0 || showStatus) && (
        <View style={[styles.workHistory, !showHeader && styles.workHistoryEarly, hasAnswer && styles.workHistoryAnswered]}>
          {shown.map((group) => {
            switch (group.kind) {
              case "note": return <ReplyContext.Provider key={group.id} value={undefined}><Markdown text={group.text} /></ReplyContext.Provider>;
              case "generated": return <ThreadImages key={group.id} images={group.images.map((image) => ({ ...image, alt: image.prompt }))} />;
              case "canvas": return <CanvasPreview key={group.id} id={group.messageId} title={group.title} />;
              case "images": return <ImagesGroup key={group.id} group={group} />;
              default: return <ToolGroup key={group.id} group={group} working={working} recovered={recovered} />;
            }
          })}
          {showStatus ? (
            <View style={styles.status}>
              {StatusIcon && <ShimmerIcon icon={StatusIcon} size={16} />}
              <Shimmer style={styles.statusText} numberOfLines={1}>{work.statusText}</Shimmer>
            </View>
          ) : null}
        </View>
      )}
      {failedCount > 0 && !open && !recovered && (
        <Pressable onPress={() => setExpanded(true)} style={styles.failureSummary} hitSlop={6}>
          <Text style={styles.failureSummaryText}>{failedCount} {failedCount === 1 ? "action failed" : "actions failed"} · Review</Text>
        </Pressable>
      )}
      {(work.state === "failed" || work.state === "stopped") && (
        <View style={styles.recovery}>
          <Text style={[styles.recoveryTitle, work.state === "failed" && styles.recoveryTitleFailed]}>{work.state === "failed" ? "Response failed" : "Response interrupted"}</Text>
          <Text style={styles.recoveryDetail}>{work.state === "failed" ? work.error || "Outpost could not finish this response." : "Your partial response is preserved."}</Text>
        </View>
      )}
    </View>
  );
}

const AssistantMessage = memo(function AssistantMessage({ message }: { message: Extract<Message, { kind: "assistant" }> }) {
  const unplaced = unplacedImages(message.work);
  return (
    <View style={styles.assistant}>
      {message.work && <WorkSection work={message.work} hasAnswer={Boolean(message.text)} />}
      {unplaced.length ? <ThreadImages images={unplaced.map((image) => ({ src: image.src, alt: image.prompt }))} /> : null}
      {message.text ? <Markdown text={message.text} streaming={message.work?.state === "working"} /> : null}
    </View>
  );
});

type AnswerFn = (answer: { choiceIndex?: number; text?: string; dismiss?: boolean }) => Promise<void>;

const CHOICE_LETTERS = ["A", "B", "C", "D"];

function isAllow(choice: string) {
  return /^\s*(always\s+)?allow\b/i.test(choice);
}

/**
 * A live tool permission, styled like the desktop's permission prompt: a
 * --surface-popup card with a hairline, the kind and question, label/value
 * rows, an inverse Allow pill, and outline pills for the other answers.
 */
function PermissionCard({ message, busy, answer }: { message: Extract<Message, { kind: "prompt" }>; busy: number | "custom" | "dismiss" | null; answer: (value: Parameters<AnswerFn>[0], marker: number) => void }) {
  const permission = message.permission!;
  const KindIcon = PERMISSION_ICONS[permission.icon] || ShieldCheck;
  const primary = message.choices.findIndex(isAllow);
  return (
    <Animated.View entering={FadeInDown.duration(250)} style={styles.permission}>
      <View style={styles.permissionKind}>
        <KindIcon size={18} color={colors.muted} />
        <Text style={styles.permissionKindText}>{permission.category}</Text>
      </View>
      <Text style={styles.permissionQuestion}>{message.question}</Text>
      {permission.rows.length > 0 && (
        <View style={styles.permissionRows}>
          {permission.rows.map((row) => (
            <View key={`${row.label}-${row.value}`} style={styles.permissionRow}>
              <Text style={styles.permissionLabel}>{row.label}</Text>
              <Text style={[styles.permissionValue, row.kind === "code" && styles.permissionCode, row.kind === "url" && styles.permissionUrl]} selectable numberOfLines={4}>{row.value}</Text>
            </View>
          ))}
        </View>
      )}
      {message.detail ? <Text style={styles.permissionDetail} numberOfLines={6}>{message.detail}</Text> : null}
      <View style={styles.permissionActions}>
        {message.choices.map((choice, index) => {
          const inverse = index === (primary >= 0 ? primary : 0);
          return (
            <PressScale key={choice} onPress={() => answer({ choiceIndex: index }, index)} disabled={busy !== null} style={[styles.pill, inverse ? styles.pillInverse : styles.pillOutline]}>
              {busy === index ? <ActivityIndicator color={inverse ? colors.onInverse : colors.ink} size="small" /> : (
                <Text style={[styles.pillText, inverse && styles.pillTextInverse]}>{choice}</Text>
              )}
            </PressScale>
          );
        })}
      </View>
    </Animated.View>
  );
}

/** An ask-user question, styled like the desktop's decision window: lettered options with a hairline. */
function QuestionCard({ message, busy, answer }: { message: Extract<Message, { kind: "prompt" }>; busy: number | "custom" | "dismiss" | null; answer: (value: Parameters<AnswerFn>[0], marker: number | "custom" | "dismiss") => void }) {
  const [custom, setCustom] = useState("");
  return (
    <Animated.View entering={FadeInDown.duration(250)} style={styles.decision}>
      <View style={styles.decisionHeader}>
        <Text style={styles.decisionTitle}>{message.question}</Text>
        <Pressable onPress={() => answer({ dismiss: true }, "dismiss")} disabled={busy !== null} hitSlop={10} accessibilityLabel="Dismiss" style={styles.decisionClose}>
          <X size={14} color={colors.quiet} />
        </Pressable>
      </View>
      {message.detail ? <Text style={styles.decisionDetail}>{message.detail}</Text> : null}
      <View style={styles.decisionOptions}>
        {message.choices.map((choice, index) => (
          <PressScale key={choice} onPress={() => answer({ choiceIndex: index }, index)} disabled={busy !== null} style={styles.decisionOption} scaleTo={0.985}>
            <View style={styles.decisionLetter}><Text style={styles.decisionLetterText}>{CHOICE_LETTERS[index] || index + 1}</Text></View>
            <Text style={styles.decisionOptionText}>{choice}</Text>
            {busy === index && <ActivityIndicator color={colors.muted} size="small" />}
          </PressScale>
        ))}
        {message.allowCustom && (
          <TextInput
            value={custom}
            onChangeText={setCustom}
            placeholder="Something else…"
            placeholderTextColor={colors.quiet}
            style={styles.decisionInput}
            returnKeyType="send"
            keyboardAppearance="dark"
            selectionColor={colors.ink}
            onSubmitEditing={() => custom.trim() && answer({ text: custom.trim() }, "custom")}
          />
        )}
      </View>
    </Animated.View>
  );
}

function PromptCard({ message, onAnswer }: { message: Extract<Message, { kind: "prompt" }>; onAnswer?: AnswerFn }) {
  const [busy, setBusy] = useState<number | "custom" | "dismiss" | null>(null);
  const [error, setError] = useState("");

  if (message.state !== "pending") {
    return (
      <View style={styles.answered}>
        <Text style={styles.answeredText}>{message.state === "dismissed" ? "Dismissed" : message.answer ? `Answered: ${message.answer}` : "Answered"}</Text>
      </View>
    );
  }

  async function answer(value: Parameters<AnswerFn>[0], marker: number | "custom" | "dismiss") {
    if (!onAnswer || busy !== null) return;
    setBusy(marker);
    setError("");
    if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await onAnswer(value);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Outpost could not send that.");
      setBusy(null);
    }
  }

  return (
    <View style={styles.promptWrap}>
      {message.permission ? <PermissionCard message={message} busy={busy} answer={answer} /> : <QuestionCard message={message} busy={busy} answer={answer} />}
      {error ? <Text style={styles.promptError}>{error}</Text> : null}
    </View>
  );
}

function Notice({ message }: { message: Extract<Message, { kind: "notice" }> }) {
  if (message.icon === "canvas") return <CanvasPreview id={message.id} title={message.text.replace(/^Canvas: /, "")} />;
  const NoticeIcon = message.icon === "routine" ? CalendarBlank : Sparkle;
  return (
    <View style={styles.notice}>
      <NoticeIcon size={14} color={colors.quiet} />
      <Text style={styles.noticeText} numberOfLines={3}>{message.text}</Text>
    </View>
  );
}

export function MessageView({ message, onAnswer }: { message: Message; onAnswer?: AnswerFn }) {
  switch (message.kind) {
    case "user":
      return <UserMessage message={message} />;
    case "assistant":
      return <AssistantMessage message={message} />;
    case "prompt":
      return <PromptCard message={message} onAnswer={onAnswer} />;
    case "error":
      return (
        <View style={styles.error}>
          <Warning size={16} color={colors.dangerInk} />
          <Text style={styles.errorText}>{message.text}</Text>
        </View>
      );
    case "notice":
      return <Notice message={message} />;
    default:
      return null;
  }
}

const styles = StyleSheet.create({
  userRow: { alignItems: "flex-end", gap: 4 },
  // The desktop's user bubble: --inverse paper with --on-inverse ink.
  userBubble: { maxWidth: "86%", paddingHorizontal: 16, paddingVertical: 11, borderRadius: radius.md, borderBottomRightRadius: 6, backgroundColor: colors.inverse },
  userPending: { opacity: 0.6 },
  userText: { color: colors.onInverse, fontFamily: fonts.regular, fontSize: type.reading, lineHeight: 25 },
  attachments: { color: colors.onInverseMuted, fontFamily: fonts.medium, fontSize: type.caption, marginBottom: 4 },
  pendingLabel: { color: colors.quiet, fontFamily: fonts.regular, fontSize: type.caption },
  assistant: { gap: 16 },
  // desktop .work-transcript__toggle: full width over a faint hairline.
  workToggle: { flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "rgba(240, 240, 240, 0.08)" },
  workToggleText: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.reading },
  workHistory: { gap: 20, paddingVertical: 16 },
  workHistoryEarly: { paddingTop: 0 },
  // The answer below brings its own gap.
  workHistoryAnswered: { paddingBottom: 0 },
  toolSummary: { flexDirection: "row", alignItems: "center", gap: 8 },
  toolSummaryText: { flexShrink: 1, color: colors.quiet, fontFamily: fonts.regular, fontSize: type.reading, lineHeight: 24 },
  toolItems: { gap: 10, paddingTop: 12 },
  toolMore: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption },
  toolItem: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 24 },
  toolItemText: { flex: 1, fontFamily: fonts.regular, fontSize: type.reading - 1 },
  toolStatus: { fontFamily: fonts.regular, fontSize: type.caption },
  toolTargetFile: { textDecorationLine: "underline", textDecorationColor: "rgba(136, 136, 136, 0.45)" },
  toolResult: { gap: 6, marginTop: 6, marginBottom: 4, marginLeft: 24 },
  toolMeta: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption },
  toolError: { color: colors.dangerInk, fontFamily: fonts.mono, fontSize: 13, lineHeight: 19 },
  status: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusText: { flexShrink: 1, color: colors.muted, fontFamily: fonts.regular, fontSize: type.reading },
  failureSummary: { alignSelf: "flex-start", paddingVertical: 8 },
  failureSummaryText: { color: colors.dangerInk, fontFamily: fonts.regular, fontSize: type.caption + 1 },
  // desktop .work-transcript__recovery: a neutral fill; only a failed title turns red.
  recovery: { marginTop: 10, paddingVertical: 10, paddingHorizontal: 14, borderRadius: 12, backgroundColor: colors.fill, gap: 2 },
  recoveryTitle: { color: colors.inkSoft, fontFamily: fonts.semibold, fontSize: type.body, lineHeight: 22 },
  recoveryTitleFailed: { color: colors.danger },
  recoveryDetail: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.body, lineHeight: 22 },
  promptWrap: { gap: 6 },
  permission: { gap: 14, paddingTop: 18, paddingBottom: 16, paddingLeft: 20, paddingRight: 18, borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, backgroundColor: colors.popup, shadowColor: "#000", shadowOpacity: 0.25, shadowRadius: 23, shadowOffset: { width: 0, height: 18 } },
  permissionKind: { flexDirection: "row", alignItems: "center", gap: 10 },
  permissionKindText: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.prose },
  permissionQuestion: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.prose, lineHeight: 23 },
  permissionRows: { gap: 6 },
  permissionRow: { flexDirection: "row", gap: 12 },
  permissionLabel: { width: 84, color: colors.quiet, fontFamily: fonts.regular, fontSize: type.prose, lineHeight: 22 },
  permissionValue: { flex: 1, color: colors.inkSoft, fontFamily: fonts.regular, fontSize: type.prose, lineHeight: 22 },
  permissionCode: { fontFamily: fonts.mono, fontSize: 14, lineHeight: 21 },
  permissionUrl: { color: colors.focus },
  permissionDetail: { padding: 10, borderRadius: 10, overflow: "hidden", color: colors.inkSoft, backgroundColor: "rgba(0, 0, 0, 0.32)", fontFamily: fonts.mono, fontSize: 12, lineHeight: 18 },
  permissionActions: { gap: 8, marginTop: 4 },
  pill: { minHeight: 44, borderRadius: radius.pill, alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  pillInverse: { backgroundColor: colors.inverse },
  pillOutline: { borderWidth: 1, borderColor: colors.line },
  pillText: { color: colors.ink, fontFamily: fonts.medium, fontSize: type.prose },
  pillTextInverse: { color: colors.onInverse, fontFamily: fonts.semibold },
  decision: { padding: 14, borderRadius: 16, backgroundColor: colors.popup, gap: 11, shadowColor: "#000", shadowOpacity: 0.32, shadowRadius: 16, shadowOffset: { width: 0, height: 12 } },
  decisionHeader: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  decisionTitle: { flex: 1, color: colors.ink, fontFamily: fonts.medium, fontSize: type.body, lineHeight: 21 },
  decisionClose: { width: 24, height: 24, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  decisionDetail: { padding: 10, borderRadius: 10, overflow: "hidden", color: colors.inkSoft, backgroundColor: "rgba(0, 0, 0, 0.32)", fontFamily: fonts.mono, fontSize: 12, lineHeight: 18 },
  decisionOptions: { gap: 8 },
  decisionOption: { minHeight: 46, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderWidth: 1, borderColor: colors.line, borderRadius: 10 },
  decisionLetter: { width: 22, height: 22, borderRadius: 6, alignItems: "center", justifyContent: "center", backgroundColor: colors.fill },
  decisionLetterText: { color: colors.muted, fontFamily: fonts.semibold, fontSize: type.caption },
  decisionOptionText: { flex: 1, color: colors.ink, fontFamily: fonts.regular, fontSize: type.body, lineHeight: 20 },
  decisionInput: { minHeight: 46, paddingHorizontal: 12, borderWidth: 1, borderColor: colors.line, borderRadius: 10, color: colors.ink, fontFamily: fonts.regular, fontSize: type.body },
  promptError: { color: colors.danger, fontFamily: fonts.regular, fontSize: type.caption, paddingHorizontal: 4 },
  answered: { alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: colors.fill },
  answeredText: { color: colors.muted, fontFamily: fonts.medium, fontSize: type.caption },
  notice: { flexDirection: "row", alignItems: "center", gap: 7, alignSelf: "center", maxWidth: "90%" },
  noticeText: { flexShrink: 1, color: colors.quiet, fontFamily: fonts.medium, fontSize: type.caption, textAlign: "center" },
  error: { flexDirection: "row", gap: 9, padding: 12, borderRadius: radius.sm, backgroundColor: colors.dangerSurface },
  errorText: { flex: 1, color: colors.dangerInk, fontFamily: fonts.regular, fontSize: type.body, lineHeight: 20 },
});

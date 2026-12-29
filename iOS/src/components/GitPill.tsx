import { router } from "expo-router";
import { useEffect, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { outpost } from "@/lib/client";
import type { GitStatus } from "@/lib/types";
import { colors, fonts } from "@/theme";
import { GitBranch } from "./icons";
import { PressScale } from "./Motion";

const REFRESH_MS = 8000;

/**
 * A folder's git status while a screen shows it, read from the Mac every few
 * seconds. Null until the first read, and on Macs without the code commands.
 */
export function useCodeStatus(placeId: string, active: boolean, refreshKey = 0) {
  const [status, setStatus] = useState<{ placeId: string; status: GitStatus } | null>(null);
  useEffect(() => {
    if (!placeId || !active) return undefined;
    let cancelled = false;
    const load = () => {
      outpost.codeStatus(placeId).then((next) => {
        if (!cancelled) setStatus({ placeId, status: next });
      }).catch(() => {});
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // A new refreshKey, such as after a commit, reads again right away.
  }, [placeId, active, refreshKey]);
  return status?.placeId === placeId ? status.status : null;
}

/** The desktop header's Git pill: the branch icon with the folder's +/-. It opens the Code sheet. */
export function GitPill({ placeId, status }: { placeId: string; status: GitStatus | null }) {
  if (!status?.git) return null;
  const label = [status.branch.name, status.files.length ? `${status.files.length} changed file${status.files.length === 1 ? "" : "s"}` : "no changes"].filter(Boolean).join(", ");
  return (
    <PressScale onPress={() => router.push({ pathname: "/code", params: { placeId } })} style={[styles.pill, (status.insertions > 0 || status.deletions > 0) && styles.pillWide]} accessibilityLabel={`Git, ${label}`} hitSlop={6} scaleTo={0.94}>
      <GitBranch size={19} color={colors.ink} />
      {status.insertions > 0 ? <Text style={[styles.stat, styles.plus]}>+{status.insertions}</Text> : null}
      {status.deletions > 0 ? <Text style={[styles.stat, styles.minus]}>-{status.deletions}</Text> : null}
    </PressScale>
  );
}

const styles = StyleSheet.create({
  pill: { height: 44, minWidth: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, borderRadius: 22, backgroundColor: colors.popup, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  pillWide: { paddingHorizontal: 14 },
  stat: { fontFamily: fonts.monoMedium, fontSize: 13 },
  plus: { color: colors.success },
  minus: { color: colors.danger },
});

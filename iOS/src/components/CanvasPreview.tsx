import { useContext, useState, useRef } from "react";
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ThreadImageKey } from "./ThreadImages";
import { SheetHeader } from "./SheetHeader";
import { outpost } from "@/lib/client";
import { colors, fonts, radius, type } from "@/theme";
import { CaretRight, Palette } from "./icons";
type Tile = { dataUrl: string; width: number; height: number; pages: number; summary: string; warning?: string };
export function CanvasPreview({ id, title }: { id: string; title: string }) {
  const key = useContext(ThreadImageKey);
  const [open, setOpen] = useState(false);
  const [tiles, setTiles] = useState<Tile[]>([]);
  const [error, setError] = useState("");
  const width = useWindowDimensions().width;
  const session = useRef(0);
  function close() {
    session.current++;
    setOpen(false);
    setTiles([]);
  }
  async function show() {
    const generation = ++session.current;
    setOpen(true);
    setTiles([]);
    setError("");
    try {
      for (let page = 0; page < 32; page++) {
        const tile = await outpost.mobile<Tile>("thread.canvas", { key, messageId: id, page });
        if (generation !== session.current) return;
        setTiles((current) => [...current, tile]);
        if (page + 1 >= tile.pages) break;
      }
    } catch (e) {
      if (generation === session.current) setError((e as Error).message);
    }
  }
  return (
    <>
      <Pressable onPress={() => void show()} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Open canvas ${title}`}>
        <Palette size={20} color={colors.muted} />
        <View style={styles.copy}>
          <Text style={styles.title} numberOfLines={2}>{title}</Text>
          <Text style={styles.kind}>Canvas</Text>
        </View>
        <CaretRight size={14} color={colors.muted} />
      </Pressable>
      <Modal visible={open} presentationStyle="fullScreen" onRequestClose={close}>
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.surface0 }}>
          <View style={{ paddingHorizontal: 16 }}>
            <SheetHeader title={title} onBack={close} />
          </View>
          <ScrollView maximumZoomScale={4} minimumZoomScale={1}>
            <View style={{ width }}>
              {!!tiles[0]?.summary && (
                <Text selectable style={{ padding: 16, color: colors.muted }}>
                  {tiles[0].summary}
                </Text>
              )}
              {tiles.map((tile, i) => (
                <Image key={i} source={{ uri: tile.dataUrl }} style={{ width, height: (width * tile.height) / tile.width }} />
              ))}
              {!!tiles[0]?.warning && <Text style={{ color: colors.muted }}>{tiles[0].warning}</Text>}
              {error ? (
                <Pressable onPress={() => void show()}>
                  <Text style={{ padding: 22, color: colors.danger }}>{error} Tap to retry.</Text>
                </Pressable>
              ) : tiles.length < (tiles[0]?.pages ?? 1) ? (
                <ActivityIndicator style={{ margin: 20 }} />
              ) : null}
            </View>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderRadius: radius.md, backgroundColor: colors.surface1 },
  pressed: { backgroundColor: colors.surface2 },
  copy: { flex: 1, gap: 1 },
  title: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.body, lineHeight: 21 },
  kind: { color: colors.muted, fontFamily: fonts.regular, fontSize: type.caption },
});

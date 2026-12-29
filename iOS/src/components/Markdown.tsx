import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import * as WebBrowser from "expo-web-browser";
import { marked, type Token, type Tokens } from "marked";
import { memo, useState, type ReactNode } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View, type TextStyle } from "react-native";
import { colors, fonts, radius, type } from "@/theme";
import { chatBlock } from "@/lib/chatBlocks";
import { InlineCanvas } from "./InlineCanvas";
import { ReplyButtons } from "./ReplyButtons";
import { withImageRuns, type ImageRun } from "@/lib/markdownImages";
import { columnWidths } from "@/lib/transcript";
import { Check, Copy, File, ImageSquare } from "./icons";
import { SidewaysScroll } from "./SidewaysScroll";
import { ThreadImages, useOpenThreadImage } from "./ThreadImages";

const LINKED_IMAGE = /\.(png|jpe?g|gif|webp|avif|heic|bmp)$/i;

function openLink(href: string) {
  if (/^https?:\/\//i.test(href)) void WebBrowser.openBrowserAsync(href, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET, controlsColor: colors.ink });
}

/**
 * A link in a reply. Web links open in a browser sheet; a link to an image on
 * the Mac opens it full screen; other files on the Mac can only open there.
 */
function MarkdownLink({ href, children }: { href: string; children: ReactNode }) {
  const openImage = useOpenThreadImage();
  const local = Boolean(href) && !/^(https?:|mailto:|tel:)/i.test(href);
  const onPress = () => {
    if (!local) return openLink(href);
    const path = href.replace(/^file:\/\/(localhost)?/i, "");
    if (LINKED_IMAGE.test(path)) return openImage(path, typeof children === "string" ? children : "");
    Alert.alert("This file is on your Mac", path);
  };
  if (!local) return <Text style={styles.link} onPress={onPress}>{children}</Text>;
  // Files on the Mac match the desktop's file links: its link blue and a file or image icon.
  const FileIcon = LINKED_IMAGE.test(href) ? ImageSquare : File;
  return (
    <Text style={styles.fileLink} onPress={onPress}>
      <FileIcon size={15} color={colors.focus} style={styles.fileLinkIcon} />{" "}{children}
    </Text>
  );
}

function inline(tokens: Token[] | undefined, keyPrefix: string, base?: TextStyle): ReactNode[] {
  return (tokens || []).map((token, index) => {
    const key = `${keyPrefix}-${index}`;
    switch (token.type) {
      case "strong":
        return <Text key={key} style={styles.strong}>{inline((token as Tokens.Strong).tokens, key)}</Text>;
      case "em":
        return <Text key={key} style={styles.em}>{inline((token as Tokens.Em).tokens, key)}</Text>;
      case "del":
        return <Text key={key} style={styles.del}>{inline((token as Tokens.Del).tokens, key)}</Text>;
      case "codespan":
        return <Text key={key} style={styles.codespan}>{decode((token as Tokens.Codespan).text)}</Text>;
      case "link": {
        const link = token as Tokens.Link;
        return <MarkdownLink key={key} href={link.href}>{inline(link.tokens, key)}</MarkdownLink>;
      }
      case "br":
        return "\n";
      case "image": {
        // Only table cells reach here: a cell holds text, so its image opens from a link.
        const image = token as Tokens.Image;
        return <MarkdownLink key={key} href={image.href}>{image.text || "Image"}</MarkdownLink>;
      }
      case "text": {
        const text = token as Tokens.Text;
        return text.tokens ? <Text key={key} style={base}>{inline(text.tokens, key)}</Text> : decode(text.text);
      }
      case "escape":
        return decode((token as Tokens.Escape).text);
      default:
        return "raw" in token ? decode(String(token.raw)) : "";
    }
  });
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };
function decode(text: string) {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (match) => ENTITIES[match] || match);
}

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await Clipboard.setStringAsync(code);
    if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }
  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHeader}>
        <Text style={styles.codeLang}>{lang || "code"}</Text>
        <Pressable onPress={copy} hitSlop={10} accessibilityLabel="Copy code" style={styles.copyButton}>
          {copied ? <Check size={14} color={colors.muted} weight="bold" /> : <Copy size={14} color={colors.muted} />}
        </Pressable>
      </View>
      <SidewaysScroll>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.codeScroll}>
          <Text style={styles.code} selectable>{code.replace(/\n$/, "")}</Text>
        </ScrollView>
      </SidewaysScroll>
    </View>
  );
}

function List({ token, depth, keyPrefix }: { token: Tokens.List; depth: number; keyPrefix: string }) {
  const start = typeof token.start === "number" ? token.start : 1;
  return (
    <View style={styles.list}>
      {token.items.map((item, index) => (
        <View key={`${keyPrefix}-${index}`} style={styles.listItem}>
          <Text style={styles.bullet}>{item.task ? (item.checked ? "☑" : "☐") : token.ordered ? `${start + index}.` : depth % 2 ? "◦" : "•"}</Text>
          <View style={styles.listBody}>{blocks(item.tokens, `${keyPrefix}-${index}`, depth + 1, true)}</View>
        </View>
      ))}
    </View>
  );
}

function blocks(tokens: Token[], keyPrefix: string, depth = 0, tight = false, streaming = false): ReactNode[] {
  return withImageRuns(tokens).map((token, index) => {
    const key = `${keyPrefix}-${index}`;
    if (token.type === "images") {
      const { images } = token as ImageRun;
      return <ThreadImages key={key} images={images} />;
    }
    switch (token.type) {
      case "space":
        return null;
      case "heading": {
        const heading = token as Tokens.Heading;
        return <Text key={key} style={[styles.heading, heading.depth <= 2 ? styles.headingLarge : null]}>{inline(heading.tokens, key)}</Text>;
      }
      case "paragraph":
        return <Text key={key} style={[styles.paragraph, tight && styles.tight]} selectable>{inline((token as Tokens.Paragraph).tokens, key)}</Text>;
      case "text": {
        const text = token as Tokens.Text;
        return <Text key={key} style={[styles.paragraph, styles.tight]} selectable>{text.tokens ? inline(text.tokens, key) : decode(text.text)}</Text>;
      }
      case "code": {
        const code = token as Tokens.Code;
        const block = chatBlock(code);
        if (block?.kind === "reply") return <ReplyButtons key={key} options={block.options} complete={block.complete} />;
        const fallback = <CodeBlock key={key} code={code.text} lang={code.lang || ""} />;
        if (block?.kind === "canvas" && !block.complete && streaming) {
          return <ActivityIndicator key={key} color={colors.muted} accessibilityLabel="Drawing chart" />;
        }
        if (block?.kind === "canvas" && block.complete) return <InlineCanvas key={key} source={code.text} fallback={fallback} />;
        return fallback;
      }
      case "list":
        return <List key={key} token={token as Tokens.List} depth={depth} keyPrefix={key} />;
      case "blockquote":
        return <View key={key} style={styles.quote}>{blocks((token as Tokens.Blockquote).tokens, key, depth)}</View>;
      case "hr":
        return <View key={key} style={styles.rule} />;
      case "table": {
        const table = token as Tokens.Table;
        const widths = columnWidths([table.header, ...table.rows].map((row) => row.map((cell) => cell.text)));
        return (
          <SidewaysScroll key={key}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tableScroll}>
            <View style={styles.table}>
              <View style={[styles.tableRow, styles.tableHead]}>
                {table.header.map((cell, cellIndex) => <Text key={cellIndex} style={[styles.tableCell, styles.tableHeadCell, { width: widths[cellIndex] }]}>{inline(cell.tokens, `${key}-h${cellIndex}`)}</Text>)}
              </View>
              {table.rows.map((row, rowIndex) => (
                <View key={rowIndex} style={styles.tableRow}>
                  {row.map((cell, cellIndex) => <Text key={cellIndex} style={[styles.tableCell, { width: widths[cellIndex] }]}>{inline(cell.tokens, `${key}-${rowIndex}-${cellIndex}`)}</Text>)}
                </View>
              ))}
            </View>
          </ScrollView>
          </SidewaysScroll>
        );
      }
      case "html":
        return <Text key={key} style={styles.paragraph}>{decode((token as Tokens.HTML).text)}</Text>;
      default:
        return "raw" in token && String(token.raw).trim() ? <Text key={key} style={styles.paragraph}>{String(token.raw)}</Text> : null;
    }
  });
}

/** Assistant replies as native text: headings, lists, code with copy, tables, quotes, and links. */
export const Markdown = memo(function Markdown({ text, streaming = false }: { text: string; streaming?: boolean }) {
  let tokens: Token[];
  try {
    tokens = marked.lexer(text || "", { gfm: true });
  } catch {
    return <Text style={styles.paragraph}>{text}</Text>;
  }
  return <View style={styles.root}>{blocks(tokens, "md", 0, false, streaming)}</View>;
});

const prose: TextStyle = { color: colors.inkSoft, fontFamily: fonts.regular, fontSize: type.reading, lineHeight: 27 };

const styles = StyleSheet.create({
  root: { gap: 12 },
  paragraph: prose,
  tight: { marginVertical: 0 },
  strong: { fontFamily: fonts.bold, color: colors.ink },
  em: { fontStyle: "italic" },
  del: { textDecorationLine: "line-through", color: colors.muted },
  link: { color: colors.ink, textDecorationLine: "underline", textDecorationColor: colors.quiet },
  fileLink: { color: colors.focus, textDecorationLine: "underline" },
  fileLinkIcon: { transform: [{ translateY: 2 }] },
  codespan: { fontFamily: fonts.mono, fontSize: type.reading - 2, color: colors.ink, backgroundColor: colors.fill },
  heading: { color: colors.ink, fontFamily: fonts.semibold, fontSize: type.reading + 1, lineHeight: 26, marginTop: 6 },
  headingLarge: { fontSize: type.heading + 1, lineHeight: 29 },
  codeBlock: { borderRadius: 10, backgroundColor: colors.fillQuiet, overflow: "hidden" },
  codeHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 12, paddingTop: 8 },
  codeLang: { color: colors.quiet, fontFamily: fonts.medium, fontSize: type.caption },
  copyButton: { padding: 4 },
  codeScroll: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 12 },
  code: { color: colors.inkSoft, fontFamily: fonts.mono, fontSize: 14, lineHeight: 21 },
  list: { gap: 8 },
  listItem: { flexDirection: "row", gap: 8 },
  bullet: { ...prose, color: colors.quiet, minWidth: 16, textAlign: "right" },
  listBody: { flex: 1, gap: 8 },
  quote: { borderLeftWidth: 2, borderLeftColor: colors.line, paddingLeft: 12, gap: 8 },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: 6 },
  tableScroll: { marginVertical: 2 },
  table: { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: radius.base, overflow: "hidden" },
  tableRow: { flexDirection: "row", borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  tableHead: { borderTopWidth: 0, backgroundColor: colors.fillQuiet },
  tableHeadCell: { color: colors.muted, fontFamily: fonts.semibold },
  tableCell: { ...prose, fontSize: type.prose, lineHeight: 22, paddingHorizontal: 10, paddingVertical: 7 },
});

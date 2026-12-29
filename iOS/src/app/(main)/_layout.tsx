import { Drawer } from "expo-router/drawer";
import { useWindowDimensions } from "react-native";
import { Sidebar } from "@/components/Sidebar";
import { useOutpost } from "@/lib/client";
import { colors } from "@/theme";

/**
 * The drawer pushes the chat aside to show the sidebar, like Claude's, and
 * opens with a swipe from anywhere on the left half once a Mac is paired.
 */
export default function MainLayout() {
  const { width } = useWindowDimensions();
  const { host } = useOutpost();
  return (
    <Drawer
      drawerContent={(props) => <Sidebar {...props} />}
      screenOptions={{
        headerShown: false,
        drawerType: "slide",
        drawerStyle: { width: Math.min(340, width * 0.84), backgroundColor: colors.shellFrame },
        overlayColor: "rgba(0, 0, 0, 0.35)",
        swipeEnabled: Boolean(host),
        swipeEdgeWidth: width / 2,
        sceneStyle: { backgroundColor: colors.surface0 },
      }}
    >
      <Drawer.Screen name="index" />
      <Drawer.Screen name="thread/[key]" />
    </Drawer>
  );
}

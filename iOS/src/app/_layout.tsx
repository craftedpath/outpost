import {PhoneSession} from "@/components/PhoneSession";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { JetBrainsMono_500Medium } from "@expo-google-fonts/jetbrains-mono/500Medium";
import { Manrope_400Regular } from "@expo-google-fonts/manrope/400Regular";
import { Manrope_500Medium } from "@expo-google-fonts/manrope/500Medium";
import { Manrope_600SemiBold } from "@expo-google-fonts/manrope/600SemiBold";
import { Manrope_700Bold } from "@expo-google-fonts/manrope/700Bold";
import { useFonts } from "expo-font";
import { DarkTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { CrashScreen } from "@/components/CrashScreen";
import { outpost } from "@/lib/client";
import { colors } from "@/theme";

SplashScreen.preventAutoHideAsync();

/** A render error anywhere shows its message instead of closing the app. */
export const ErrorBoundary = CrashScreen;

const navigationTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.surface0, card: colors.surface0, text: colors.ink, border: colors.line, primary: colors.ink },
};

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Manrope_400Regular, Manrope_500Medium, Manrope_600SemiBold, Manrope_700Bold, JetBrainsMono_400Regular, JetBrainsMono_500Medium });

  useEffect(() => {
    void outpost.start();
  }, []);

  useEffect(() => {
    if (fontsLoaded) void SplashScreen.hideAsync();
  }, [fontsLoaded]);

  if (!fontsLoaded) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.surface0 }}>
      <ThemeProvider value={navigationTheme}>
        <StatusBar style="light" />
        <PhoneSession><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.surface0 } }}>
          <Stack.Screen name="(main)" />
          <Stack.Screen name="pair" options={{ presentation: "fullScreenModal", animation: "fade" }} />
          <Stack.Screen name="settings" options={{ presentation: "formSheet", sheetAllowedDetents: [1], sheetGrabberVisible: false, sheetCornerRadius: 28, contentStyle: { backgroundColor: colors.modal } }} />
          <Stack.Screen name="code" options={{ presentation: "formSheet", sheetAllowedDetents: [0.66, 1], sheetGrabberVisible: true, sheetCornerRadius: 28, contentStyle: { backgroundColor: colors.modal } }} />
          <Stack.Screen name="model" options={{ presentation: "formSheet", sheetAllowedDetents: [0.66, 1], sheetGrabberVisible: true, sheetCornerRadius: 28, contentStyle: { backgroundColor: colors.modal } }} />
          <Stack.Screen name="permissions" options={{ presentation: "formSheet", sheetAllowedDetents: [0.5, 0.9], sheetGrabberVisible: true, sheetCornerRadius: 28, contentStyle: { backgroundColor: colors.modal } }} />
          <Stack.Screen name="run-place" options={{ presentation: "formSheet", sheetAllowedDetents: [0.5, 0.9], sheetGrabberVisible: true, sheetCornerRadius: 28, contentStyle: { backgroundColor: colors.modal } }} />
          <Stack.Screen name="place" options={{ presentation: "formSheet", sheetAllowedDetents: [0.5, 0.9], sheetGrabberVisible: true, sheetCornerRadius: 28, contentStyle: { backgroundColor: colors.modal } }} />
        </Stack></PhoneSession>
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

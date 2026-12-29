import { useContext, useMemo, type ReactElement } from "react";
import { DrawerGestureContext } from "react-native-drawer-layout";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

/**
 * Wraps a list that scrolls sideways inside a chat. The sidebar opens on a
 * right swipe from the left half of the screen, so without this, swiping back
 * through a gallery, table or code block opens the sidebar instead.
 */
export function SidewaysScroll({ children }: { children: ReactElement }) {
  const drawer = useContext(DrawerGestureContext);
  const gesture = useMemo(() => (drawer ? Gesture.Native().blocksExternalGesture(drawer) : Gesture.Native()), [drawer]);
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

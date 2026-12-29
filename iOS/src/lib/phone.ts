import { NativeModules, Platform } from "react-native";
import { useSyncExternalStore } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

export const phone = (action: string, args: object = {}): Promise<any> =>
  Platform.OS === "ios" ? NativeModules.OrbitPhone.call(action, args) : Promise.resolve(null);
type Share = { text?: string; photo?: string };
type Options = { alerts: boolean; live: boolean; watched: string[] };
const defaults: Options = { alerts: false, live: true, watched: [] };
let snapshot = { ready: false, lock: false, hosts: {} as Record<string, Options>, share: {} as Share };
const listeners = new Set<() => void>();
function update(patch: Partial<typeof snapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((fn) => fn());
}
export function usePhone() {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => snapshot,
  );
}
export async function loadOptions() {
  const saved = await AsyncStorage.getItem("orbit.phone");
  if (saved) update(JSON.parse(saved));
  update({ ready: true });
}
export function options(id: string) {
  return snapshot.hosts[id] ?? defaults;
}
export async function configure(id: string, patch: Partial<Options>, lock = snapshot.lock) {
  const hosts = { ...snapshot.hosts, [id]: { ...options(id), ...patch } };
  await AsyncStorage.setItem("orbit.phone", JSON.stringify({ hosts, lock }));
  update({ hosts, lock });
}
export function receiveShare(share: Share) {
  update({ share });
}
export async function clearShare() {
  await phone("clearShare");
  update({ share: {} });
}

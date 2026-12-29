import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";

/** A Mac this phone is paired with. The phone's private key never leaves the Keychain. */
export type HostRecord = {
  id: string;
  name: string;
  relayUrl: string;
  hostKey: string;
  phonePrivateKey: string;
  phonePublicKey: string;
  deviceId: string;
  pairedAt: string;
};

const HOST_IDS_KEY = "orbit.hostIds";
const ACTIVE_HOST_KEY = "orbit.activeHost";
const hostKey = (id: string) => `orbit.host.${id}`;
const cacheKey = (hostId: string, name: string) => `orbit.cache.${hostId}.${name}`;

// The web build exists for design QA only; it keeps secrets in localStorage.
const secure = Platform.OS === "web"
  ? {
      getItemAsync: async (key: string) => globalThis.localStorage?.getItem(key) ?? null,
      setItemAsync: async (key: string, value: string) => globalThis.localStorage?.setItem(key, value),
      deleteItemAsync: async (key: string) => globalThis.localStorage?.removeItem(key),
    }
  : SecureStore;

const secureOptions = Platform.OS === "web" ? undefined : { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await secure.getItemAsync(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function loadHosts(): Promise<HostRecord[]> {
  const ids = await readJson<string[]>(HOST_IDS_KEY, []);
  const hosts = await Promise.all(ids.map((id) => readJson<HostRecord | null>(hostKey(id), null)));
  return hosts.filter((host): host is HostRecord => Boolean(host));
}

export async function saveHost(host: HostRecord) {
  const ids = await readJson<string[]>(HOST_IDS_KEY, []);
  await secure.setItemAsync(hostKey(host.id), JSON.stringify(host), secureOptions);
  if (!ids.includes(host.id)) await secure.setItemAsync(HOST_IDS_KEY, JSON.stringify([...ids, host.id]), secureOptions);
}

export async function removeHost(id: string) {
  const ids = await readJson<string[]>(HOST_IDS_KEY, []);
  await secure.deleteItemAsync(hostKey(id));
  await secure.setItemAsync(HOST_IDS_KEY, JSON.stringify(ids.filter((item) => item !== id)), secureOptions);
  await clearHistory(id);
}

export async function clearHistory(id:string) {
  const keys = await AsyncStorage.getAllKeys();
  await AsyncStorage.multiRemove(keys.filter((key) => key.startsWith(`orbit.cache.${id}.`)));
}

export async function loadActiveHostId() {
  return (await secure.getItemAsync(ACTIVE_HOST_KEY)) || "";
}

export async function saveActiveHostId(id: string) {
  if (id) await secure.setItemAsync(ACTIVE_HOST_KEY, id, secureOptions);
  else await secure.deleteItemAsync(ACTIVE_HOST_KEY);
}

/** Last-seen places and threads, so the app opens instantly while it reconnects. */
export async function readCache<T>(hostId: string, name: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(cacheKey(hostId, name));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function writeCache(hostId: string, name: string, value: unknown) {
  try {
    await AsyncStorage.setItem(cacheKey(hostId, name), JSON.stringify(value));
  } catch {
    // The cache is a convenience; a failed write only costs a slower next open.
  }
}

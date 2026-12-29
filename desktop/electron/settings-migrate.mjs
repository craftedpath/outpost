import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  KEYCHAIN_SERVICES,
  LEGACY_STORE_NAMES,
  LEGACY_SUPPORT_DIR_NAMES,
  STORE_NAME,
  SUPPORT_FILE_NAMES,
  adoptLocalSettings,
  isEmptySupportFile,
  keychainTargetsFromSettings,
  legacyKeychainServices,
  migratePersistedValue,
} from "../src/appIdentity.js";

const execFileAsync = promisify(execFile);
const KEYCHAIN_ACCOUNT = process.env.USER || "local-user";
const KEYCHAIN_EXPECT_SCRIPT = String.raw`
log_user 0
set timeout 15
spawn /usr/bin/security add-generic-password -a $env(ORBIT_KEYCHAIN_ACCOUNT) -s $env(ORBIT_KEYCHAIN_SERVICE) -U -w
expect {
  -re {(?i)password data for new item:} {
    send -- "$env(ORBIT_KEYCHAIN_SECRET)\r"
    exp_continue
  }
  -re {(?i)retype password for new item:} {
    send -- "$env(ORBIT_KEYCHAIN_SECRET)\r"
    exp_continue
  }
  eof {
    catch wait result
    exit [lindex $result 3]
  }
  timeout { exit 124 }
}
`;

export async function readDarwinKeychain(service) {
  if (process.platform !== "darwin" || !service) return "";
  try {
    const { stdout } = await execFileAsync("/usr/bin/security", ["find-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", service, "-w"]);
    return stdout.trim();
  } catch {
    return "";
  }
}

export async function writeDarwinKeychain(service, value) {
  if (process.platform !== "darwin" || !service || !value) return;
  await execFileAsync("/usr/bin/expect", ["-c", KEYCHAIN_EXPECT_SCRIPT], {
    env: {
      ...process.env,
      ORBIT_KEYCHAIN_ACCOUNT: KEYCHAIN_ACCOUNT,
      ORBIT_KEYCHAIN_SERVICE: service,
      ORBIT_KEYCHAIN_SECRET: value,
    },
    timeout: 20_000,
    maxBuffer: 64 * 1024,
  });
}

export async function deleteDarwinKeychain(service) {
  if (process.platform !== "darwin" || !service) return;
  await execFileAsync("/usr/bin/security", ["delete-generic-password", "-a", KEYCHAIN_ACCOUNT, "-s", service]).catch(() => {});
}

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

export function loadLegacyStoreCandidates(appSupport) {
  const candidates = [];
  for (const dirName of LEGACY_SUPPORT_DIR_NAMES) {
    for (const storeName of LEGACY_STORE_NAMES) {
      const path = join(appSupport, dirName, `${storeName}.json`);
      const data = readJsonFile(path);
      if (data) candidates.push({ name: storeName, path, data });
    }
  }
  return candidates;
}

export function migrateElectronStore({ appSupport, userData, store }) {
  const current = store.store || {};
  const result = adoptLocalSettings(current, loadLegacyStoreCandidates(appSupport));
  if (!result.data) return result;
  store.store = {
    ...result.data,
    identity: { ...(result.data.identity || {}), migratedToOrbit: true },
  };
  if (userData && !existsSync(userData)) mkdirSync(userData, { recursive: true });
  return result;
}

export function migrateElectronStoreFile({ appSupport, destPath }) {
  const current = readJsonFile(destPath);
  const result = adoptLocalSettings(current, loadLegacyStoreCandidates(appSupport));
  if (!result.data) return result;
  mkdirSync(join(destPath, ".."), { recursive: true });
  writeFileSync(destPath, JSON.stringify({
    ...result.data,
    identity: { ...(result.data.identity || {}), migratedToOrbit: true },
  }, null, 2));
  return result;
}

async function readSupportJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

export async function migrateSupportFiles({ appSupport, destDir }) {
  await mkdir(destDir, { recursive: true });
  const copied = [];
  for (const fileName of SUPPORT_FILE_NAMES) {
    const destPath = join(destDir, fileName);
    const current = await readSupportJson(destPath);
    if (current && !isEmptySupportFile(fileName, current)) continue;
    for (const dirName of LEGACY_SUPPORT_DIR_NAMES) {
      const source = await readSupportJson(join(appSupport, dirName, fileName));
      if (!source || isEmptySupportFile(fileName, source)) continue;
      await writeFile(destPath, JSON.stringify(migratePersistedValue(source), null, 2), {
        encoding: "utf8",
        mode: 0o600,
      });
      copied.push(fileName);
      break;
    }
  }
  return copied;
}

export async function migrateKeychainSecrets({ readSecret, writeSecret, services = KEYCHAIN_SERVICES }) {
  const copied = [];
  for (const service of services) {
    const current = await readSecret(service);
    if (current) continue;
    for (const alias of legacyKeychainServices(service)) {
      const value = await readSecret(alias);
      if (!value) continue;
      await writeSecret(service, value);
      copied.push(service);
      break;
    }
  }
  return copied;
}

export async function migrateLocalUserSettings({
  appSupport,
  destDir,
  store = null,
  destStorePath = null,
  readSecret = null,
  writeSecret = null,
  connectorRecords = [],
}) {
  const storeResult = store
    ? migrateElectronStore({ appSupport, userData: destDir, store })
    : destStorePath
      ? migrateElectronStoreFile({ appSupport, destPath: destStorePath })
      : { data: null, adopted: false, source: null };
  const supportFiles = await migrateSupportFiles({ appSupport, destDir });
  const destConnectors = Array.isArray(connectorRecords) && connectorRecords.length
    ? connectorRecords
    : await readSupportJson(join(destDir, "connectors.json")) || [];
  const services = keychainTargetsFromSettings(storeResult.data || {}, destConnectors);
  const keychain = readSecret && writeSecret
    ? await migrateKeychainSecrets({ readSecret, writeSecret, services })
    : [];
  return {
    store: storeResult,
    supportFiles,
    keychain,
  };
}

export { STORE_NAME };

// One copy of the wire protocol and thread sync, shared with the desktop host.
export {
  NEW_THREAD_ID,
  PAIRING_LINK_PREFIX,
  REMOTE_PROTOCOL_VERSION,
  base64UrlDecode,
  base64UrlEncode,
  createNoiseInitiator,
  decodeJson,
  decodePairingLink,
  encodeJson,
  openFrame,
  parseRemoteThreadKey,
  relaySocketUrl,
  remoteThreadKey,
  safetyNumber,
  sealFrame,
} from "../../../desktop/src/remoteProtocol.js";
export { applyThreadPatch } from "../../../desktop/src/remoteThreadSync.js";

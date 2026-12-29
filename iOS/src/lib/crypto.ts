import * as ExpoCrypto from "expo-crypto";
import { createNobleCrypto } from "./nobleCrypto";

export const phoneCrypto = createNobleCrypto((length) => ExpoCrypto.getRandomBytes(length));

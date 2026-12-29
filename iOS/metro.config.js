const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// The wire protocol and thread sync live in the desktop app so both ends share one copy.
config.watchFolders = [path.resolve(__dirname, "../desktop/src")];

module.exports = config;

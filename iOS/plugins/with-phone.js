const { withFinalizedMod } = require("expo/config-plugins");
const { execFileSync } = require("node:child_process");

// Apply after Expo writes the project and scene delegate. Re-running is safe.
module.exports = (config) =>
  withFinalizedMod(config, [
    "ios",
    (next) => {
      execFileSync("ruby", ["scripts/native.rb"], { cwd: next.modRequest.projectRoot, stdio: "inherit" });
      return next;
    },
  ]);

const { withAppDelegate, withInfoPlist } = require("expo/config-plugins");

/**
 * iOS 27 stops apps at launch unless they adopt the UIScene life cycle. Expo
 * SDK 57 ships the scene delegate (EXExpoAppSceneDelegate), but its prebuild
 * template still creates the window in the app delegate. This registers the
 * scene delegate and leaves window creation and React Native startup to it.
 */
function withSceneManifest(config) {
  return withInfoPlist(config, (next) => {
    next.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          { UISceneConfigurationName: "Default Configuration", UISceneDelegateClassName: "EXExpoAppSceneDelegate" },
        ],
      },
    };
    return next;
  });
}

function withSceneAppDelegate(config) {
  return withAppDelegate(config, (next) => {
    if (next.modResults.language !== "swift") throw new Error("with-scene-lifecycle expects a Swift AppDelegate.");
    let source = next.modResults.contents;
    if (!source.includes("ExpoReactNativeFactoryProvider")) {
      source = source.replace(/class AppDelegate: ExpoAppDelegate \{/, "class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {");
    }
    // The scene delegate creates the window and starts React Native into it.
    source = source.replace(/\n#if os\(iOS\) \|\| os\(tvOS\)\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n\s*factory\.startReactNative\([\s\S]*?\)\n#endif\n/, "\n");
    if (!source.includes("ExpoReactNativeFactoryProvider") || source.includes("UIScreen.main.bounds")) {
      throw new Error("with-scene-lifecycle could not update AppDelegate.swift; the Expo template changed.");
    }
    next.modResults.contents = source;
    return next;
  });
}

module.exports = function withSceneLifecycle(config) {
  return withSceneAppDelegate(withSceneManifest(config));
};

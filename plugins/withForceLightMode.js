const { withAndroidStyles, withAndroidManifest } = require("expo/config-plugins");

/**
 * Expo config plugin that aggressively disables Android's dark mode / force-dark.
 * Uses multiple strategies to ensure it works on Android 16+:
 * 1. Sets forceDarkAllowed=false on AppTheme
 * 2. Sets isLightTheme=true on AppTheme
 * 3. Adds uiMode android:configChanges to prevent activity recreation on theme change
 */
module.exports = function withForceLightMode(config) {
  // Strategy 1: Modify styles.xml
  config = withAndroidStyles(config, (config) => {
    const styles = config.modResults;

    const appTheme = styles.resources.style.find(
      (style) => style.$.name === "AppTheme"
    );

    if (appTheme) {
      if (!appTheme.item) appTheme.item = [];

      // Remove existing entries to avoid duplicates
      appTheme.item = appTheme.item.filter(
        (item) =>
          item.$.name !== "android:forceDarkAllowed" &&
          item.$.name !== "android:isLightTheme" &&
          item.$.name !== "android:windowLightStatusBar" &&
          item.$.name !== "android:windowLightNavigationBar"
      );

      // Force light mode at native theme level
      appTheme.item.push({ $: { name: "android:forceDarkAllowed" }, _: "false" });
      appTheme.item.push({ $: { name: "android:isLightTheme" }, _: "true" });
      appTheme.item.push({ $: { name: "android:windowLightStatusBar" }, _: "true" });
      appTheme.item.push({ $: { name: "android:windowLightNavigationBar" }, _: "true" });
    }

    return config;
  });

  // Strategy 2: Add uiMode to configChanges in AndroidManifest
  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults;
    const application = manifest.manifest.application[0];
    const mainActivity = application.activity.find(
      (activity) => activity.$["android:name"] === ".MainActivity"
    );

    if (mainActivity) {
      const configChanges = mainActivity.$["android:configChanges"] || "";
      if (!configChanges.includes("uiMode")) {
        mainActivity.$["android:configChanges"] = configChanges
          ? `${configChanges}|uiMode`
          : "uiMode";
      }
    }

    return config;
  });

  return config;
};

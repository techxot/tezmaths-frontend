const { withAndroidStyles } = require("expo/config-plugins");

/**
 * Expo config plugin that disables Android's "Force Dark" mode at the native level.
 * This prevents the system from inverting colors when the device is in dark mode,
 * ensuring text is always visible regardless of system theme settings.
 */
module.exports = function withForceLightMode(config) {
  return withAndroidStyles(config, (config) => {
    const styles = config.modResults;

    // Find the AppTheme style
    const appTheme = styles.resources.style.find(
      (style) => style.$.name === "AppTheme"
    );

    if (appTheme) {
      // Remove existing forceDarkAllowed if present
      appTheme.item = (appTheme.item || []).filter(
        (item) => item.$.name !== "android:forceDarkAllowed"
      );

      // Add forceDarkAllowed = false
      appTheme.item.push({
        $: { name: "android:forceDarkAllowed" },
        _: "false",
      });
    }

    return config;
  });
};

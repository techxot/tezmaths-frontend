const { withGradleProperties } = require("expo/config-plugins");

/**
 * Expo config plugin to increase AsyncStorage SQLite database size limit.
 * Default is 6MB — we increase to 50MB to prevent SQLITE_FULL errors.
 */
module.exports = function withAsyncStorageSize(config, size = 50) {
  return withGradleProperties(config, (config) => {
    // Remove existing entry if present
    config.modResults = config.modResults.filter(
      (item) => !(item.type === "property" && item.key === "AsyncStorage_db_size_in_MB")
    );

    // Add our property
    config.modResults.push({
      type: "property",
      key: "AsyncStorage_db_size_in_MB",
      value: String(size),
    });

    return config;
  });
};

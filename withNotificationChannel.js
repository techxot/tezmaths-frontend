const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

module.exports = function withNotificationChannel(config) {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const manifestPath = path.join(
        config.modRequest.platformProjectRoot,
        'app/src/main/AndroidManifest.xml'
      );
      
      let manifestStr = fs.readFileSync(manifestPath, 'utf-8');
      
      const metaDataStr = '<meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="default-v2" />';
      
      // Prevent duplicates
      if (!manifestStr.includes('default_notification_channel_id')) {
        manifestStr = manifestStr.replace(
          '</application>',
          `    ${metaDataStr}\n  </application>`
        );
        fs.writeFileSync(manifestPath, manifestStr);
        console.log("========= DANGEROUS MOD: SUCCESSFULLY INJECTED CHANNEL ID =========");
      }

      return config;
    },
  ]);
};

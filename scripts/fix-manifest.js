const fs = require('fs');
const path = require('path');

const manifestPath = path.join(__dirname, '../android/app/src/main/AndroidManifest.xml');

if (fs.existsSync(manifestPath)) {
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  
  const metaDataTag = '<meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="default-v2"/>';
  
  if (!manifest.includes('default_notification_channel_id')) {
    manifest = manifest.replace('</application>', `    ${metaDataTag}\n  </application>`);
    fs.writeFileSync(manifestPath, manifest);
    console.log('✅ Injected default_notification_channel_id into AndroidManifest.xml');
  } else {
    console.log('✅ default_notification_channel_id already exists in AndroidManifest.xml');
  }
} else {
  console.log('⚠️ AndroidManifest.xml not found. This is normal if prebuild has not run yet.');
}

import fs from 'node:fs';
import path from 'node:path';

const gradlePath = path.join(process.cwd(), 'android/app/build.gradle');
if (!fs.existsSync(gradlePath)) throw new Error('android/app/build.gradle not found');
let gradle = fs.readFileSync(gradlePath, 'utf8');
const versionName = process.env.APP_VERSION;
const versionCode = Number(process.env.APP_VERSION_CODE);
if (!versionName || !Number.isInteger(versionCode) || versionCode < 1) throw new Error('APP_VERSION and APP_VERSION_CODE are required');
if (!process.env.ANDROID_KEYSTORE_PASSWORD || !process.env.ANDROID_KEY_ALIAS || !process.env.ANDROID_KEY_PASSWORD) throw new Error('Android signing secrets are missing');

gradle = gradle.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
gradle = gradle.replace(/versionName\s+["'][^"']+["']/, `versionName "${versionName}"`);
if (!gradle.includes('signingConfigs {')) {
  gradle = gradle.replace(/buildTypes\s*\{/, `signingConfigs {
        release {
            storeFile file(System.getenv("ANDROID_KEYSTORE_PATH"))
            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_KEY_ALIAS")
            keyPassword System.getenv("ANDROID_KEY_PASSWORD")
        }
    }

    buildTypes {`);
}
gradle = gradle.replace(/release\s*\{([^}]*)\}/s, (block) => {
  if (block.includes('signingConfig')) return block;
  return block.replace('release {', 'release {\n            signingConfig signingConfigs.release');
});
fs.writeFileSync(gradlePath, gradle);

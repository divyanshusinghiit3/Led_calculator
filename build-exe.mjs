import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rootDir = __dirname;
const distDir = path.join(rootDir, 'dist');
const distZip = path.join(rootDir, 'dist.zip');
const exeOut = path.join(rootDir, 'LED_Calculator.exe');
const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';

// Step 0: Kill any running instance, including old copies with different
// names (LED_Calculator_Revised.exe, LED_Calculator_REVISED_FIXED.exe, ...).
// Those copies kept the global mutex alive and prevented the new EXE from
// starting, so the user kept seeing the previous build.
try {
  execSync('powershell -NoProfile -Command "Get-Process | Where-Object { $_.ProcessName -like \'LED_Calculator*\' } | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 600"');
} catch (e) {}

// Also clean AppData cache
try {
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const appDir = path.join(localAppData, 'LED_Calculator_App');
    if (fs.existsSync(appDir)) {
      fs.rmSync(appDir, { recursive: true, force: true });
    }
  }
} catch (e) {}

console.log('=== Step 1: Building production web bundle ===');
execSync('npm run build', { cwd: rootDir, stdio: 'inherit' });

console.log('\n=== Step 2: Ensuring fresh Light Forms icon.ico is generated ===');
execSync('powershell -NoProfile -ExecutionPolicy Bypass -File create-icon.ps1', { cwd: rootDir, stdio: 'inherit' });

console.log('\n=== Step 3: Compressing dist into dist.zip ===');
if (fs.existsSync(distZip)) fs.unlinkSync(distZip);
execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${distDir}\\*' -DestinationPath '${distZip}' -Force"`, {
  stdio: 'inherit',
});

console.log('\n=== Step 4: Compiling standalone native Windows EXE ===');
const cscArgs = [
  '/target:winexe',
  '/optimize+',
  `/res:${distZip},dist.zip`,
  `/win32icon:${path.join(rootDir, 'icon.ico')}`,
  '/r:System.dll',
  '/r:System.Core.dll',
  '/r:System.IO.Compression.dll',
  '/r:System.IO.Compression.FileSystem.dll',
  '/r:System.Drawing.dll',
  '/r:System.Windows.Forms.dll',
  `/out:${exeOut}`,
  path.join(rootDir, 'src-exe', 'Program.cs'),
];

execSync(`"${cscPath}" ${cscArgs.join(' ')}`, { cwd: rootDir, stdio: 'inherit' });

console.log('\n=== Step 5: Copying to distribution locations ===');
const targets = [
  path.join(rootDir, 'LED_Calculator_Revised.exe'),
  path.join(rootDir, 'LED_Calculator_REVISED_FIXED.exe'),
  path.join(rootDir, 'LED_Calculator_Offline', 'LED_Calculator.exe'),
  'c:\\Users\\shiva\\OneDrive\\Desktop\\LED_Calculator.exe',
  'c:\\Users\\shiva\\OneDrive\\Desktop\\light forms\\LED_Calculator.exe',
  'c:\\Users\\shiva\\OneDrive\\Desktop\\light_forms\\LED_Calculator.exe',
  'c:\\Users\\shiva\\OneDrive\\Desktop\\Pavk\\LED_Calculator.exe',
];

for (const target of targets) {
  try {
    const parentDir = path.dirname(target);
    if (fs.existsSync(parentDir)) {
      fs.copyFileSync(exeOut, target);
      console.log(`   ✓ Copied to: ${target}`);
    }
  } catch (err) {
    console.warn(`   ✗ Could not copy to ${target}: ${err.message}`);
  }
}

// Sync dist files to LED_Calculator_Offline folder
const offlineDir = path.join(rootDir, 'LED_Calculator_Offline');
if (fs.existsSync(offlineDir)) {
  try {
    // Drop the old hashed assets first. A plain copy leaves every previous
    // index-*.js behind, which bloats the folder and makes it hard to tell
    // which bundle is actually current.
    fs.rmSync(path.join(offlineDir, 'assets'), { recursive: true, force: true });
    fs.cpSync(distDir, offlineDir, { recursive: true, force: true });
    // Remove legacy PWA files that are no longer part of the build. Leaving
    // them behind can make an installed shortcut keep using an old worker.
    for (const stale of ['registerSW.js', 'manifest.webmanifest']) {
      const stalePath = path.join(offlineDir, stale);
      if (fs.existsSync(stalePath)) fs.unlinkSync(stalePath);
    }
    for (const file of fs.readdirSync(offlineDir)) {
      if (/^workbox-.*\.js$/i.test(file)) fs.unlinkSync(path.join(offlineDir, file));
    }
    // Re-copy the exe inside offline folder
    fs.copyFileSync(exeOut, path.join(offlineDir, 'LED_Calculator.exe'));
    console.log(`   ✓ Synced web assets into: ${offlineDir}`);
  } catch (e) {
    console.warn('   Could not sync offline dir:', e.message);
  }
}

// Clean temporary dist.zip
if (fs.existsSync(distZip)) fs.unlinkSync(distZip);

const stats = fs.statSync(exeOut);
const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);
console.log(`\n🎉 STANDALONE EXECUTABLE CREATED SUCCESSFULLY!`);
console.log(`   Primary File: ${exeOut}`);
console.log(`   Desktop File: c:\\Users\\shiva\\OneDrive\\Desktop\\LED_Calculator.exe`);
console.log(`   Size: ${stats.size} bytes (~${sizeMb} MB)`);
console.log(`   No Node.js, Python, or Internet required on any PC.`);


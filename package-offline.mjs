import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const rootDir = __dirname;
const distDir = path.join(rootDir, 'dist');
const outDir = path.join(rootDir, 'LED_Calculator_Offline');
const zipPath = path.join(rootDir, 'LED_Calculator_Offline.zip');

console.log('--- Step 1: Building production bundle & native executable ---');
execSync('npm run build:exe', { cwd: rootDir, stdio: 'inherit' });

console.log('--- Step 2: Preparing offline distribution folder ---');
if (fs.existsSync(outDir)) {
  fs.rmSync(outDir, { recursive: true, force: true });
}
fs.mkdirSync(outDir, { recursive: true });

// Copy dist contents recursively
function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

copyDir(distDir, outDir);

// Copy launcher scripts & executable
fs.copyFileSync(
  path.join(rootDir, 'portable', 'START_LED_CALCULATOR.bat'),
  path.join(outDir, 'START_LED_CALCULATOR.bat')
);
fs.copyFileSync(
  path.join(rootDir, 'portable', 'server.ps1'),
  path.join(outDir, 'server.ps1')
);
if (fs.existsSync(path.join(rootDir, 'LED_Calculator.exe'))) {
  fs.copyFileSync(
    path.join(rootDir, 'LED_Calculator.exe'),
    path.join(outDir, 'LED_Calculator.exe')
  );
}

// Write README_OFFLINE.txt
const readmeContent = `================================================================================
  LED STRIP STOCK-CUT OPTIMIZER (LED Fixture Studio v2.0)
  PORTABLE OFFLINE EDITION
================================================================================

This package is 100% self-contained and requires NO internet connection to run.
It includes all required code, fonts (Inter & JetBrains Mono), icons, and assets.

--------------------------------------------------------------------------------
HOW TO RUN ON ANY WINDOWS PC (NO INSTALLATION REQUIRED):
--------------------------------------------------------------------------------
1. Copy this entire "LED_Calculator_Offline" folder (or extract from the ZIP) 
   onto ANY PC (via USB flash drive, external drive, or local network).
2. Open the folder and double-click:
   
   👉  START_LED_CALCULATOR.bat

3. A local server will start automatically (using Windows's built-in PowerShell),
   and your default web browser (Edge, Chrome, Brave, etc.) will open to:
   http://localhost:8080/

4. That's it! The calculator is ready to use.

--------------------------------------------------------------------------------
OPTIONAL: INSTALL AS A DESKTOP APP (PWA):
--------------------------------------------------------------------------------
While the app is open in Google Chrome or Microsoft Edge:
- In the browser address bar, click the "Install" icon (or Menu -> Apps -> "Install this site as an app").
- The LED Calculator will now have its own dedicated desktop icon and window, 
  just like a native desktop software application!

--------------------------------------------------------------------------------
FEATURES IN THIS OFFLINE VERSION:
--------------------------------------------------------------------------------
✔ 100% Offline: Zero external CDN calls or analytics.
✔ Variable End Gap: Configurable from 0mm to 4mm with live presets & deductions.
✔ Interactive Cutting-Stock Algorithm: Real-time stock matching and joint minimization.
✔ PDF Spec Sheet & Cut List Export: Generates professional shop PDFs locally in browser.
✔ Local Storage Persistence: Preserves inventory and batch calculation logs automatically.

--------------------------------------------------------------------------------
STOPPING THE SERVER:
--------------------------------------------------------------------------------
To stop the local server, simply close the black command prompt window or press Ctrl+C.
================================================================================
`;

fs.writeFileSync(path.join(outDir, 'README_OFFLINE.txt'), readmeContent, 'utf-8');

console.log('--- Step 3: Compressing to LED_Calculator_Offline.zip ---');
if (fs.existsSync(zipPath)) {
  fs.unlinkSync(zipPath);
}

// Use powershell Compress-Archive
try {
  execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${outDir}\\*' -DestinationPath '${zipPath}' -Force"`, {
    stdio: 'inherit',
  });
  console.log(`\n🎉 Success! Portable package created:`);
  console.log(`   Folder: ${outDir}`);
  console.log(`   ZIP:    ${zipPath}`);
} catch (err) {
  console.warn('Compress-Archive failed, but folder is ready at:', outDir);
}

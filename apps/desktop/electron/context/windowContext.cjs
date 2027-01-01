const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function resolveWindowContextSourcePath() {
  const localPath = path.resolve(__dirname, '..', 'scripts', 'AstrixWindowContext.cs');
  const unpacked = localPath.replace(/app\.asar([\\/])/i, 'app.asar.unpacked$1');
  return unpacked !== localPath && fs.existsSync(unpacked) ? unpacked : localPath;
}

function ensureWindowContextBinary({
  sourcePath = resolveWindowContextSourcePath(),
  cacheDir = path.join(os.tmpdir(), 'astrix-voice-bin'),
} = {}) {
  if (process.platform !== 'win32' || !fs.existsSync(sourcePath)) {
    return null;
  }
  const windir = process.env.WINDIR || 'C:\\Windows';
  const cscPath = path.join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!fs.existsSync(cscPath)) {
    return null;
  }
  const hash = crypto.createHash('sha256').update(fs.readFileSync(sourcePath)).digest('hex').slice(0, 12);
  fs.mkdirSync(cacheDir, { recursive: true });
  const exePath = path.join(cacheDir, `AstrixWindowContext-${hash}.exe`);
  if (fs.existsSync(exePath)) {
    return exePath;
  }
  try {
    execFileSync(cscPath, ['/nologo', '/optimize+', '/target:exe', `/out:${exePath}`, sourcePath], {
      windowsHide: true,
      shell: false,
      timeout: 15000,
      stdio: 'pipe',
    });
    return fs.existsSync(exePath) ? exePath : null;
  } catch {
    return null;
  }
}

function normalizeWindowContext(raw) {
  if (!raw || raw.ok !== true) {
    return null;
  }
  const processName = String(raw.processName || '').trim();
  const windowTitle = String(raw.windowTitle || '').trim();
  const lowerProc = processName.toLowerCase();
  const lowerTitle = windowTitle.toLowerCase();

  if (
    lowerTitle.includes('astrix mini assistant') ||
    lowerTitle.includes('astrix — ai device automation') ||
    lowerTitle.includes('astrix - ai device automation')
  ) {
    return { ignoredSelf: true };
  }

  let browserName = '';
  if (lowerProc === 'chrome') browserName = 'Google Chrome';
  else if (lowerProc === 'msedge') browserName = 'Microsoft Edge';
  else if (lowerProc === 'firefox') browserName = 'Mozilla Firefox';
  else if (lowerProc === 'brave') browserName = 'Brave';

  let activeApplication = processName || 'Desktop';
  if (browserName) {
    if (lowerTitle.includes('chatgpt')) activeApplication = 'ChatGPT';
    else if (lowerTitle.includes('instagram')) activeApplication = 'Instagram';
    else if (lowerTitle.includes('youtube')) activeApplication = 'YouTube';
    else if (lowerTitle.includes('github')) activeApplication = 'GitHub';
    else if (lowerTitle.includes('gmail')) activeApplication = 'Gmail';
    else activeApplication = browserName;
  } else if (lowerProc === 'code') {
    activeApplication = 'VS Code';
  } else if (lowerProc === 'explorer') {
    activeApplication = 'File Explorer';
  } else if (lowerProc.includes('antigravity')) {
    activeApplication = 'Antigravity';
  } else if (lowerProc === 'notepad') {
    activeApplication = 'Notepad';
  }

  return {
    ignoredSelf: false,
    activeApplication,
    processName,
    windowTitle,
    browserName,
    handle: Number(raw.handle || 0),
    pid: Number(raw.pid || 0),
    isMinimized: Boolean(raw.isMinimized),
    bounds: raw.bounds || null,
    timestamp: new Date().toISOString(),
  };
}

module.exports = {
  ensureWindowContextBinary,
  normalizeWindowContext,
  resolveWindowContextSourcePath,
};

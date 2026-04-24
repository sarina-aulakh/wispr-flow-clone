'use strict';

const {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  clipboard,
  screen,
  systemPreferences,
} = require('electron');
const path = require('path');
const os = require('os');
const fs = require('fs');
const http = require('http');
const { spawn, execSync, exec } = require('child_process');
const { applyCodeMap, countCodeKeywords } = require('./codeMapper');

// ─── App state ────────────────────────────────────────────────────────────

let win = null;

// Python subprocess
let pythonProcess = null;
let pythonReady = false;
let pythonBuffer = '';
let pendingResolve = null;

// Recording
let currentRecording = null;
let currentFileStream = null;
let currentTempPath = null;

// State machine: IDLE | RECORDING | TRANSCRIBING | PREVIEWING | ERROR
let appState = 'IDLE';
let previousApp = null;
let recordingStartTime = 0;
let autoHideTimer = null;
let currentTranscript = '';

// Code mode: 'auto' detects from transcript; 'code'/'prose' are manual overrides
let codeModeManual = 'auto';

// ─── Window ───────────────────────────────────────────────────────────────

function createWindow() {
  const { width } = screen.getPrimaryDisplay().workAreaSize;
  const W = 400;
  const H = 68;

  win = new BrowserWindow({
    width: W,
    height: H,
    x: Math.round((width - W) / 2),
    y: 64,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    focusable: false,   // never steal focus from the previous app
    hasShadow: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    show: false,
    vibrancy: 'under-window',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  if (app.dock) app.dock.hide();
}

// ─── Python subprocess ────────────────────────────────────────────────────

function spawnPython() {
  // Prefer the local venv (created with a Python version that supports all deps)
  const venvPython = path.join(__dirname, '.venv', 'bin', 'python3');
  let python3 = fs.existsSync(venvPython) ? venvPython : 'python3';
  if (python3 === 'python3') {
    try {
      python3 = execSync('which python3', { timeout: 2000 }).toString().trim();
    } catch (_) {}
  }

  const scriptPath = path.join(__dirname, 'whisper_transcribe.py');
  pythonProcess = spawn(python3, [scriptPath], { env: process.env });

  pythonProcess.stdout.on('data', (chunk) => {
    pythonBuffer += chunk.toString();
    let nl;
    while ((nl = pythonBuffer.indexOf('\n')) !== -1) {
      const line = pythonBuffer.slice(0, nl).trim();
      pythonBuffer = pythonBuffer.slice(nl + 1);
      if (!line) continue;
      if (line === 'READY') {
        pythonReady = true;
        console.log('[wispr] Whisper model ready');
      } else if (pendingResolve) {
        const resolve = pendingResolve;
        pendingResolve = null;
        resolve(line);
      }
    }
  });

  pythonProcess.stderr.on('data', (d) => {
    // faster-whisper writes download/progress info here — log but don't surface to user
    process.stderr.write('[py] ' + d.toString());
  });

  pythonProcess.on('exit', (code) => {
    pythonReady = false;
    console.error('[wispr] Python process exited with code', code);
  });

  pythonProcess.on('error', (err) => {
    console.error('[wispr] Failed to start Python:', err.message);
  });
}

function transcribe(wavPath) {
  return new Promise((resolve, reject) => {
    if (!pythonReady) {
      reject(new Error('Whisper model not ready — try again in a moment'));
      return;
    }
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (pendingResolve === resolve) pendingResolve = null;
        reject(new Error('Transcription timed out'));
      }
    }, 60000);

    pendingResolve = (text) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        resolve(text);
      }
    };
    pythonProcess.stdin.write(wavPath + '\n');
  });
}

// ─── Ollama AI formatting (optional) ─────────────────────────────────────

function formatWithOllama(code) {
  return new Promise((resolve) => {
    const prompt =
      'You are a JavaScript code formatter. The following is machine-transcribed ' +
      'dictated code with possible spacing and syntax issues. Fix indentation, ' +
      'spacing, and obvious syntax errors. Infer missing brackets or parens where ' +
      'unambiguous. Return ONLY the corrected code, no explanation, no markdown:\n\n' +
      code;

    const body = JSON.stringify({ model: 'codellama', prompt, stream: false });

    const req = http.request(
      {
        hostname: 'localhost',
        port: 11434,
        path: '/api/generate',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (d) => { raw += d; });
        res.on('end', () => {
          try {
            const json = JSON.parse(raw);
            if (json.error) { resolve(code); return; }  // model not pulled
            resolve((json.response || '').trim() || code);
          } catch (_) {
            resolve(code);
          }
        });
      }
    );

    req.on('error', () => resolve(code));        // Ollama not running → skip silently
    req.setTimeout(15000, () => { req.destroy(); resolve(code); });
    req.write(body);
    req.end();
  });
}

// ─── Recording ────────────────────────────────────────────────────────────

function startRecording() {
  const recorder = require('node-record-lpcm16');
  currentTempPath = path.join(os.tmpdir(), `wispr-${Date.now()}.wav`);
  currentFileStream = fs.createWriteStream(currentTempPath);

  currentRecording = recorder.record({
    sampleRate: 16000,
    channels: 1,
    audioType: 'wav',
    recorder: 'sox',
    silence: '0',
    keepSilence: true,
  });

  currentRecording.stream().pipe(currentFileStream);
}

function stopRecording() {
  return new Promise((resolve, reject) => {
    if (!currentRecording) {
      return reject(new Error('No active recording'));
    }
    currentFileStream.once('finish', () => resolve(currentTempPath));
    currentFileStream.once('error', reject);
    currentRecording.stop();
    currentRecording = null;
  });
}

function cleanupTempFile() {
  if (currentTempPath) {
    fs.unlink(currentTempPath, () => {});
    currentTempPath = null;
  }
}

// ─── macOS helpers ────────────────────────────────────────────────────────

function getFrontmostApp() {
  try {
    return execSync(
      `osascript -e 'tell application "System Events" to name of first process whose frontmost is true'`,
      { timeout: 1000 }
    ).toString().trim();
  } catch (_) {
    return null;
  }
}

function pasteText(appName, text) {
  clipboard.writeText(text);
  win.hide();

  // The previous app retains focus (focusable:false) so a short delay + paste is enough.
  // Activate explicitly to handle edge cases (e.g. another window appeared).
  setTimeout(() => {
    const safe = (appName || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const script = safe
      ? `tell application "${safe}" to activate\ndelay 0.15\ntell application "System Events" to keystroke "v" using command down`
      : `tell application "System Events" to keystroke "v" using command down`;
    exec(`osascript -e '${script}'`, (err) => {
      if (err) console.error('[wispr] paste error:', err.message);
    });
  }, 100);
}

// ─── Renderer messaging ───────────────────────────────────────────────────

function sendState(data) {
  if (win && !win.isDestroyed()) {
    win.webContents.send('state-change', { ...data, codeModeManual });
  }
}

// ─── State machine ────────────────────────────────────────────────────────

function resetState() {
  clearTimeout(autoHideTimer);
  autoHideTimer = null;
  appState = 'IDLE';
  currentTranscript = '';
  previousApp = null;
  cleanupTempFile();
}

function handleHotkey() {
  switch (appState) {
    case 'IDLE': {
      previousApp = getFrontmostApp();
      appState = 'RECORDING';
      recordingStartTime = Date.now();
      startRecording();
      win.showInactive();
      sendState({ state: 'RECORDING' });
      break;
    }

    case 'RECORDING': {
      appState = 'TRANSCRIBING';
      const elapsed = Date.now() - recordingStartTime;
      sendState({ state: 'TRANSCRIBING' });

      stopRecording()
        .then((wavPath) => transcribe(wavPath))
        .then(async (rawText) => {
          cleanupTempFile();
          if (rawText.startsWith('ERROR:')) {
            appState = 'ERROR';
            sendState({ state: 'ERROR', message: rawText.replace(/^ERROR:\s*/, '') });
            autoHideTimer = setTimeout(() => { resetState(); win.hide(); }, 3500);
            return;
          }

          // Determine whether code mode is active for this transcription
          const keyCount = countCodeKeywords(rawText);
          const codeMode =
            codeModeManual === 'code'  ? true  :
            codeModeManual === 'prose' ? false :
            keyCount >= 2;

          let text = rawText;
          if (codeMode) {
            sendState({ state: 'TRANSCRIBING', substep: 'Mapping code…', codeMode: true });
            text = applyCodeMap(rawText);
            sendState({ state: 'TRANSCRIBING', substep: 'Formatting…', codeMode: true });
            text = await formatWithOllama(text);
          }

          currentTranscript = text;
          appState = 'PREVIEWING';
          sendState({ state: 'PREVIEWING', text, elapsed, codeMode });
          autoHideTimer = setTimeout(() => {
            const t = currentTranscript;
            const a = previousApp;
            resetState();
            pasteText(a, t);
          }, 3000);
        })
        .catch((err) => {
          cleanupTempFile();
          appState = 'ERROR';
          sendState({ state: 'ERROR', message: err.message });
          autoHideTimer = setTimeout(() => { resetState(); win.hide(); }, 3500);
        });
      break;
    }

    case 'PREVIEWING': {
      clearTimeout(autoHideTimer);
      const text = currentTranscript;
      const appName = previousApp;
      resetState();
      pasteText(appName, text);
      break;
    }

    // Ignore hotkey while TRANSCRIBING or ERROR
    default:
      break;
  }
}

// ─── IPC ──────────────────────────────────────────────────────────────────

ipcMain.on('dismiss-preview', () => {
  if (appState === 'PREVIEWING') {
    clearTimeout(autoHideTimer);
    const text = currentTranscript;
    const appName = previousApp;
    resetState();
    pasteText(appName, text);
  }
});

ipcMain.on('toggle-code-mode', () => {
  const cycle = { auto: 'code', code: 'prose', prose: 'auto' };
  codeModeManual = cycle[codeModeManual];
  if (win && !win.isDestroyed()) {
    win.webContents.send('mode-change', { codeModeManual });
  }
});

// ─── App lifecycle ────────────────────────────────────────────────────────

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.whenReady().then(async () => {
    createWindow();
    spawnPython();

    if (process.platform === 'darwin') {
      const granted = await systemPreferences.askForMediaAccess('microphone');
      if (!granted) console.warn('[wispr] Microphone access denied');
    }

    const ok = globalShortcut.register('CommandOrControl+Shift+Space', handleHotkey);
    if (!ok) console.error('[wispr] Global shortcut registration failed — is it already in use?');
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    if (pythonProcess) {
      try { pythonProcess.kill(); } catch (_) {}
    }
    cleanupTempFile();
  });

  // Keep app running even when window is closed
  app.on('window-all-closed', (e) => e.preventDefault());
}

# Wispr Clone

A macOS floating overlay that transcribes your voice locally (no internet needed) using [faster-whisper](https://github.com/SYSTRAN/faster-whisper) and pastes the result into whatever app you were typing in.

Press **⌘ Shift Space** → speak → press **⌘ Shift Space** again → text is pasted.

---

## Prerequisites

| Requirement | Version | Install |
|---|---|---|
| macOS | 12+ | — |
| Node.js | 18+ | [nodejs.org](https://nodejs.org) |
| Python | 3.9+ | [python.org](https://python.org) or `brew install python` |
| SoX | any | `brew install sox` |

---

## Setup

**1. Create a Python 3.13 virtual environment and install dependencies:**

```bash
python3.13 -m venv .venv
.venv/bin/pip install -r requirements.txt
```

> Python 3.14+ is not yet supported by `onnxruntime`. The app auto-detects `.venv/bin/python3` at startup, so no activation is needed.

**2. Install Node dependencies:**

```bash
npm install
```

---

## Run

```bash
npm start
```

The app runs silently in the background (no dock icon). Use the hotkey to interact.

---

## Usage

| Action | Result |
|---|---|
| **⌘ Shift Space** | Start recording — red pulsing dot + timer appear |
| **⌘ Shift Space** again | Stop → transcribe → show preview with WPM |
| Wait 3 seconds | Auto-pastes into previous app and hides |
| **⌘ Shift Space** during preview | Immediately pastes and hides |
| Click the pill | Same as pressing hotkey during preview |

The overlay always appears at the top-center of your primary display and never steals keyboard focus.

---

## Accessibility Permission (required for paste)

The app uses AppleScript to simulate **⌘V** in your previous app. macOS blocks this without explicit permission.

1. Open **System Settings → Privacy & Security → Accessibility**
2. Click the **+** button
3. Navigate to and add **whichever terminal or app you launch `npm start` from** (e.g. Terminal, iTerm2, VS Code)
4. Toggle it **on**
5. Restart the app (`npm start`)

> If you later package this as an `.app`, add the packaged app instead.

---

## First Run

On first transcription, faster-whisper downloads the Whisper `base` model (~150 MB) to `~/.cache/huggingface/`. The Python process stays alive afterward so the model remains in memory — subsequent transcriptions are fast (< 1 s for short clips).

The overlay shows "Transcribing…" with a spinner during this wait.

---

## Troubleshooting

**`Error: spawn sox ENOENT`**
→ Install SoX: `brew install sox`

**Paste does nothing / pastes into the wrong app**
→ Check the Accessibility permission steps above. Make sure you added the *launcher* app (Terminal, etc.), not just the Electron binary.

**"Whisper model not ready — try again in a moment"**
→ The model is still loading (takes ~3 s on first use after app start). Wait a moment and try again.

**Recording sounds cut off**
→ If `sox` is not capturing your mic properly, try switching to the `rec` recorder by editing `main.js` line with `recorder: 'sox'` → `recorder: 'rec'`. Both ship with SoX.

**App won't start (electron not found)**
→ Run `npm install` first.

---

## Architecture

```
main.js          Electron main: hotkey, window, Python IPC, audio recording
preload.js       Context bridge exposing wispr.onStateChange / dismissPreview
renderer/        Dark pill overlay UI (vanilla JS + CSS animations)
whisper_transcribe.py  Long-running Python server; reads wav paths on stdin,
                       prints transcriptions on stdout, keeps model in RAM
```

State machine: `IDLE → RECORDING → TRANSCRIBING → PREVIEWING → IDLE`

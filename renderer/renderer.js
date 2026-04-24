'use strict';

const pill      = document.getElementById('pill');
const label     = document.getElementById('label');
const metaText  = document.getElementById('meta-text');
const modeBadge = document.getElementById('mode-badge');

let timerInterval   = null;
let recordingStart  = 0;
let currentManual   = 'auto';   // mirrors main's codeModeManual
let lastCodeMode    = false;    // effective code mode from last PREVIEWING state

// ─── Helpers ─────────────────────────────────────────────────────────────

function formatTime(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function setClass(state) {
  pill.className = `state-${state.toLowerCase()}`;
}

// Update the mode badge appearance and label
function updateModeBadge(manual, effectiveCode) {
  modeBadge.className = '';
  if (manual === 'code') {
    modeBadge.className = 'mode-code';
    modeBadge.textContent = '⌨ code';
  } else if (manual === 'prose') {
    modeBadge.className = 'mode-prose';
    modeBadge.textContent = 'prose';
  } else if (effectiveCode) {
    // auto-detected as code
    modeBadge.className = 'mode-code-auto';
    modeBadge.textContent = '⌨ code';
  } else {
    // auto, detected as prose (or unknown)
    modeBadge.textContent = 'auto';
  }
}

// ─── State change handler ─────────────────────────────────────────────────

function onStateChange(data) {
  clearInterval(timerInterval);
  timerInterval = null;

  // Keep local mirror of the manual setting
  if (data.codeModeManual !== undefined) {
    currentManual = data.codeModeManual;
  }

  switch (data.state) {
    case 'RECORDING':
      setClass('recording');
      recordingStart = Date.now();
      label.textContent = 'Recording';
      metaText.textContent = '0:00';
      timerInterval = setInterval(() => {
        metaText.textContent = formatTime(Date.now() - recordingStart);
      }, 250);
      updateModeBadge(currentManual, false);
      break;

    case 'TRANSCRIBING':
      setClass('transcribing');
      label.textContent = data.substep || 'Transcribing…';
      metaText.textContent = '';
      updateModeBadge(currentManual, !!data.codeMode);
      break;

    case 'PREVIEWING': {
      setClass('previewing');
      const text = data.text || '';
      lastCodeMode = !!data.codeMode;
      label.textContent = text || '(nothing detected)';

      const words   = text.trim().split(/\s+/).filter(Boolean).length;
      const elapsed = Math.max(data.elapsed || 1000, 500);
      const wpm     = words > 0 ? Math.round(words / (elapsed / 60000)) : 0;
      metaText.textContent = wpm > 0 ? `${wpm} wpm` : '';

      updateModeBadge(currentManual, lastCodeMode);
      break;
    }

    case 'ERROR':
      setClass('error');
      label.textContent = data.message || 'Something went wrong';
      metaText.textContent = '';
      updateModeBadge(currentManual, false);
      break;
  }
}

// ─── Mode change (from toggle, outside of transcription) ─────────────────

function onModeChange(data) {
  currentManual = data.codeModeManual;
  updateModeBadge(currentManual, lastCodeMode);
}

// ─── IPC listeners ────────────────────────────────────────────────────────

window.wispr.onStateChange(onStateChange);
window.wispr.onModeChange(onModeChange);

// ─── Interactions ─────────────────────────────────────────────────────────

// Tap pill body during preview → dismiss immediately and paste
pill.addEventListener('click', (e) => {
  if (e.target === modeBadge) return;  // let badge handle its own click
  if (pill.classList.contains('state-previewing')) {
    window.wispr.dismissPreview();
  }
});

// Mode badge → cycle auto → code → prose → auto
modeBadge.addEventListener('click', (e) => {
  e.stopPropagation();
  window.wispr.toggleCodeMode();
});

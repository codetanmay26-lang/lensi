/**
 * LENSI - Main Entry Point
 * Orchestrates the modules.
 */

import { CONFIG, STATE } from './config.js';
import { UI, showFeedback, updateStatus } from './ui.js';
import { connectWS, sendFrame } from './network.js';
import { setupInputs } from './input.js';
import { Settings, shareLocationViaWhatsApp, shareImageAndText } from './settings.js';

// Initialize Inputs 
// (Wait for DOM load if using <script type="module"> in head, 
// but usually put at end of body. Modules defer by default anyway.)
setupInputs();

// Global Access for Debugging
window.LENSI = { STATE, CONFIG, UI };

const startupOverlay = document.getElementById('startup-overlay');
const startButton = document.getElementById('startButton');
let scenePulseTimer = null;

// --- System Control ---

export async function toggleSystem() {
    if (STATE.active) {
        stopSystem();
    } else {
        await startSystem();
    }
}

async function startSystem() {
    if (window.spatialAudio) window.spatialAudio.init();

    try {
        // Step 1: Get mic permission first (triggers browser permission prompt)
        let audioStream;
        try {
            audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch (e) {
            console.warn('Mic permission denied or unavailable:', e.message);
        }
        
        // Immediately release the audio track — we only needed the permission grant.
        // SpeechRecognition will open its own mic session using the granted permission.
        if (audioStream) {
            audioStream.getTracks().forEach(track => track.stop());
        }

        // Step 2: Get camera stream (video only)
        const videoStream = await navigator.mediaDevices.getUserMedia({
            video: { 
                facingMode: { ideal: 'environment' }, 
                width: { ideal: 1280 } 
            }
        });
        
        UI.cam.srcObject = videoStream;
        await new Promise(resolve => UI.cam.onloadedmetadata = resolve);
        
        STATE.active = true;
        UI.body.classList.add('active');
        if (startupOverlay) startupOverlay.classList.add('hidden');

        // Initialize recognition; websocket open will trigger continuous listening
        try {
            if (window.lensiInput && window.lensiInput._init) window.lensiInput._init();
        } catch(e){}

        showFeedback('INITIALIZING...');
        updateStatus('Connecting...', 'active');

        connectWS();

        if (scenePulseTimer) clearInterval(scenePulseTimer);
        scenePulseTimer = setInterval(() => {
            if (!STATE.active) return;
            if (window.lensiInput && window.lensiInput.captureSceneAndSend) {
                window.lensiInput.captureSceneAndSend();
            }
        }, 8000); // Scene pulse backup every 8 seconds

    } catch (e) {
        console.error("Camera Error:", e);
        showFeedback('CAMERA ERROR');
        updateStatus('Cam Error', 'error');
    }
}

function stopSystem() {
    STATE.active = false;
    STATE.mode = 'nav';
    STATE.wsRetryCount = 0;
    
    if (window.spatialAudio) window.spatialAudio.stopMicroTone();
    UI.body.classList.remove('active');

    // Close WS
    if (STATE.ws) {
        STATE.ws.onclose = null;
        STATE.ws.close();
        STATE.ws = null;
    }
    
    // Stop Loop
    stopLoop();

    // Stop Camera
    if (UI.cam.srcObject) {
        UI.cam.srcObject.getTracks().forEach(track => track.stop());
        UI.cam.srcObject = null;
    }

    if (scenePulseTimer) {
        clearInterval(scenePulseTimer);
        scenePulseTimer = null;
    }

    showFeedback('STOPPED');
    updateStatus('Ready', '');
    if (startupOverlay) startupOverlay.classList.remove('hidden');
}

// --- Settings & Buttons ---
function setupButtons() {
    Settings.load();
    const btnE = document.getElementById('btnEmergency');
    const btnS = document.getElementById('btnShare');
    const btnSet = document.getElementById('btnSettings');
    const btnLang = document.getElementById('btnLang');
    const btnSpeak = document.getElementById('btnSpeak');

    if (btnE) btnE.addEventListener('click', async () => {
        await shareLocationViaWhatsApp(Settings.data.emergencyPhone, 'EMERGENCY: Please help me.');
    });

    if (btnS) btnS.addEventListener('click', async () => {
        // Capture a frame and attempt to share via Web Share or WhatsApp link
        if (!UI.cam) return alert('Camera not available');
        const cvs = document.createElement('canvas');
        const ratio = UI.cam.videoHeight / UI.cam.videoWidth;
        cvs.width = CONFIG.imgWidth;
        cvs.height = Math.round(CONFIG.imgWidth * ratio);
        const ctx = cvs.getContext('2d');
        ctx.drawImage(UI.cam, 0, 0, cvs.width, cvs.height);
        cvs.toBlob(async (blob) => {
            await shareImageAndText(blob, 'Sharing what I see via LENSI');
        }, 'image/jpeg', CONFIG.jpegQuality);
    });

    if (btnSet) btnSet.addEventListener('click', () => {
        const phone = prompt('Enter emergency phone (international, e.g. +123456789)');
        if (phone !== null) {
            Settings.data.emergencyPhone = phone;
        }
        const useServer = confirm('Use server-side WhatsApp sending if available? (Requires server Twilio config)');
        Settings.data.useServer = useServer;
        Settings.save();
        alert('Saved emergency contact and preferences');
    });

    if (btnLang) {
        // Initialize label
        btnLang.textContent = (Settings.data.language || 'en').toUpperCase();
        btnLang.addEventListener('click', () => {
            Settings.data.language = (Settings.data.language === 'en') ? 'hi' : 'en';
            Settings.save();
            btnLang.textContent = (Settings.data.language || 'en').toUpperCase();
            showFeedback(`Language: ${Settings.data.language}`);
        });
    }

    if (btnSpeak) {
        btnSpeak.classList.add('btn-speak');
        btnSpeak.addEventListener('click', async () => {
            // Start a quick listening session using SpeechRecognition or fallback
            if (window.lensiInput && window.lensiInput.startListening) {
                window.lensiInput.startListening();
            } else {
                showFeedback('LISTENING...');
            }
        });
    }
}

// Initialize buttons after DOM ready
document.addEventListener('DOMContentLoaded', setupButtons);

if (startButton) {
    startButton.addEventListener('click', () => {
        toggleSystem();
    });
}

// Emergency prompt from server (e.g., speech-triggered)
document.addEventListener('lensi:emergency', async (ev) => {
    const data = ev.detail || {};
    // Capture current frame
    if (!UI.cam) return;
    const cvs = document.createElement('canvas');
    const ratio = UI.cam.videoHeight / UI.cam.videoWidth;
    cvs.width = CONFIG.imgWidth;
    cvs.height = Math.round(CONFIG.imgWidth * ratio);
    const ctx = cvs.getContext('2d');
    ctx.drawImage(UI.cam, 0, 0, cvs.width, cvs.height);
    cvs.toBlob(async (blob) => {
        const text = data.text || 'Emergency: Please help.';
        // If server-side sending is preferred, upload image and call server API
        if (Settings.data.useServer) {
            try {
                const form = new FormData();
                form.append('file', blob, 'scene.jpg');
                const up = await fetch('/api/upload_image', { method: 'POST', body: form });
                const j = await up.json();
                if (j && j.ok && j.url) {
                    // call send_whatsapp
                    await fetch('/api/send_whatsapp', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ phone: Settings.data.emergencyPhone, text, media_url: j.url })
                    });
                    alert('Emergency message sent via server.');
                    return;
                }
            } catch (e) {
                console.error('Server send failed', e);
            }
        }

        // Fallback: use client-side sharing
        await shareImageAndText(blob, text);
    }, 'image/jpeg', CONFIG.jpegQuality);
});

// --- Session Save / Restore ---
const SESSION_KEY = 'lens_session_v1';
function saveSession() {
    try {
        const data = { mode: STATE.mode, active: STATE.active };
        localStorage.setItem(SESSION_KEY, JSON.stringify(data));
    } catch (e) { console.error('Save session failed', e); }
}

function loadSession() {
    try {
        const raw = localStorage.getItem(SESSION_KEY);
        if (raw) {
            const d = JSON.parse(raw);
            if (d.mode) STATE.mode = d.mode;
            // Do not auto-start camera for privacy
        }
    } catch (e) { console.error('Load session failed', e); }
}

window.addEventListener('beforeunload', saveSession);
loadSession();

// --- Loop Logic ---

export function startLoop() {
    if (STATE.loop) clearInterval(STATE.loop);
    STATE.loop = setInterval(tick, CONFIG.scanInterval);
}

export function startMicroLoop() {
    // Use requestAnimationFrame for smoother micro guidance when possible.
    if (STATE.loop) {
        if (STATE.loop.type === 'raf') cancelAnimationFrame(STATE.loop.id);
        else clearInterval(STATE.loop.id);
    }

    let last = performance.now();
    const targetMs = Math.max(40, CONFIG.microInterval); // cap to ~25fps

    function rafLoop(now) {
        const elapsed = now - last;
        if (elapsed >= targetMs) {
            tick();
            last = now;
        }
        STATE.loop = { type: 'raf', id: requestAnimationFrame(rafLoop) };
    }

    STATE.loop = { type: 'raf', id: requestAnimationFrame(rafLoop) };
}

function stopLoop() {
    if (STATE.loop) {
        if (STATE.loop && STATE.loop.type === 'raf') {
            cancelAnimationFrame(STATE.loop.id);
        } else {
            clearInterval(STATE.loop);
        }
    }
    STATE.loop = null;
}

function tick() {
    if (!STATE.active || !STATE.ws || STATE.ws.readyState !== WebSocket.OPEN) return;

    // Guard: video must be ready and have valid dimensions
    if (!UI.cam.videoWidth || !UI.cam.videoHeight) return;

    const cvs = document.createElement('canvas');
    cvs.width = CONFIG.imgWidth;
    cvs.height = Math.round(CONFIG.imgWidth * (UI.cam.videoHeight / UI.cam.videoWidth));

    const ctx = cvs.getContext('2d');
    ctx.drawImage(UI.cam, 0, 0, cvs.width, cvs.height);

    cvs.toBlob(blob => {
        if (blob) sendFrame(blob); // Only send if blob is valid
    }, 'image/jpeg', CONFIG.jpegQuality);
}

// --- Debug Overlay ---
export function checkDebugOverlay() { 
    const box = document.getElementById('console-log');
    if (box) box.classList.toggle('visible'); 
}

// --- On-Screen Console Setup ---
(function setupConsole() {
    const box = document.getElementById('console-log');
    if (!box) return;

    const _log = console.log;
    const _err = console.error;
    
    const addItem = (msg, type) => {
        const div = document.createElement('div');
        div.className = `log-entry log-${type}`;
        div.textContent = `[${type.toUpperCase()}] ${msg}`;
        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
    };

    console.log = (...args) => { _log(...args); addItem(args.join(' '), 'info'); };
    console.error = (...args) => { _err(...args); addItem(args.join(' '), 'error'); };
})();

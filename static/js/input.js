/**
 * LENSI - Input Handlers
 * Gestures, Shake, Compass, Audio Recording.
 */

import { STATE, CONFIG } from './config.js';
import { toggleSystem, checkDebugOverlay } from './main.js'; // Imports form Main
import { toggleIntelLayer, showFeedback, UI } from './ui.js';
import { sendFrame, sendInquiryData, sendTextInquiry, isSpeaking, getCurrentSpeakSource } from './network.js';
import { Settings } from './settings.js';

// --- Gestures ---

let tapTime = 0;
let holdTimer = null;
let isHolding = false;

export function setupInputs() {
    document.body.addEventListener('touchstart', handleTouchStart, { passive: false });
    document.body.addEventListener('touchend', handleTouchEnd);
    
    window.addEventListener('devicemotion', handleMotion);
    
    if (window.DeviceOrientationEvent) {
        window.addEventListener('deviceorientation', handleOrientation);
    }
}

function handleTouchStart(e) {
    // 1. Debug Toggle (Three fingers)
    if (e.touches.length === 3) {
        checkDebugOverlay();
        return;
    }

    // Ignore if touching debug grid
    if (e.target.closest('#intelligence-layer') && STATE.debug) return;

    const now = Date.now();
    
    // 2. Double Tap (Toggle System)
    if (now - tapTime < 300) {
        toggleSystem();
        tapTime = 0;
        return;
    }
    tapTime = now;
    
    // 3. Hold (Record)
    isHolding = false;
    holdTimer = setTimeout(() => {
        isHolding = true;
        startRecording();
    }, 600);
}

function handleTouchEnd() {
    if (holdTimer) clearTimeout(holdTimer);
    if (isHolding) stopRecording();
}

// --- Sensors ---

function handleMotion(e) {
    const { x, y, z } = e.accelerationIncludingGravity || {};
    if (!x) return;
    
    const mag = Math.abs(Math.sqrt(x*x + y*y + z*z) - 9.8);
    if (mag > 20 && (Date.now() - STATE.lastShake > 1000)) {
        STATE.lastShake = Date.now();
        toggleIntelLayer();
    }
}

function handleOrientation(e) {
    if (e.webkitCompassHeading) {
        STATE.heading = Math.round(e.webkitCompassHeading);
    } else if (e.alpha) {
        STATE.heading = Math.round(360 - e.alpha);
    }
    UI.compassVal.textContent = `${STATE.heading}°`;
}

function captureAndSendScene() {
    if (!STATE.active) return;
    const cvs = document.createElement('canvas');
    cvs.width = CONFIG.imgWidth;
    cvs.height = Math.round(CONFIG.imgWidth * 0.75);
    const ctx = cvs.getContext('2d');
    if (UI.cam && UI.cam.videoWidth) {
        ctx.drawImage(UI.cam, 0, 0, cvs.width, cvs.height);
    }
    cvs.toBlob((blob) => {
        if (blob) sendFrame(blob);
    }, 'image/jpeg', CONFIG.jpegQuality);
    if (UI.voiceState) UI.voiceState.textContent = 'Updating scene...';
}

// --- Audio Recording / Continuous Voice ---

let mediaRecorder = null;
let audioChunks = [];
let recognition = null;
let recognitionEnabled = false;
let recognitionStarting = false;
let restartTimer = null;
let lastFinalTranscript = '';
let pausedForSpeech = false;
let resumeAfterSpeechAt = 0;

window.lensiInput = window.lensiInput || {};

function captureFrameData() {
    const cvs = document.createElement('canvas');
    cvs.width = CONFIG.imgWidth;
    cvs.height = Math.round(CONFIG.imgWidth * 0.75);
    const ctx = cvs.getContext('2d');
    if (UI.cam && UI.cam.videoWidth) {
        ctx.drawImage(UI.cam, 0, 0, cvs.width, cvs.height);
    }
    return cvs.toDataURL('image/jpeg', 0.6);
}

function sendTranscript(transcript, lang) {
    const imageData = captureFrameData();
    sendTextInquiry(imageData, transcript, lang, Settings.data.emergencyPhone);
    showFeedback(transcript ? `Heard: ${transcript}` : 'LISTENING...');
}

let recognitionErrorBackoff = 500; // ms, grows on repeated errors

function ensureRecognition() {
    if (recognition || !("SpeechRecognition" in window || "webkitSpeechRecognition" in window)) return;
    try {
        const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        recognition = new SR();
        recognition.lang = (Settings.data.language === 'hi') ? 'hi-IN' : 'en-US';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onstart = () => {
            recognitionStarting = false;
            recognitionErrorBackoff = 500; // Reset backoff on successful start
            showFeedback('LISTENING...');
            if (UI.voiceState) UI.voiceState.textContent = 'Listening for your voice';
        };

        recognition.onresult = (event) => {
            if (pausedForSpeech && Date.now() < resumeAfterSpeechAt) {
                return;
            }

            let finalText = '';
            let interimText = '';

            for (let i = event.resultIndex; i < event.results.length; i++) {
                const part = event.results[i][0].transcript.trim();
                if (event.results[i].isFinal) {
                    finalText = part;
                } else {
                    interimText = part;
                }
            }

            if (interimText) {
                if (UI.thinkingState) UI.thinkingState.textContent = interimText;
                if (UI.voiceState) UI.voiceState.textContent = 'Listening...';
            }

            if (finalText && finalText !== lastFinalTranscript) {
                const now = Date.now();
                if (window.lensiInput._lastTranscript === finalText && (now - (window.lensiInput._lastTranscriptAt || 0)) < 2000) {
                    return;
                }
                lastFinalTranscript = finalText;
                window.lensiInput._lastTranscript = finalText;
                window.lensiInput._lastTranscriptAt = now;
                if (UI.voiceState) UI.voiceState.textContent = `Heard: ${finalText}`;
                if (UI.thinkingState) UI.thinkingState.textContent = 'Thinking...';
                sendTranscript(finalText, recognition.lang);
            }
        };

        recognition.onerror = (e) => {
            recognitionStarting = false;
            const errorType = e?.error || 'unknown';
            console.warn('Recognition error:', errorType);

            switch (errorType) {
                case 'no-speech':
                    // Normal — user just hasn't spoken. Keep listening silently.
                    if (UI.voiceState) UI.voiceState.textContent = 'Listening...';
                    if (UI.thinkingState) UI.thinkingState.textContent = 'Say something...';
                    return; // onend will auto-restart

                case 'aborted':
                    // Normal during stop/start cycles. Silent restart via onend.
                    return;

                case 'audio-capture':
                    // Real mic hardware problem — retry with backoff
                    if (UI.voiceState) UI.voiceState.textContent = 'Mic not available — retrying';
                    recognitionErrorBackoff = Math.min(recognitionErrorBackoff * 2, 4000);
                    return;

                case 'not-allowed':
                    // Permission denied — stop retrying entirely
                    if (UI.voiceState) UI.voiceState.textContent = 'Mic blocked — allow in settings';
                    if (UI.thinkingState) UI.thinkingState.textContent = 'Tap the mic icon or allow mic in browser settings';
                    recognitionEnabled = false;
                    return;

                case 'network':
                    // Speech API needs Google servers — if network error, switch to
                    // local audio capture + server-side transcription immediately
                    if (UI.voiceState) UI.voiceState.textContent = 'Voice: switching to audio mode';
                    if (UI.thinkingState) UI.thinkingState.textContent = 'Speak now — audio will be sent to server';
                    recognitionEnabled = false;
                    setTimeout(() => {
                        recognitionEnabled = true;
                        recognition = null; // Discard broken instance
                        recognitionErrorBackoff = 500;
                        scheduleAudioFallback();
                    }, 200);
                    return;

                default:
                    if (UI.voiceState) UI.voiceState.textContent = 'Voice retrying...';
                    recognitionErrorBackoff = Math.min(recognitionErrorBackoff * 2, 4000);
                    return;
            }
        };

        recognition.onend = () => {
            recognitionStarting = false;
            if (!recognitionEnabled || !STATE.active) {
                if (UI.voiceState) UI.voiceState.textContent = 'Voice off';
                return;
            }

            // If backoff hit max, SpeechRecognition is broken — switch to audio fallback
            if (recognitionErrorBackoff >= 4000) {
                console.warn('SpeechRecognition failed repeatedly, switching to audio fallback');
                recognition = null;
                recognitionErrorBackoff = 500;
                if (UI.voiceState) UI.voiceState.textContent = 'Voice: audio capture mode';
                if (UI.thinkingState) UI.thinkingState.textContent = 'Recording voice for server...';
                scheduleAudioFallback();
                return;
            }

            if (restartTimer) clearTimeout(restartTimer);
            // Restart with backoff delay (resets to 500ms on success, grows on errors)
            restartTimer = setTimeout(() => {
                try {
                    if (recognitionEnabled && STATE.active) {
                        // Allow restart even during scene TTS — mic can overlap narration
                        recognitionStarting = true;
                        recognition.start();
                    }
                } catch (e) {
                    recognitionStarting = false;
                    console.warn('Recognition restart failed:', e.message);
                    recognitionErrorBackoff = Math.min(recognitionErrorBackoff * 2, 4000);
                }
            }, recognitionErrorBackoff);
        };
    } catch (e) {
        console.warn('SpeechRecognition init failed', e);
    }
}

function pauseListeningForSpeech(ev) {
    const source = ev?.detail?.source || 'scene';
    
    // DON'T pause recognition for scene narration — let the user speak over it
    if (source === 'scene') {
        return;
    }
    
    // For inquiry/emergency, pause recognition so the answer isn't picked up as input
    pausedForSpeech = true;
    resumeAfterSpeechAt = Date.now() + 4000;
    if (restartTimer) clearTimeout(restartTimer);
    if (recognition) {
        try { recognition.stop(); } catch (e) { console.warn(e); }
    }
    if (UI.voiceState) UI.voiceState.textContent = 'Speaking...';
}

function resumeListeningAfterSpeech(ev) {
    const source = ev?.detail?.source || 'scene';
    
    // If we didn't pause for this source, don't need to resume
    if (source === 'scene') {
        return;
    }
    
    const pollForSpeechEnd = () => {
        if (window.speechSynthesis?.speaking || isSpeaking()) {
            setTimeout(pollForSpeechEnd, 100);  // Faster polling (was 200)
            return;
        }

        pausedForSpeech = false;
        resumeAfterSpeechAt = 0;
        if (!recognitionEnabled || !STATE.active) return;
        if (restartTimer) clearTimeout(restartTimer);
        restartTimer = setTimeout(() => {
            try {
                if (recognition && recognitionEnabled && STATE.active && !pausedForSpeech && !isSpeaking()) {
                    recognition.start();
                }
            } catch (e) {
                console.warn('Recognition resume failed', e);
            }
        }, 150);  // Faster restart (was 300)
    };

    pollForSpeechEnd();
}

function startContinuousListening() {
    if (!STATE.active) {
        showFeedback('START FIRST');
        return;
    }

    recognitionEnabled = true;
    ensureRecognition();

    if (recognition) {
        if (recognitionStarting) return;
        try {
            recognition.lang = (Settings.data.language === 'hi') ? 'hi-IN' : 'en-US';
            recognition.start();
            recognitionStarting = true;
            if (UI.voiceState) UI.voiceState.textContent = 'Starting microphone...';
            if (UI.thinkingState) UI.thinkingState.textContent = 'Initializing voice...';
        } catch (e) {
            console.warn('recognition.start() failed, using audio fallback:', e.message);
            recognition = null; // Discard broken instance
            if (UI.voiceState) UI.voiceState.textContent = 'Voice: audio capture mode';
            if (UI.thinkingState) UI.thinkingState.textContent = 'Recording voice for server...';
            scheduleAudioFallback();
        }
        return;
    }

    // Fallback: continuous short audio capture loop if speech recognition is unavailable.
    if (UI.voiceState) UI.voiceState.textContent = 'Microphone capture mode';
    if (UI.thinkingState) UI.thinkingState.textContent = 'Listening for commands...';
    scheduleAudioFallback();
}

function stopContinuousListening() {
    recognitionEnabled = false;
    recognitionStarting = false;
    if (restartTimer) clearTimeout(restartTimer);
    if (recognition) {
        try { recognition.stop(); } catch (e) { console.warn(e); }
    }
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        try { mediaRecorder.stop(); } catch (e) { console.warn(e); }
    }
    if (UI.voiceState) UI.voiceState.textContent = 'Voice off';
}

async function scheduleAudioFallback() {
    if (!recognitionEnabled || !STATE.active) return;
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaRecorder = new MediaRecorder(stream);
        audioChunks = [];

        mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
        mediaRecorder.onstop = () => {
            const blob = new Blob(audioChunks, { type: 'audio/webm' });
            const reader = new FileReader();
            reader.readAsDataURL(blob);
            reader.onloadend = () => {
                sendInquiryData(captureFrameData(), reader.result);
                if (UI.voiceState) UI.voiceState.textContent = 'Voice sent';
            };
            mediaRecorder.stream.getTracks().forEach(t => t.stop());
            if (recognitionEnabled && STATE.active) {
                setTimeout(scheduleAudioFallback, 200);
            }
        };

        mediaRecorder.start();
        setTimeout(() => {
            if (mediaRecorder && mediaRecorder.state === 'recording') {
                mediaRecorder.stop();
            }
        }, 2500);
    } catch (e) {
        console.error('Fallback mic error', e);
        if (UI.voiceState) UI.voiceState.textContent = 'MIC ERROR';
        if (recognitionEnabled && STATE.active) {
            setTimeout(scheduleAudioFallback, 1000);
        }
    }
}

window.lensiInput.startListening = startContinuousListening;
window.lensiInput.stopListening = stopContinuousListening;
window.lensiInput._init = ensureRecognition;
window.lensiInput.captureSceneAndSend = captureAndSendScene;

document.addEventListener('lensi:speaking-start', pauseListeningForSpeech);
document.addEventListener('lensi:speaking-end', resumeListeningAfterSpeech);

async function startRecording() {
    return startContinuousListening();
}

function stopRecording() {
    return stopContinuousListening();
}

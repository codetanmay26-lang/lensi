/**
 * LENSI - Config & State
 */

export const CONFIG = {
    // Frame interval: 800ms balances movement detection with AI response time.
    // Fast enough to catch walking people, slow enough for speech cooldowns to work.
    scanInterval: 800,
    microInterval: 100,
    imgWidth: 480,
    jpegQuality: 0.4
};

export const STATE = {
    active: false,
    debug: false,
    ws: null,
    loop: null,
    heading: 0,
    lastShake: 0,
    mode: 'nav',
    lastGeiger: 0,
    wsRetryCount: 0,
    isSpeaking: false
};

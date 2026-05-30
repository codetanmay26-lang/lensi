// Settings and Sharing Helpers for LENSI

export const Settings = {
    key: 'lens_settings_v1',
    data: {
        emergencyPhone: '',
        shareEnabled: true,
        useServer: false,
        confidenceThreshold: 0.45,
        language: 'en'
    },
    load() {
        try {
            const raw = localStorage.getItem(this.key);
            if (raw) {
                this.data = Object.assign(this.data, JSON.parse(raw));
            }
        } catch (e) { console.error('Settings load error', e); }
        return this.data;
    },
    save() {
        try {
            localStorage.setItem(this.key, JSON.stringify(this.data));
        } catch (e) { console.error('Settings save error', e); }
    }
};

export async function getPosition() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject(new Error('No geolocation'));
        navigator.geolocation.getCurrentPosition(pos => resolve(pos), err => reject(err), {enableHighAccuracy: true, timeout: 10000});
    });
}

export function makeMapsLink(lat, lon) {
    return `https://maps.google.com/?q=${lat},${lon}`;
}

export function makeWhatsAppLink(phone, text) {
    // wa.me expects international phone without plus; if phone empty, use generic wa.me with text only
    const encoded = encodeURIComponent(text);
    if (phone && phone.trim() !== '') {
        const num = phone.replace(/[^0-9]/g, '');
        return `https://api.whatsapp.com/send?phone=${num}&text=${encoded}`;
    }
    return `https://api.whatsapp.com/send?text=${encoded}`;
}

export async function shareLocationViaWhatsApp(phone, extraText = '') {
    try {
        const pos = await getPosition();
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        const mapLink = makeMapsLink(lat, lon);
        const text = `${extraText}\nLocation: ${mapLink}`;
        const phoneNum = Settings.data.emergencyPhone;
        // If configured to use server-side sending, call API first
        if (Settings.data.useServer) {
            try {
                await fetch('/api/send_whatsapp', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ phone: phoneNum, text })
                });
                alert('Emergency message queued via server.');
                return;
            } catch (e) {
                console.error('Server-side WhatsApp failed', e);
                // fallthrough to client-side link
            }
        }

        const url = makeWhatsAppLink(phoneNum, text);
        window.open(url, '_blank');
    } catch (e) {
        console.error('Share location failed', e);
        alert('Could not get location. Please check permissions.');
    }
}

export async function shareImageAndText(imageBlob, text) {
    // Prefer Web Share API if available
    if (navigator.canShare && navigator.canShare({files: [new File([imageBlob], 'scene.jpg', {type: 'image/jpeg'})]})) {
        try {
            const file = new File([imageBlob], 'scene.jpg', {type: 'image/jpeg'});
            await navigator.share({files: [file], text});
            return;
        } catch (e) {
            console.error('Web Share failed', e);
        }
    }
    // Fallback: open WhatsApp text with map link only
    alert('Direct image sharing not supported on this browser. Sharing location instead.');
    await shareLocationViaWhatsApp('', text);
}

/* ==========================================================================
   Shared Frontend Utilities, Connection Bootstrap & Safe Sanitization
   ========================================================================== */

// Smart backend URL: uses same-origin on localhost and Render, falls back to Render if hosted frontend-only on Vercel
const IS_LOCAL_HOST = ['localhost', '127.0.0.1', '::1'].includes(window.location.hostname);
const BACKEND_URL = IS_LOCAL_HOST
    ? window.location.origin
    : (window.location.hostname.endsWith('.vercel.app')
        ? 'https://combinedchat-v4l0.onrender.com'
        : window.location.origin);

window.BACKEND_URL = BACKEND_URL;
if (!window.settings) window.settings = {};

// Initialize shared Socket.IO connection
const connection = new TikTokIOConnection(BACKEND_URL);
window.connection = connection;

// Single source of truth for HTML escaping (replaces 5 duplicate sanitize/escapeHtml definitions)
function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}
window.escapeHtml = escapeHtml;
window.sanitize = escapeHtml;

function sanitizeUrl(rawUrl, fallback = '') {
    if (!rawUrl || typeof rawUrl !== 'string') return fallback;
    const trimmed = rawUrl.trim();
    if (/^(https?:\/\/|\/|data:image\/(?:svg\+xml|png|jpeg|webp))/i.test(trimmed)) {
        return escapeHtml(trimmed);
    }
    return fallback;
}
window.sanitizeUrl = sanitizeUrl;

function sanitizeCssColor(color, fallback = '#9146FF') {
    if (!color || typeof color !== 'string') return fallback;
    const clean = color.trim();
    if (/^(#[0-9a-fA-F]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*[\d.]+\s*\)|hsl\(\s*\d{1,3}\s*,\s*\d{1,3}%\s*,\s*\d{1,3}%\s*\)|transparent|[a-zA-Z]{3,20})$/.test(clean)) {
        return clean;
    }
    return fallback;
}
window.sanitizeCssColor = sanitizeCssColor;

// Inline SVG fallback for Kick avatars (replaces non-existent kick-logo.png)
const INLINE_KICK_FALLBACK_SVG = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Crect width='256' height='256' rx='128' fill='%230B0E0F'/%3E%3Cpath fill='%2353FC18' d='M65 51h42v35h21V68.5h21V51h42v49h-21v17.5h-21v21h21V156h21v49h-42v-17.5h-21V170h-21v35H65V51z'/%3E%3C/svg%3E";
window.INLINE_KICK_FALLBACK_SVG = INLINE_KICK_FALLBACK_SVG;

// High-contrast rounded-badge brand SVGs sized proportionally via CSS em units
const PLATFORM_SVG = {
    tiktok: '<svg class="platform-icon platform-icon-tiktok" viewBox="0 0 512 512" aria-label="TikTok"><rect x="8" y="8" width="496" height="496" rx="116" fill="#0B0B10"/><rect x="16" y="16" width="480" height="480" rx="108" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="14"/><g transform="translate(96, 76) scale(0.71)"><path fill="#25F4EE" transform="translate(-16, -12)" d="M448 209.9a210.1 210.1 0 0 1-122.8-39.3V349.4A162.6 162.6 0 1 1 185 188.3V278.2a74.6 74.6 0 1 0 52.2 71.2V0h88a121.2 121.2 0 0 0 1.9 22.2A122.2 122.2 0 0 0 381 102.4a121.4 121.4 0 0 0 67 20.1z"/><path fill="#FE2C55" transform="translate(16, 12)" d="M448 209.9a210.1 210.1 0 0 1-122.8-39.3V349.4A162.6 162.6 0 1 1 185 188.3V278.2a74.6 74.6 0 1 0 52.2 71.2V0h88a121.2 121.2 0 0 0 1.9 22.2A122.2 122.2 0 0 0 381 102.4a121.4 121.4 0 0 0 67 20.1z"/><path fill="#FFFFFF" d="M448 209.9a210.1 210.1 0 0 1-122.8-39.3V349.4A162.6 162.6 0 1 1 185 188.3V278.2a74.6 74.6 0 1 0 52.2 71.2V0h88a121.2 121.2 0 0 0 1.9 22.2A122.2 122.2 0 0 0 381 102.4a121.4 121.4 0 0 0 67 20.1z"/></g></svg>',
    kick: '<svg class="platform-icon platform-icon-kick" viewBox="0 0 256 256" aria-label="Kick"><rect x="4" y="4" width="248" height="248" rx="58" fill="#0B0E0F"/><rect x="9" y="9" width="238" height="238" rx="53" fill="none" stroke="rgba(83,252,24,0.45)" stroke-width="10"/><path fill="#53FC18" d="M65 51h42v35h21V68.5h21V51h42v49h-21v17.5h-21v21h21V156h21v49h-42v-17.5h-21V170h-21v35H65V51z"/></svg>',
    twitch: '<svg class="platform-icon platform-icon-twitch" viewBox="0 0 512 512" aria-label="Twitch"><rect x="8" y="8" width="496" height="496" rx="116" fill="#9146FF"/><rect x="16" y="16" width="480" height="480" rx="108" fill="none" stroke="rgba(255,255,255,0.24)" stroke-width="14"/><g transform="translate(82, 82) scale(0.68)"><path fill="#FFFFFF" d="M120.8 0 24.3 91.4V420.6H140.1V512l96.5-91.4h77.3L487.7 256V0z"/><rect x="236" y="102" width="48" height="128" rx="10" fill="#9146FF"/><rect x="348" y="102" width="48" height="128" rx="10" fill="#9146FF"/></g></svg>'
};
window.PLATFORM_SVG = PLATFORM_SVG;

// Lift overly dark hex username colors so names remain readable on dark/transparent overlays
function ensureReadableColor(color, fallback = '#9146FF') {
    const clean = sanitizeCssColor(color, fallback);
    const hexMatch = clean.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
    if (!hexMatch) return clean;

    let hex = hexMatch[1];
    if (hex.length === 3) {
        hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    }
    const r = parseInt(hex.slice(0, 2), 16) / 255;
    const g = parseInt(hex.slice(2, 4), 16) / 255;
    const b = parseInt(hex.slice(4, 6), 16) / 255;

    // Perceived luminance (Rec. 709)
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    if (lum >= 0.32) return clean;

    // Convert RGB -> HSL and lift lightness cleanly to 68% while preserving hue
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    const l = (max + min) / 2;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    if (d !== 0) {
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
        else if (max === g) h = ((b - r) / d + 2) * 60;
        else h = ((r - g) / d + 4) * 60;
    }
    const boostedS = Math.round(Math.max(s * 100, d === 0 ? 0 : 65));
    return `hsl(${Math.round(h)}, ${boostedS}%, 68%)`;
}
window.ensureReadableColor = ensureReadableColor;

// Convert URLs inside already-escaped HTML (only in text nodes outside HTML tags) into clickable links
function linkify(html) {
    if (!html) return '';
    return String(html).split(/(<[^>]+>)/g).map((segment) => {
        if (segment.startsWith('<')) return segment;
        return segment.replace(/(https?:\/\/[^\s<>"']+)/gi, (rawMatch) => {
            // Trim trailing punctuation not part of the URL
            let url = rawMatch;
            let trailing = '';
            while (/[.,!?;:)\]]$/.test(url)) {
                trailing = url.slice(-1) + trailing;
                url = url.slice(0, -1);
            }
            if (!url) return rawMatch;
            return `<a href="${url}" target="_blank" rel="noopener noreferrer" style="color: #58a6ff; text-decoration: underline;">${url}</a>${trailing}`;
        });
    }).join('');
}
window.linkify = linkify;

// Consistent HSL username color
function stringToColor(str) {
    const s = String(str || '');
    let hash = 0;
    for (let i = 0; i < s.length; i++) {
        hash = s.charCodeAt(i) + ((hash << 5) - hash);
    }
    const h = Math.abs(hash) % 360;
    return `hsl(${h}, 70%, 65%)`;
}
window.stringToColor = stringToColor;
window.getRandomColor = stringToColor;

function setLiveDot(dotId, isLive) {
    const dot = document.getElementById(dotId);
    if (!dot) return;
    dot.classList.remove('live', 'offline');
    dot.classList.add(isLive ? 'live' : 'offline');
}
window.setLiveDot = setLiveDot;

// Bot detection (applied only on OBS overlay obs.html; main dashboard shows all bot responses)
const KNOWN_BOTS = new Set([
    'nightbot', 'streamelements', 'streamlabs', 'moobot', 'wizebot',
    'fossabot', 'commanderroot', 'kofibot', 'botrix', 'botrixofficial',
    'soundalerts', 'pretzelrocks', 'sery_bot', 'serybot', 'creatisbot',
    'kickbot', 'stay_hydrated_bot', 'streamcord', 'buttsbot', 'songlistbot',
    'restreambot', 'cozybot', 'botrix_kick', 'botrix_twitch', 'creatis_bot',
    'supibot', 'vivbot', 'deepbot', 'ankhbot', 'cozy_bot'
]);

function isObsOverlayPage() {
    return window.location.pathname.includes('obs.html') ||
        ($('.eventcontainer').length > 0 && $('.chatcontainer').length === 0);
}
window.isObsOverlayPage = isObsOverlayPage;

function isBotMessage(username) {
    if (!username || !isObsOverlayPage()) return false;

    let hideBots = true;
    if (window.settings) {
        if (window.settings.hideBots === '0' || window.settings.hideBots === 'false' || window.settings.hideBots === false) {
            hideBots = false;
        }
    }
    if (!hideBots) return false;

    const u = String(username).toLowerCase().replace(/[^a-z0-9_]/g, '');
    return KNOWN_BOTS.has(u) || u.includes('botrix') || u.includes('streamelement') || u.includes('nightbot');
}
window.isBotMessage = isBotMessage;

// ==========================================================================
// OBS Overlay Anti-Spam & Bot-Flood Shield (obs.html only; dashboard stays full)
// ==========================================================================
const SPAM_PHRASE_HISTORY = new Map(); // fingerprint -> { times: number[], users: Set<string> }
const SPAM_USER_HISTORY = new Map();   // platform:user -> { times: number[], lastFp: string, lastFpAt: number }
const MUTED_SPAM_PHRASES = new Map();  // fingerprint -> expiresAt (ms)
const MAX_SPAM_MAP_ENTRIES = 300;

// Common Twitch/Kick viewer-bot & follow-bot scam ad patterns
const BOT_PROMO_PATTERNS = [
    /\b(?:best|cheap|free|buy|get)\s+(?:viewers|followers|prime\s+subs|live\s+views|chatbots?)\b/i,
    /\b(?:streamboo|streamrise|viewbot|nezhna|followz|promosmm|twitchbooster|kickbooster|buyviewers)\b/i,
    /\b(?:want\s+to\s+become\s+famous|boost\s+your\s+(?:channel|stream|viewers))\b/i,
    /(?:best\s+viewers|cheap\s+viewers|followers)\s+(?:on|at)\s+\S+\s*(?:\.|dot)\s*(?:com|net|org|io|gg|xyz|shop|store|top)/i
];

function getAntiSpamMode() {
    const raw = window.settings && (window.settings.antiSpam ?? window.settings.spam);
    if (raw === 'off' || raw === '0' || raw === false || raw === 'false') return 'off';
    if (raw === 'strict' || raw === '2') return 'strict';
    return 'normal';
}
window.getAntiSpamMode = getAntiSpamMode;

function normalizeSpamText(rawText) {
    if (!rawText) return '';
    let s = String(rawText)
        // Normalize Kick [emote:id:name] to emote name
        .replace(/\[emote:\d+:([^\]]+)\]/gi, '$1')
        // Strip invisible Unicode / Chatterino / Twitch duplicate-bypass characters
        .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\u034F\uFEFF]/g, '')
        .replace(/[\u{E0000}-\u{E007F}]/gu, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

    // Collapse long repeated character stretches (e.g. "heyyyyyyy" -> "heyyy")
    s = s.replace(/(.)\1{3,}/g, '$1$1$1');

    // Trim surrounding punctuation first so trailing bot salt like "9932!!!" is exposed
    s = s.replace(/^[\s.,!?;:'"`~*|\-_]+|[\s.,!?;:'"`~*|\-_]+$/g, '');

    // On multi-word messages, strip random trailing bot salt (2+ random digits or alphanumeric salt tag)
    if (s.includes(' ')) {
        s = s.replace(/[\s.,!?;:\-_*~|]+(?:\d{2,8}|[a-z]{1,3}\d{2,}|\d{2,}[a-z]{1,3})$/i, '').trim();
        s = s.replace(/[\s.,!?;:'"`~*|\-_]+$/, '');
    }

    return s;
}
window.normalizeSpamText = normalizeSpamText;

function computeSpamFingerprint(normText) {
    if (!normText) return '';
    // Fast FNV-1a 32-bit hash for compact DOM tagging (data-spam-fp)
    let h = 0x811c9dc5;
    for (let i = 0; i < normText.length; i++) {
        h ^= normText.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
}
window.computeSpamFingerprint = computeSpamFingerprint;

function pruneBoundedMap(map, maxEntries) {
    while (map.size > maxEntries) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
    }
}

function pruneOverlaySpamDuplicates(fp, keepCount = 1) {
    if (!fp || typeof document === 'undefined' || !isObsOverlayPage()) return;
    try {
        const nodes = document.querySelectorAll(`.eventcontainer > div[data-spam-fp="${CSS.escape(fp)}"]`);
        if (!nodes || nodes.length <= keepCount) return;
        // Keep the earliest `keepCount` copy (or 0 for severe bot raids), remove duplicate copies
        for (let i = keepCount; i < nodes.length; i++) {
            nodes[i].remove();
        }
    } catch (e) {}
}

/**
 * Returns { blocked: boolean, fingerprint: string, reason?: string }.
 * Only filters on obs.html; dashboard chat always receives all messages so mods can act.
 */
function checkOverlaySpam(platform, username, rawText, options = {}) {
    if (!isObsOverlayPage()) return { blocked: false, fingerprint: '' };
    const mode = getAntiSpamMode();
    if (mode === 'off') return { blocked: false, fingerprint: '' };

    // Never block broadcaster, moderators, or cheered/paid messages
    if (options.isPrivileged || options.isPaid) {
        return { blocked: false, fingerprint: '' };
    }

    const text = String(rawText || '').trim();
    if (!text) return { blocked: false, fingerprint: '' };

    const norm = normalizeSpamText(text);
    const fp = computeSpamFingerprint(norm);
    const now = Date.now();
    const isStrict = mode === 'strict';

    // 1. Instant block for obvious viewer-bot / follow-bot promo spam
    for (const rx of BOT_PROMO_PATTERNS) {
        if (rx.test(text) || (norm && rx.test(norm))) {
            if (fp) {
                MUTED_SPAM_PHRASES.set(fp, now + 60000);
                pruneBoundedMap(MUTED_SPAM_PHRASES, MAX_SPAM_MAP_ENTRIES);
                pruneOverlaySpamDuplicates(fp, 0);
            }
            return { blocked: true, fingerprint: fp, reason: 'bot-promo' };
        }
    }

    // 2. Strict-mode wall-of-text / excessive repeated char flood filter
    if (isStrict) {
        if (/(.)\1{14,}/.test(text)) {
            return { blocked: true, fingerprint: fp, reason: 'char-flood' };
        }
        if (text.length > 240) {
            const words = norm.split(/\s+/).filter(Boolean);
            const uniqueRatio = words.length > 0 ? (new Set(words).size / words.length) : 1;
            if (words.length >= 12 && uniqueRatio < 0.35) {
                return { blocked: true, fingerprint: fp, reason: 'copypasta-wall' };
            }
        }
    }

    // 3. Per-user spam & repeat throttle
    const userKey = `${String(platform || '').toLowerCase()}:${String(username || '').toLowerCase()}`;
    let userRec = SPAM_USER_HISTORY.get(userKey);
    if (!userRec) {
        userRec = { times: [], lastFp: '', lastFpAt: 0 };
        SPAM_USER_HISTORY.set(userKey, userRec);
        pruneBoundedMap(SPAM_USER_HISTORY, MAX_SPAM_MAP_ENTRIES);
    } else {
        // Refresh recency
        SPAM_USER_HISTORY.delete(userKey);
        SPAM_USER_HISTORY.set(userKey, userRec);
    }

    const userBurstWindowMs = isStrict ? 6000 : 4000;
    const userBurstLimit = isStrict ? 3 : 4;
    const userRepeatWindowMs = isStrict ? 15000 : 10000;

    userRec.times = userRec.times.filter(t => (now - t) <= userBurstWindowMs);
    const isSameUserRepeat = Boolean(fp && userRec.lastFp === fp && (now - userRec.lastFpAt) <= userRepeatWindowMs);
    userRec.times.push(now);
    userRec.lastFp = fp;
    userRec.lastFpAt = now;

    if (isSameUserRepeat) {
        return { blocked: true, fingerprint: fp, reason: 'user-repeat' };
    }
    if (userRec.times.length > userBurstLimit) {
        return { blocked: true, fingerprint: fp, reason: 'user-burst' };
    }

    if (!fp) return { blocked: false, fingerprint: '' };

    // 4. Active muted spam phrase (sliding cooldown while bots keep hitting it)
    const mutedUntil = MUTED_SPAM_PHRASES.get(fp);
    if (mutedUntil) {
        if (now < mutedUntil) {
            MUTED_SPAM_PHRASES.set(fp, now + (isStrict ? 25000 : 15000));
            return { blocked: true, fingerprint: fp, reason: 'muted-flood' };
        }
        MUTED_SPAM_PHRASES.delete(fp);
    }

    // 5. Cross-user duplicate / bot-raid flood detection
    const isShortHype = norm.length <= 6 && !norm.includes(' ');
    const windowMs = isStrict
        ? (isShortHype ? 8000 : 14000)
        : (isShortHype ? 4500 : 10000);
    const maxAllowed = isStrict
        ? (isShortHype ? 2 : 1)
        : (isShortHype ? 5 : 2);

    let phraseRec = SPAM_PHRASE_HISTORY.get(fp);
    if (!phraseRec) {
        phraseRec = { entries: [] };
        SPAM_PHRASE_HISTORY.set(fp, phraseRec);
        pruneBoundedMap(SPAM_PHRASE_HISTORY, MAX_SPAM_MAP_ENTRIES);
    } else {
        SPAM_PHRASE_HISTORY.delete(fp);
        SPAM_PHRASE_HISTORY.set(fp, phraseRec);
    }

    phraseRec.entries = phraseRec.entries.filter(e => (now - e.t) <= windowMs);
    phraseRec.entries.push({ t: now, u: userKey });

    if (phraseRec.entries.length > maxAllowed) {
        const distinctUsers = new Set(phraseRec.entries.map(e => e.u)).size;
        // Engage sliding mute once flood is clearly happening
        if (phraseRec.entries.length >= maxAllowed + 2 || (distinctUsers >= 3 && !isShortHype)) {
            MUTED_SPAM_PHRASES.set(fp, now + (isStrict ? 25000 : 15000));
            pruneBoundedMap(MUTED_SPAM_PHRASES, MAX_SPAM_MAP_ENTRIES);
            // Collapse redundant duplicate copies already rendered on the OBS overlay
            pruneOverlaySpamDuplicates(fp, isShortHype ? 2 : (distinctUsers >= 4 ? 0 : 1));
        }
        return { blocked: true, fingerprint: fp, reason: 'duplicate-flood' };
    }

    return { blocked: false, fingerprint: fp };
}
window.checkOverlaySpam = checkOverlaySpam;

function resetOverlaySpamState() {
    SPAM_PHRASE_HISTORY.clear();
    SPAM_USER_HISTORY.clear();
    MUTED_SPAM_PHRASES.clear();
}
window.resetOverlaySpamState = resetOverlaySpamState;

// Bounded TTL cache for client-side userinfo lookups
class ClientTtlCache {
    constructor(maxSize = 300, ttlMs = 5 * 60 * 1000) {
        this.maxSize = maxSize;
        this.ttlMs = ttlMs;
        this.map = new Map();
    }
    get(key) {
        const entry = this.map.get(key);
        if (!entry) return undefined;
        if (Date.now() > entry.expiresAt) {
            this.map.delete(key);
            return undefined;
        }
        return entry.value;
    }
    set(key, value) {
        if (this.map.size >= this.maxSize) {
            const firstKey = this.map.keys().next().value;
            this.map.delete(firstKey);
        }
        this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs });
    }
}
window.ClientTtlCache = ClientTtlCache;

// Safe toast notifications (uses .text() to prevent XSS)
const recentNotificationSet = new Set();

function showNotification(message, type = 'info') {
    if (window.location.pathname.includes('obs.html') || window.location.pathname.includes('poll.html')) return;

    const notifKey = `${type}:${message}`;
    if (recentNotificationSet.has(notifKey)) return;
    recentNotificationSet.add(notifKey);
    setTimeout(() => recentNotificationSet.delete(notifKey), 2000);

    let color = '#ffffff';
    let borderColor = '#58a6ff';
    let icon = 'ℹ️';

    if (type === 'success') { color = '#53fc18'; borderColor = '#53fc18'; icon = '✅'; }
    if (type === 'error') { color = '#ff5555'; borderColor = '#ff5555'; icon = '⚠️'; }
    if (type === 'warning') { color = '#ffaa00'; borderColor = '#ffaa00'; icon = '🔔'; }

    let container = $('#toastNotificationContainer');
    if (!container.length) {
        container = $('<div id="toastNotificationContainer" style="position: fixed; bottom: 85px; left: 50%; transform: translateX(-50%); display: flex; flex-direction: column-reverse; gap: 8px; align-items: center; z-index: 10000; pointer-events: none; width: max-content; max-width: 90vw;"></div>');
        $('body').append(container);
    }

    const notification = $('<div>').css({
        background: 'rgba(26, 28, 46, 0.95)',
        backdropFilter: 'blur(10px)',
        color: '#ffffff',
        border: `1px solid ${borderColor}`,
        padding: '10px 18px',
        borderRadius: '8px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
        fontSize: '13px',
        fontWeight: 'bold',
        opacity: 0,
        transform: 'translateY(15px) scale(0.95)',
        transition: 'all 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        pointerEvents: 'auto',
        maxWidth: '100%',
        wordBreak: 'break-word'
    });

    $('<span>').css('font-size', '1.1em').text(icon).appendTo(notification);
    $('<span>').css('color', color).text(String(message || '')).appendTo(notification);

    container.append(notification);

    setTimeout(() => {
        notification.css({ opacity: '1', transform: 'translateY(0) scale(1)' });
    }, 10);

    setTimeout(() => {
        notification.css({ opacity: '0', transform: 'translateY(-10px) scale(0.95)' });
        setTimeout(() => {
            notification.remove();
            if (container.children().length === 0) {
                container.remove();
            }
        }, 300);
    }, 3500);
}
window.showNotification = showNotification;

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
const INLINE_KICK_FALLBACK_SVG = "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Crect width='256' height='256' rx='128' fill='%23161822'/%3E%3Cpath fill='%2353fc18' d='M56 32h48v56h48V32h48v56h-48v56h48v80h-48v-56h-48v56H56V32z'/%3E%3C/svg%3E";
window.INLINE_KICK_FALLBACK_SVG = INLINE_KICK_FALLBACK_SVG;

const PLATFORM_SVG = {
    tiktok: '<svg class="platform-icon" viewBox="0 0 448 512"><path fill="#FFFFFF" d="M448 209.9a210.1 210.1 0 0 1-122.8-39.3V349.4A162.6 162.6 0 1 1 185 188.3V278.2a74.6 74.6 0 1 0 52.2 71.2V0l88 0a121.2 121.2 0 0 0 1.9 22.2h0A122.2 122.2 0 0 0 381 102.4a121.4 121.4 0 0 0 67 20.1z"/></svg>',
    kick: '<svg class="platform-icon" viewBox="0 0 256 256"><path fill="#53fc18" d="M56 32h48v56h48V32h48v56h-48v56h48v80h-48v-56h-48v56H56V32z"/></svg>',
    twitch: '<svg class="platform-icon" viewBox="0 0 512 512"><path fill="#FFFFFF" d="M91.9 36.6h357.2v201.2l-77.2 73-15.1 14.3-30 14.3-58 14.3H236.6l-77.3 73.1v-73.1H91.9z"/><path fill="#9146FF" d="M391.2 103.5H352.5v109.7h38.6zM285 103H246.4V212.8H285zM120.8 0 24.3 91.4V420.6H140.1V512l96.5-91.4h77.3L487.7 256V0zM449.1 237.8l-77.2 73-15.1 14.3-30 14.3-58 14.3H236.6l-77.3 73.1v-73.1H91.9V36.6h357.2z"/></svg>'
};
window.PLATFORM_SVG = PLATFORM_SVG;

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

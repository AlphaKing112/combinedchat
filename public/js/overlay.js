/* ==========================================================================
   OBS Overlay Customization Panel & Dynamic OBS Style Engine
   ========================================================================== */

const ALLOWED_OVERLAY_FONTS = new Set([
    'Inter, sans-serif',
    "'Roboto', sans-serif",
    "'Outfit', sans-serif",
    "'Poppins', sans-serif",
    "'Nunito', sans-serif",
    "'Montserrat', sans-serif",
    "'Oswald', sans-serif",
    "'Bebas Neue', cursive",
    'Georgia, serif'
]);

const ALLOWED_OVERLAY_ANIMATIONS = new Set([
    '', 'anim-popIn', 'anim-slideIn', 'anim-fadeIn', 'anim-bounceIn',
    'anim-zoomIn', 'anim-flipIn', 'anim-rotateIn', 'anim-swingIn', 'anim-rollIn'
]);

const GOOGLE_OVERLAY_FONTS = ['Roboto', 'Outfit', 'Poppins', 'Nunito', 'Montserrat', 'Oswald', 'Bebas Neue'];

function sanitizeCssSize(val) {
    if (!val || typeof val !== 'string') return '';
    return /^\d+(?:\.\d+)?(?:px|em|rem|%)$/.test(val.trim()) ? val.trim() : '';
}

function sanitizeCssWeight(val) {
    if (!val) return '700';
    const s = String(val).trim();
    return /^(?:[1-9]00|normal|bold|bolder|lighter)$/.test(s) ? s : '700';
}

function sanitizeTextShadow(val) {
    if (!val || typeof val !== 'string') return '';
    // Reject CSS breakout characters (; { } </)
    if (/[;{}<>]/.test(val)) return '';
    return val.trim();
}

/**
 * Single authoritative dynamic style applier for obs.html (eliminates duplicate conflicting listeners).
 */
function applyDynamicOverlaySettings(newSettings) {
    if (!isObsOverlayPage()) return;
    if (newSettings && typeof newSettings === 'object') {
        window.settings = Object.assign({}, window.settings || {}, newSettings);
    }

    const s = window.settings || {};
    $('#dynamic-overlay-styles, #dynamic-overlay-css').remove();

    let styleCss = '';

    const fontColor = s.fontColor ? sanitizeCssColor(s.fontColor, '') : '';
    if (fontColor) {
        styleCss += `body { color: ${fontColor} !important; }\n`;
    }

    styleCss += `
        .miniprofilepicture { display: none !important; }
        .platform-icon, .twitch-message .platform-icon, .kick-message .platform-icon, .tiktok-message .platform-icon {
            width: 18px !important;
            height: 18px !important;
            vertical-align: middle !important;
            margin-right: 5px !important;
            display: inline-block !important;
            filter: drop-shadow(1px 1px 1px rgba(0,0,0,0.8)) !important;
        }
        .twitch-badge-icon, .kick-badge {
            height: 1.2em !important;
            width: auto !important;
            vertical-align: middle !important;
            margin-right: 3px !important;
            display: inline-block !important;
        }
    `;

    const hideBots = !(s.hideBots === '0' || s.hideBots === 'false' || s.hideBots === false);
    if (hideBots) {
        styleCss += `
            [class*="kick-user-botrix"], [class*="twitch-username-botrix"],
            [class*="twitch-username-nightbot"], [class*="twitch-username-streamelements"],
            [class*="twitch-username-streamlabs"], [class*="twitch-username-moobot"],
            [class*="twitch-username-wizebot"], [class*="twitch-username-fossabot"],
            [class*="twitch-username-sery_bot"] {
                display: none !important;
            }
        `;
    }

    const bgColor = s.bgColor ? sanitizeCssColor(s.bgColor, '') : '';
    if (bgColor) {
        const isTrans = bgColor === 'transparent';
        styleCss += `
            .tiktok-message, .kick-message, .twitch-message, .chatcontainer div, .eventcontainer div, .kick-gifted-sub, .kick-gifted-sub-item {
                background: ${bgColor} !important;
                ${isTrans ? 'box-shadow: none !important; border: none !important;' : ''}
            }
            .kick-gifted-sub, .kick-gifted-sub-item {
                border-left: 4px solid #a855f7 !important;
            }
        `;
    }

    const anim = s.animation && ALLOWED_OVERLAY_ANIMATIONS.has(s.animation) ? s.animation : '';
    if (anim) {
        styleCss += `
            .tiktok-message, .kick-message, .twitch-message, .chatcontainer div, .eventcontainer div, .kick-gifted-sub, .kick-gifted-sub-item {
                animation: ${anim} 0.5s cubic-bezier(0.175, 0.885, 0.32, 1.275) forwards !important;
            }
        `;
    }

    styleCss += 'body { background-color: transparent !important; }\n';

    const fontSize = sanitizeCssSize(s.fontSize);
    if (fontSize) {
        styleCss += `body { font-size: ${fontSize} !important; }\n`;
    }

    if (s.fontFamily && ALLOWED_OVERLAY_FONTS.has(s.fontFamily)) {
        styleCss += `body { font-family: ${s.fontFamily} !important; }\n`;
        const fontName = s.fontFamily.replace(/['"]/g, '').split(',')[0].trim();
        if (GOOGLE_OVERLAY_FONTS.some(f => f.toLowerCase() === fontName.toLowerCase())) {
            const encoded = encodeURIComponent(fontName);
            if (!$(`link[href*="${encoded}"]`).length) {
                const link = document.createElement('link');
                link.rel = 'stylesheet';
                link.href = `https://fonts.googleapis.com/css2?family=${encoded}:wght@400;700&display=swap`;
                document.head.appendChild(link);
            }
        }
    }

    const shadow = sanitizeTextShadow(s.textShadow) ||
        '2px 2px 4px black, -2px -2px 4px black, 2px -2px 4px black, -2px 2px 4px black, 0px 0px 8px black';
    styleCss += `body, body * { text-shadow: ${shadow} !important; }\n`;

    const fw = sanitizeCssWeight(s.fontWeight);
    styleCss += `body, body * { font-weight: ${fw} !important; }\n`;

    $('body').removeClass('hide-tiktok-likes hide-tiktok-follows hide-tiktok-joins');
    if (s.showLikes === '0') $('body').addClass('hide-tiktok-likes');
    if (s.showFollows === '0') $('body').addClass('hide-tiktok-follows');
    if (s.showJoins === '0') $('body').addClass('hide-tiktok-joins');

    if (s.showChats === '0') {
        styleCss += '.chat-msg, .kick-message, .twitch-message { display: none !important; }\n';
    }

    $('<style>').attr('id', 'dynamic-overlay-styles').text(styleCss).appendTo('head');
}
window.applyDynamicOverlaySettings = applyDynamicOverlaySettings;

// Dashboard overlay panel controls (moved out of inline <script> in index.html)
function refreshOverlay() {
    if (window.connection && window.connection.socket) {
        window.connection.socket.emit('refreshOverlay');
        showNotification('Sent refresh command to OBS overlay!', 'success');
    } else {
        showNotification('Not connected to server!', 'error');
    }
}
window.refreshOverlay = refreshOverlay;

function updateBgColorFromToggle() {
    const transEl = document.getElementById('overlayTransparent');
    const colorInput = document.getElementById('overlayBgColor');
    const hexInput = document.getElementById('overlayBgColorHex');
    if (!transEl || !colorInput || !hexInput) return;

    const isTransparent = transEl.checked;
    colorInput.disabled = isTransparent;
    hexInput.disabled = isTransparent;
    hexInput.style.opacity = isTransparent ? '0.4' : '1';
    colorInput.style.opacity = isTransparent ? '0.4' : '1';
}
window.updateBgColorFromToggle = updateBgColorFromToggle;

function saveOverlaySettings() {
    const transEl = document.getElementById('overlayTransparent');
    if (!transEl) return;

    const transparent = transEl.checked;
    const rawBgHex = document.getElementById('overlayBgColor').value;
    const settings = {
        bgColor: transparent ? 'transparent' : rawBgHex,
        bgColorHex: rawBgHex,
        fontColor: document.getElementById('overlayFontColor').value,
        transparent,
        fontFamily: document.getElementById('overlayFont').value,
        fontSize: document.getElementById('overlayFontSize').value,
        animation: document.getElementById('overlayAnimation').value,
        disappear: document.getElementById('overlayDisappear').value,
        hideBots: document.getElementById('overlayHideBots').checked ? '1' : '0',
        showChats: document.getElementById('overlayShowChats').checked ? '1' : '0',
        showLikes: document.getElementById('filterTiktokLikes')?.checked ? '1' : '0',
        showFollows: document.getElementById('filterTiktokFollows')?.checked ? '1' : '0',
        showJoins: document.getElementById('filterTiktokJoins')?.checked ? '1' : '0'
    };

    try {
        localStorage.setItem('overlaySettings', JSON.stringify(settings));
    } catch (e) {}

    if (window.connection && window.connection.socket) {
        window.connection.socket.emit('updateOverlaySettings', settings);
    }
}
window.saveOverlaySettings = saveOverlaySettings;

function loadOverlaySettings() {
    const bgInput = document.getElementById('overlayBgColor');
    if (!bgInput) return;

    const saved = localStorage.getItem('overlaySettings');
    if (saved) {
        try {
            const settings = JSON.parse(saved);
            const validHexBg = /^#[0-9a-fA-F]{6}$/.test(settings.bgColorHex || '')
                ? settings.bgColorHex
                : (/^#[0-9a-fA-F]{6}$/.test(settings.bgColor || '') ? settings.bgColor : '#18171c');

            bgInput.value = validHexBg;
            document.getElementById('overlayBgColorHex').value = validHexBg;

            if (/^#[0-9a-fA-F]{6}$/.test(settings.fontColor || '')) {
                document.getElementById('overlayFontColor').value = settings.fontColor;
                document.getElementById('overlayFontColorHex').value = settings.fontColor;
            }
            if (typeof settings.transparent !== 'undefined') {
                document.getElementById('overlayTransparent').checked = !!settings.transparent;
                updateBgColorFromToggle();
            }
            const fontVal = settings.fontFamily || settings.font;
            if (fontVal) document.getElementById('overlayFont').value = fontVal;
            if (settings.fontSize) document.getElementById('overlayFontSize').value = settings.fontSize;
            if (settings.animation !== undefined) document.getElementById('overlayAnimation').value = settings.animation;
            if (settings.disappear !== undefined) document.getElementById('overlayDisappear').value = settings.disappear;
            if (typeof settings.hideBots !== 'undefined') {
                document.getElementById('overlayHideBots').checked = (settings.hideBots === '1' || settings.hideBots === true);
            }
            if (typeof settings.showChats !== 'undefined') {
                document.getElementById('overlayShowChats').checked = (settings.showChats === '1' || settings.showChats === true);
            }
            if (typeof settings.showLikes !== 'undefined') {
                const el = document.getElementById('filterTiktokLikes');
                if (el) el.checked = (settings.showLikes === '1' || settings.showLikes === true);
            }
            if (typeof settings.showFollows !== 'undefined') {
                const el = document.getElementById('filterTiktokFollows');
                if (el) el.checked = (settings.showFollows === '1' || settings.showFollows === true);
            }
            if (typeof settings.showJoins !== 'undefined') {
                const el = document.getElementById('filterTiktokJoins');
                if (el) el.checked = (settings.showJoins === '1' || settings.showJoins === true);
            }
        } catch (e) {
            console.error('Failed to load overlay settings', e);
        }
    }

    // Restore saved channel names
    try {
        const savedTikTok = localStorage.getItem('saved_tiktok_channel');
        if (savedTikTok && !$('#uniqueIdInput').val()) $('#uniqueIdInput').val(savedTikTok);

        const savedKick = localStorage.getItem('saved_kick_channel');
        if (savedKick && !$('#kickLinkInput').val()) $('#kickLinkInput').val(savedKick);

        const savedTwitch = localStorage.getItem('saved_twitch_channel');
        if (savedTwitch && !$('#twitchInput').val()) $('#twitchInput').val(savedTwitch);
    } catch (e) {}
}
window.loadOverlaySettings = loadOverlaySettings;

function buildOverlayUrl() {
    const tiktokUsername = ($('#uniqueIdInput').val() || '').trim() || localStorage.getItem('saved_tiktok_channel') || '';
    const kickChannel = ($('#kickLinkInput').val() || '').trim() || localStorage.getItem('saved_kick_channel') || '';
    const twitchChannel = ($('#twitchInput').val() || '').trim() || localStorage.getItem('saved_twitch_channel') || '';

    try {
        if (tiktokUsername) localStorage.setItem('saved_tiktok_channel', tiktokUsername);
        if (kickChannel) localStorage.setItem('saved_kick_channel', kickChannel);
        if (twitchChannel) localStorage.setItem('saved_twitch_channel', twitchChannel);
    } catch (e) {}

    const params = [];
    if (tiktokUsername) params.push('username=' + encodeURIComponent(tiktokUsername));
    if (kickChannel) params.push('kick=' + encodeURIComponent(kickChannel));
    if (twitchChannel) params.push('twitch=' + encodeURIComponent(twitchChannel));

    const savedSettings = localStorage.getItem('overlaySettings');
    if (savedSettings) {
        try {
            const settings = JSON.parse(savedSettings);
            for (const [key, val] of Object.entries(settings)) {
                if (key !== 'bgColorHex' && val !== undefined && val !== null) {
                    params.push(encodeURIComponent(key) + '=' + encodeURIComponent(val));
                }
            }
        } catch (e) {}
    }

    return {
        url: window.location.origin + '/obs.html?' + params.join('&'),
        hasChannel: !!(tiktokUsername || kickChannel || twitchChannel)
    };
}
window.buildOverlayUrl = buildOverlayUrl;

function previewOverlay() {
    const { url, hasChannel } = buildOverlayUrl();
    if (!hasChannel) {
        showNotification('Enter at least one channel name first!', 'error');
        return;
    }
    $('#overlayPanelBody').show();
    $('#overlayUrlBox').text(url).show();
    window.open(url, '_blank', 'noopener,noreferrer');
}
window.previewOverlay = previewOverlay;

function copyOverlayUrl() {
    const { url, hasChannel } = buildOverlayUrl();
    if (!hasChannel) {
        showNotification('Enter at least one channel name first!', 'error');
        return;
    }
    $('#overlayPanelBody').show();
    $('#overlayUrlBox').text(url).show();
    navigator.clipboard.writeText(url).then(() => {
        showNotification('Overlay URL copied to clipboard! 📋', 'success');
    }).catch(() => {
        showNotification('Could not auto-copy. Please copy manually from below.', 'warning');
    });
}
window.copyOverlayUrl = copyOverlayUrl;
window.generateOverlay = copyOverlayUrl;

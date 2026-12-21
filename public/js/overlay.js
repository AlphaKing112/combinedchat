/* ==========================================================================
   OBS Overlay Customization Panel, Live Preview & Dynamic OBS Style Engine
   ========================================================================== */

const ALLOWED_OVERLAY_FONTS = new Set([
    "'Inter', sans-serif",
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

const ALLOWED_OVERLAY_STYLES = new Set(['transparent', 'glass', 'pills', 'solid']);

const OVERLAY_SHADOW_PRESETS = {
    crisp: '0 1px 2px rgba(0,0,0,0.95), 1px 0 1px rgba(0,0,0,0.9), -1px 0 1px rgba(0,0,0,0.9), 0 -1px 1px rgba(0,0,0,0.9), 0 2px 6px rgba(0,0,0,0.75)',
    heavy: '2px 2px 3px rgba(0,0,0,0.98), -2px -2px 3px rgba(0,0,0,0.98), 2px -2px 3px rgba(0,0,0,0.98), -2px 2px 3px rgba(0,0,0,0.98), 0 0 10px rgba(0,0,0,0.9)',
    soft: '0 2px 6px rgba(0,0,0,0.85), 0 1px 2px rgba(0,0,0,0.9)',
    none: 'none'
};

const GOOGLE_OVERLAY_FONTS = ['Inter', 'Roboto', 'Outfit', 'Poppins', 'Nunito', 'Montserrat', 'Oswald', 'Bebas Neue'];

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
    const trimmed = val.trim();
    if (Object.prototype.hasOwnProperty.call(OVERLAY_SHADOW_PRESETS, trimmed)) {
        return OVERLAY_SHADOW_PRESETS[trimmed];
    }
    if (/[;{}<>]/.test(trimmed)) return '';
    return trimmed;
}

function hexToRgba(hex, alpha) {
    const clean = typeof hex === 'string' ? hex.trim() : '';
    const m = clean.match(/^#([0-9a-fA-F]{6})$/);
    if (!m) return `rgba(18, 20, 30, ${alpha})`;
    const r = parseInt(m[1].slice(0, 2), 16);
    const g = parseInt(m[1].slice(2, 4), 16);
    const b = parseInt(m[1].slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function isSettingEnabled(val, defaultVal = true) {
    if (val === undefined || val === null || val === '') return defaultVal;
    return !(val === '0' || val === 'false' || val === false);
}

function resolveCardStyle(s) {
    if (s.cardStyle && ALLOWED_OVERLAY_STYLES.has(s.cardStyle)) {
        return s.cardStyle;
    }
    if (s.transparent === 'true' || s.transparent === true || s.transparent === '1' || s.bgColor === 'transparent') {
        return 'transparent';
    }
    return 'glass';
}

function ensureOverlayFontLoaded(fontFamily) {
    if (!fontFamily || !ALLOWED_OVERLAY_FONTS.has(fontFamily)) return;
    const fontName = fontFamily.replace(/['"]/g, '').split(',')[0].trim();
    if (GOOGLE_OVERLAY_FONTS.some(f => f.toLowerCase() === fontName.toLowerCase())) {
        const encoded = encodeURIComponent(fontName);
        if (!$(`link[href*="${encoded}"]`).length) {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = `https://fonts.googleapis.com/css2?family=${encoded}:wght@500;600;700;800&display=swap`;
            document.head.appendChild(link);
        }
    }
}

/**
 * Single authoritative dynamic style applier for obs.html.
 */
function applyDynamicOverlaySettings(newSettings) {
    if (!isObsOverlayPage()) return;
    if (newSettings && typeof newSettings === 'object') {
        window.settings = Object.assign({}, window.settings || {}, newSettings);
    }

    const s = window.settings || {};
    $('#dynamic-overlay-styles, #dynamic-overlay-css').remove();

    const fontColor = s.fontColor ? sanitizeCssColor(s.fontColor, '#ffffff') : '#ffffff';
    const fontSize = sanitizeCssSize(s.fontSize) || '1.3em';
    const fontFamily = s.fontFamily && ALLOWED_OVERLAY_FONTS.has(s.fontFamily) ? s.fontFamily : "'Inter', sans-serif";
    const fw = sanitizeCssWeight(s.fontWeight);
    const shadow = sanitizeTextShadow(s.textShadowPreset || s.textShadow) || OVERLAY_SHADOW_PRESETS.crisp;
    const cardStyle = resolveCardStyle(s);
    const rawBg = s.bgColor && s.bgColor !== 'transparent' ? sanitizeCssColor(s.bgColor, '#141622') : '#141622';
    const showPlatformIcons = isSettingEnabled(s.showPlatformIcons, true);
    const showBadges = isSettingEnabled(s.showBadges, true);
    const showAvatars = isSettingEnabled(s.showAvatars, false);
    const topFade = isSettingEnabled(s.topFade, true);
    const hideBots = isSettingEnabled(s.hideBots, true);
    const anim = s.animation && ALLOWED_OVERLAY_ANIMATIONS.has(s.animation) ? s.animation : '';

    ensureOverlayFontLoaded(fontFamily);

    let cardCss = '';
    if (cardStyle === 'transparent') {
        cardCss = `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                background: transparent !important;
                box-shadow: none !important;
                border: none !important;
                padding: 0.18em 0.35em !important;
                margin: 0.16em 0 !important;
                border-radius: 0 !important;
            }
        `;
    } else if (cardStyle === 'glass') {
        cardCss = `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                background: ${hexToRgba(rawBg, 0.72)} !important;
                border: 1px solid rgba(255, 255, 255, 0.1) !important;
                border-left: 3px solid rgba(255, 255, 255, 0.35) !important;
                border-radius: 10px !important;
                padding: 0.38em 0.65em !important;
                margin: 0.28em 0 !important;
                box-shadow: 0 4px 14px rgba(0, 0, 0, 0.38) !important;
                backdrop-filter: blur(8px) !important;
            }
            .twitch-message { border-left-color: #9146FF !important; }
            .kick-message { border-left-color: #53FC18 !important; }
            .tiktok-message { border-left-color: #FE2C55 !important; }
        `;
    } else if (cardStyle === 'pills') {
        cardCss = `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                width: fit-content !important;
                max-width: 100% !important;
                background: ${hexToRgba(rawBg, 0.78)} !important;
                border: 1px solid rgba(255, 255, 255, 0.12) !important;
                border-left: 3px solid rgba(255, 255, 255, 0.35) !important;
                border-radius: 14px !important;
                padding: 0.32em 0.72em !important;
                margin: 0.25em 0 !important;
                box-shadow: 0 3px 12px rgba(0, 0, 0, 0.42) !important;
                backdrop-filter: blur(8px) !important;
            }
            .twitch-message { border-left-color: #9146FF !important; }
            .kick-message { border-left-color: #53FC18 !important; }
            .tiktok-message { border-left-color: #FE2C55 !important; }
        `;
    } else {
        // Solid cards
        cardCss = `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                background: ${hexToRgba(rawBg, 0.94)} !important;
                border: 1px solid rgba(255, 255, 255, 0.08) !important;
                border-radius: 8px !important;
                padding: 0.38em 0.65em !important;
                margin: 0.25em 0 !important;
                box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45) !important;
            }
        `;
    }

    let styleCss = `
        body {
            background-color: transparent !important;
            color: ${fontColor} !important;
            font-size: ${fontSize} !important;
            font-family: ${fontFamily} !important;
            font-weight: ${fw} !important;
            line-height: 1.45 !important;
            -webkit-font-smoothing: antialiased !important;
            text-rendering: optimizeLegibility !important;
        }
        .eventcontainer {
            padding: 10px 12px !important;
            ${topFade ? `
                -webkit-mask-image: linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.85) 8%, #000 16%, #000 100%) !important;
                mask-image: linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.85) 8%, #000 16%, #000 100%) !important;
            ` : '-webkit-mask-image: none !important; mask-image: none !important;'}
        }
        .miniprofilepicture {
            display: ${showAvatars ? 'inline-block' : 'none'} !important;
            width: 1.32em !important;
            height: 1.32em !important;
            vertical-align: -0.26em !important;
            margin-right: 0.32em !important;
        }
        .platform-icon, .twitch-message .platform-icon, .kick-message .platform-icon, .tiktok-message .platform-icon {
            display: ${showPlatformIcons ? 'inline-block' : 'none'} !important;
            width: 1.26em !important;
            height: 1.26em !important;
            vertical-align: -0.22em !important;
            margin-right: 0.34em !important;
            flex-shrink: 0 !important;
            filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.85)) !important;
        }
        .chat-badges {
            display: ${showBadges ? 'inline' : 'none'} !important;
            margin-right: 0.18em !important;
        }
        .twitch-badge-icon, .kick-badge {
            display: ${showBadges ? 'inline-block' : 'none'} !important;
            height: 1.22em !important;
            width: auto !important;
            vertical-align: -0.21em !important;
            margin-right: 0.22em !important;
            border-radius: 3px !important;
            filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.7)) !important;
        }
        .chat-username, .eventcontainer b {
            margin-right: 0.3em !important;
            font-weight: 800 !important;
        }
        .chat-message-text, .eventcontainer span {
            color: ${fontColor} !important;
            word-break: break-word !important;
        }
        .chat-emote, .emote-img, .kick-emote {
            height: 1.55em !important;
            width: auto !important;
            vertical-align: -0.34em !important;
            margin: 0 0.08em !important;
            padding: 0 !important;
            cursor: default !important;
        }
        .zero-width-emote-stack {
            position: relative !important;
            display: inline-grid !important;
            place-items: center !important;
            vertical-align: -0.34em !important;
            margin: 0 0.08em !important;
            line-height: 1 !important;
        }
        .zero-width-emote-stack > .chat-emote {
            grid-area: 1 / 1 !important;
            vertical-align: middle !important;
            margin: 0 !important;
        }
        .zero-width-emote-stack > .zero-width-overlay {
            pointer-events: none !important;
            max-width: 100% !important;
            object-fit: contain !important;
        }
        .eventcontainer b, .eventcontainer span, .eventcontainer .chat-message-text {
            text-shadow: ${shadow} !important;
        }
        .eventcontainer .chat-reply-header {
            display: flex !important;
            align-items: center !important;
            gap: 0.3em !important;
            font-size: 0.74em !important;
            line-height: 1.25 !important;
            margin-bottom: 0.2em !important;
            opacity: 0.88 !important;
            max-width: 100% !important;
            overflow: hidden !important;
            white-space: nowrap !important;
        }
        .eventcontainer .chat-reply-arrow {
            color: #c7cde0 !important;
            flex-shrink: 0 !important;
        }
        .eventcontainer .chat-reply-user {
            color: #c4a7ff !important;
            font-weight: 700 !important;
            flex-shrink: 0 !important;
        }
        .eventcontainer .kick-message .chat-reply-user {
            color: #7bff4d !important;
        }
        .eventcontainer .chat-reply-preview {
            color: #d0d5e6 !important;
            font-weight: 500 !important;
            opacity: 0.85 !important;
            overflow: hidden !important;
            text-overflow: ellipsis !important;
            white-space: nowrap !important;
            min-width: 0 !important;
        }
        ${cardCss}
        .kick-gifted-sub, .kick-gifted-sub-item {
            border-left: 4px solid #a855f7 !important;
        }
    `;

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

    if (anim) {
        styleCss += `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                animation: ${anim} 0.42s cubic-bezier(0.175, 0.885, 0.32, 1.2) forwards !important;
            }
        `;
    }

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

let overlayPanelFontsLoaded = false;

function loadOverlayPanelFonts() {
    if (overlayPanelFontsLoaded) return;
    overlayPanelFontsLoaded = true;
    const href = 'https://fonts.googleapis.com/css2?family=Roboto:wght@500;700&family=Outfit:wght@500;700&family=Poppins:wght@500;700&family=Nunito:wght@600;700&family=Montserrat:wght@600;700&family=Oswald:wght@500;700&family=Bebas+Neue&display=swap';
    if (!document.querySelector('link[data-overlay-fonts="1"]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        link.setAttribute('data-overlay-fonts', '1');
        document.head.appendChild(link);
    }
}

function toggleOverlayPanel() {
    const body = document.getElementById('overlayPanelBody');
    const icon = document.getElementById('expandIcon');
    if (!body) return;
    if (body.style.display === 'none') {
        body.style.display = 'block';
        if (icon) icon.style.transform = 'rotate(180deg)';
        loadOverlayPanelFonts();
        renderOverlayLivePreview();
    } else {
        body.style.display = 'none';
        if (icon) icon.style.transform = 'rotate(0deg)';
    }
}
window.toggleOverlayPanel = toggleOverlayPanel;

// Dashboard overlay panel controls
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
    const styleEl = document.getElementById('overlayCardStyle');
    const transEl = document.getElementById('overlayTransparent');
    const colorInput = document.getElementById('overlayBgColor');
    const hexInput = document.getElementById('overlayBgColorHex');
    if (!colorInput || !hexInput) return;

    const isTransparent = styleEl
        ? styleEl.value === 'transparent'
        : (transEl ? transEl.checked : false);

    if (transEl) transEl.checked = isTransparent;
    colorInput.disabled = isTransparent;
    hexInput.disabled = isTransparent;
    hexInput.style.opacity = isTransparent ? '0.4' : '1';
    colorInput.style.opacity = isTransparent ? '0.4' : '1';
}
window.updateBgColorFromToggle = updateBgColorFromToggle;

function collectOverlaySettingsFromForm() {
    const styleEl = document.getElementById('overlayCardStyle');
    const transEl = document.getElementById('overlayTransparent');
    const cardStyle = styleEl ? styleEl.value : (transEl && transEl.checked ? 'transparent' : 'glass');
    const transparent = cardStyle === 'transparent';
    const rawBgHex = (document.getElementById('overlayBgColor')?.value || '#141622').trim();

    return {
        cardStyle,
        bgColor: transparent ? 'transparent' : rawBgHex,
        bgColorHex: rawBgHex,
        fontColor: document.getElementById('overlayFontColor')?.value || '#ffffff',
        transparent,
        fontFamily: document.getElementById('overlayFont')?.value || "'Inter', sans-serif",
        fontSize: document.getElementById('overlayFontSize')?.value || '1.3em',
        textShadowPreset: document.getElementById('overlayTextShadow')?.value || 'crisp',
        animation: document.getElementById('overlayAnimation')?.value || '',
        disappear: document.getElementById('overlayDisappear')?.value || '0',
        showPlatformIcons: document.getElementById('overlayShowPlatformIcons')?.checked ? '1' : '0',
        showBadges: document.getElementById('overlayShowBadges')?.checked ? '1' : '0',
        showAvatars: document.getElementById('overlayShowAvatars')?.checked ? '1' : '0',
        topFade: document.getElementById('overlayTopFade')?.checked ? '1' : '0',
        hideBots: document.getElementById('overlayHideBots')?.checked ? '1' : '0',
        showChats: document.getElementById('overlayShowChats')?.checked ? '1' : '0',
        showLikes: document.getElementById('filterTiktokLikes')?.checked ? '1' : '0',
        showFollows: document.getElementById('filterTiktokFollows')?.checked ? '1' : '0',
        showJoins: document.getElementById('filterTiktokJoins')?.checked ? '1' : '0'
    };
}

function renderOverlayLivePreview(settings) {
    const preview = document.getElementById('overlayLivePreview');
    if (!preview) return;
    const s = settings || collectOverlaySettingsFromForm();
    ensureOverlayFontLoaded(s.fontFamily);

    const shadow = sanitizeTextShadow(s.textShadowPreset) || OVERLAY_SHADOW_PRESETS.crisp;
    const cardStyle = resolveCardStyle(s);
    const rawBg = s.bgColorHex || '#141622';
    const showIcons = isSettingEnabled(s.showPlatformIcons, true);
    const showBadges = isSettingEnabled(s.showBadges, true);
    const showAvatars = isSettingEnabled(s.showAvatars, false);

    // Clamp preview font size slightly so XX-Large still fits nicely inside the compact preview box
    const sizeScaleMap = {
        '0.9em': '13px',
        '1.1em': '15px',
        '1.3em': '17px',
        '1.6em': '20px',
        '2em': '23px',
        '2.5em': '26px'
    };
    const previewSize = sizeScaleMap[s.fontSize] || '17px';

    preview.style.fontFamily = s.fontFamily;
    preview.style.fontSize = previewSize;
    preview.style.color = s.fontColor;

    const iconStyle = showIcons ? '' : 'display:none;';
    const badgeStyle = showBadges ? '' : 'display:none;';
    const avatarHtml = (bg, letter) => showAvatars
        ? `<span class="preview-avatar" style="background:${bg};">${letter}</span>`
        : '';

    let rowBase = 'padding:0.2em 0.35em;margin:0.18em 0;border-radius:0;background:transparent;border:none;';
    if (cardStyle === 'glass') {
        rowBase = `padding:0.35em 0.6em;margin:0.24em 0;border-radius:10px;background:${hexToRgba(rawBg, 0.72)};border:1px solid rgba(255,255,255,0.1);border-left:3px solid ACCENT;box-shadow:0 3px 10px rgba(0,0,0,0.35);`;
    } else if (cardStyle === 'pills') {
        rowBase = `width:fit-content;max-width:100%;padding:0.28em 0.65em;margin:0.22em 0;border-radius:14px;background:${hexToRgba(rawBg, 0.78)};border:1px solid rgba(255,255,255,0.12);border-left:3px solid ACCENT;box-shadow:0 3px 10px rgba(0,0,0,0.38);`;
    } else if (cardStyle === 'solid') {
        rowBase = `padding:0.35em 0.6em;margin:0.22em 0;border-radius:8px;background:${hexToRgba(rawBg, 0.94)};border:1px solid rgba(255,255,255,0.08);box-shadow:0 2px 8px rgba(0,0,0,0.4);`;
    }

    const sampleBroadcaster = 'https://static-cdn.jtvnw.net/badges/v1/5527c58c-fb7d-422d-b71b-f309dcb85cc1/3';
    const sampleMod = 'https://static-cdn.jtvnw.net/badges/v1/3267646d-33f0-4b17-b3df-f923a41db1d0/3';
    const textStyle = `text-shadow:${shadow};color:${s.fontColor};`;

    preview.innerHTML = `
        <div class="preview-chat-row" style="${rowBase.replace('ACCENT', '#9146FF')}">
            <span style="${iconStyle}">${PLATFORM_SVG.twitch}</span>${avatarHtml('#9146FF', 'L')}<span class="chat-badges" style="${badgeStyle}"><img src="${sampleBroadcaster}" class="twitch-badge-icon" alt="broadcaster" onerror="this.style.display='none'"><img src="${sampleMod}" class="twitch-badge-icon" alt="mod" onerror="this.style.display='none'"></span><b class="chat-username" style="color:#58a6ff;text-shadow:${shadow};">Lazesk:</b><span style="${textStyle}">Chat overlay looks super clean now!</span>
        </div>
        <div class="preview-chat-row" style="${rowBase.replace('ACCENT', '#53FC18')}">
            <span class="chat-reply-header" style="text-shadow:${shadow};"><span class="chat-reply-arrow">↩</span><span class="chat-reply-user" style="color:#7bff4d;">@Lazesk</span><span class="chat-reply-preview">Chat overlay looks super clean now!</span></span>
            <span style="${iconStyle}">${PLATFORM_SVG.kick}</span>${avatarHtml('#16a34a', 'K')}<b class="chat-username" style="color:#53FC18;text-shadow:${shadow};">KickViewer:</b><span style="${textStyle}">Logos, badges &amp; replies are razor sharp</span>
        </div>
        <div class="preview-chat-row" style="${rowBase.replace('ACCENT', '#FE2C55')}">
            <span style="${iconStyle}">${PLATFORM_SVG.tiktok}</span>${avatarHtml('#FE2C55', 'T')}<b class="chat-username" style="color:#ff7aa2;text-shadow:${shadow};">TikTokFan:</b><span style="${textStyle}">W stream 🔥</span>
        </div>
    `;
}
window.renderOverlayLivePreview = renderOverlayLivePreview;

function saveOverlaySettings() {
    if (!document.getElementById('overlayBgColor')) return;
    updateBgColorFromToggle();

    const settings = collectOverlaySettingsFromForm();
    renderOverlayLivePreview(settings);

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
                : (/^#[0-9a-fA-F]{6}$/.test(settings.bgColor || '') ? settings.bgColor : '#141622');

            bgInput.value = validHexBg;
            document.getElementById('overlayBgColorHex').value = validHexBg;

            if (/^#[0-9a-fA-F]{6}$/.test(settings.fontColor || '')) {
                document.getElementById('overlayFontColor').value = settings.fontColor;
                document.getElementById('overlayFontColorHex').value = settings.fontColor;
            }

            const cardStyle = resolveCardStyle(settings);
            const styleEl = document.getElementById('overlayCardStyle');
            if (styleEl) styleEl.value = cardStyle;

            const transEl = document.getElementById('overlayTransparent');
            if (transEl) transEl.checked = (cardStyle === 'transparent');
            updateBgColorFromToggle();

            const fontVal = settings.fontFamily || settings.font;
            if (fontVal && document.getElementById('overlayFont')) {
                document.getElementById('overlayFont').value = fontVal === 'Inter, sans-serif' ? "'Inter', sans-serif" : fontVal;
            }
            if (settings.fontSize) document.getElementById('overlayFontSize').value = settings.fontSize;
            if (settings.textShadowPreset && document.getElementById('overlayTextShadow')) {
                document.getElementById('overlayTextShadow').value = settings.textShadowPreset;
            }
            if (settings.animation !== undefined) document.getElementById('overlayAnimation').value = settings.animation;
            if (settings.disappear !== undefined) document.getElementById('overlayDisappear').value = settings.disappear;

            const setCheck = (id, val, defVal) => {
                const el = document.getElementById(id);
                if (el) el.checked = isSettingEnabled(val, defVal);
            };
            setCheck('overlayShowPlatformIcons', settings.showPlatformIcons, true);
            setCheck('overlayShowBadges', settings.showBadges, true);
            setCheck('overlayShowAvatars', settings.showAvatars, false);
            setCheck('overlayTopFade', settings.topFade, true);
            setCheck('overlayHideBots', settings.hideBots, true);
            setCheck('overlayShowChats', settings.showChats, true);
            setCheck('filterTiktokLikes', settings.showLikes, true);
            setCheck('filterTiktokFollows', settings.showFollows, true);
            setCheck('filterTiktokJoins', settings.showJoins, true);
        } catch (e) {
            console.error('Failed to load overlay settings', e);
        }
    }

    updateBgColorFromToggle();
    renderOverlayLivePreview();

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

    const settings = collectOverlaySettingsFromForm();
    for (const [key, val] of Object.entries(settings)) {
        if (key !== 'bgColorHex' && val !== undefined && val !== null) {
            params.push(encodeURIComponent(key) + '=' + encodeURIComponent(val));
        }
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

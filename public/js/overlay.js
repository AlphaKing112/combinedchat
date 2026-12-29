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
    '', 'anim-smoothUp', 'anim-springPop', 'anim-slideIn', 'anim-slideRight',
    'anim-blurFade', 'anim-popIn', 'anim-fadeIn', 'anim-bounceIn',
    'anim-zoomIn', 'anim-flipIn', 'anim-rotateIn', 'anim-swingIn', 'anim-rollIn'
]);

const OVERLAY_ANIMATION_PRESETS = {
    'anim-smoothUp': { durationMs: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    'anim-springPop': { durationMs: 420, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' },
    'anim-slideIn': { durationMs: 340, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    'anim-slideRight': { durationMs: 340, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    'anim-blurFade': { durationMs: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    'anim-popIn': { durationMs: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    'anim-fadeIn': { durationMs: 280, easing: 'cubic-bezier(0.25, 0.1, 0.25, 1)' },
    'anim-bounceIn': { durationMs: 460, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    'anim-zoomIn': { durationMs: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    'anim-flipIn': { durationMs: 440, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    'anim-rotateIn': { durationMs: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    'anim-swingIn': { durationMs: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    'anim-rollIn': { durationMs: 440, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
};

const OVERLAY_ANIM_SPEEDS = {
    fast: 0.72,
    normal: 1.0,
    slow: 1.38
};

function getOverlayAnimationSpec(animName, animSpeed) {
    if (!animName || !ALLOWED_OVERLAY_ANIMATIONS.has(animName)) return null;
    const preset = OVERLAY_ANIMATION_PRESETS[animName] || { durationMs: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
    const mult = OVERLAY_ANIM_SPEEDS[animSpeed] || 1.0;
    const durationMs = Math.round(preset.durationMs * mult);
    return {
        name: animName,
        durationMs,
        durationSec: `${(durationMs / 1000).toFixed(2)}s`,
        easing: preset.easing
    };
}

const ALLOWED_OVERLAY_STYLES = new Set(['transparent', 'glass', 'pills', 'solid']);

const ALLOWED_EMOTE_SIZES = new Set(['1.25em', '1.55em', '1.95em', '2.35em']);

const OVERLAY_SPACING_PRESETS = {
    compact: { lineHeight: '1.32', cardPad: '0.24em 0.54em', pillPad: '0.22em 0.6em', transPad: '0.1em 0.28em', margin: '0.14em 0' },
    normal: { lineHeight: '1.45', cardPad: '0.38em 0.65em', pillPad: '0.32em 0.72em', transPad: '0.18em 0.35em', margin: '0.28em 0' },
    spacious: { lineHeight: '1.58', cardPad: '0.5em 0.8em', pillPad: '0.44em 0.86em', transPad: '0.28em 0.42em', margin: '0.42em 0' }
};

const OVERLAY_SHADOW_PRESETS = {
    crisp: '0 1px 2px rgba(0,0,0,0.95), 1px 0 1px rgba(0,0,0,0.9), -1px 0 1px rgba(0,0,0,0.9), 0 -1px 1px rgba(0,0,0,0.9), 0 2px 6px rgba(0,0,0,0.75)',
    heavy: '2px 2px 3px rgba(0,0,0,0.98), -2px -2px 3px rgba(0,0,0,0.98), 2px -2px 3px rgba(0,0,0,0.98), -2px 2px 3px rgba(0,0,0,0.98), 0 0 10px rgba(0,0,0,0.9)',
    soft: '0 2px 6px rgba(0,0,0,0.85), 0 1px 2px rgba(0,0,0,0.9)',
    none: 'none'
};

const GOOGLE_OVERLAY_FONTS = ['Inter', 'Roboto', 'Outfit', 'Poppins', 'Nunito', 'Montserrat', 'Oswald', 'Bebas Neue'];

const FONT_NAME_TO_FAMILY = {
    inter: "'Inter', sans-serif",
    roboto: "'Roboto', sans-serif",
    outfit: "'Outfit', sans-serif",
    poppins: "'Poppins', sans-serif",
    nunito: "'Nunito', sans-serif",
    montserrat: "'Montserrat', sans-serif",
    oswald: "'Oswald', sans-serif",
    'bebas neue': "'Bebas Neue', cursive",
    georgia: 'Georgia, serif'
};

function normalizeHexParam(val) {
    if (!val || typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (/^[0-9a-fA-F]{6}$/.test(trimmed)) return '#' + trimmed;
    return trimmed;
}

function normalizeFontParam(val) {
    if (!val || typeof val !== 'string') return '';
    const trimmed = val.trim();
    if (ALLOWED_OVERLAY_FONTS.has(trimmed)) return trimmed;
    const key = trimmed.replace(/['"]/g, '').split(',')[0].trim().toLowerCase();
    return FONT_NAME_TO_FAMILY[key] || '';
}

function normalizeAnimParam(val) {
    if (val === undefined || val === null) return undefined;
    const trimmed = String(val).trim();
    if (!trimmed || trimmed === 'none') return '';
    if (ALLOWED_OVERLAY_ANIMATIONS.has(trimmed)) return trimmed;
    const prefixed = 'anim-' + trimmed;
    if (ALLOWED_OVERLAY_ANIMATIONS.has(prefixed)) return prefixed;
    return undefined;
}

/**
 * Expands compact OBS URL params (style, bg, color, font, size, emote, space, shadow, anim, speed,
 * icons, badges, avatars, fade, chats, likes, follows, joins) into canonical setting keys while
 * staying 100% compatible with legacy long query params.
 */
function normalizeOverlaySettings(raw) {
    if (!raw || typeof raw !== 'object') return {};
    const out = Object.assign({}, raw);

    if (out.cardStyle === undefined && out.style !== undefined && ALLOWED_OVERLAY_STYLES.has(out.style)) {
        out.cardStyle = out.style;
    }
    if (out.bgColor === undefined && out.bg !== undefined) {
        out.bgColor = normalizeHexParam(out.bg);
    } else if (out.bgColor !== undefined) {
        out.bgColor = normalizeHexParam(out.bgColor);
    }
    if (out.fontColor === undefined && out.color !== undefined) {
        out.fontColor = normalizeHexParam(out.color);
    } else if (out.fontColor !== undefined) {
        out.fontColor = normalizeHexParam(out.fontColor);
    }
    if (out.fontFamily === undefined && out.font !== undefined) {
        const mapped = normalizeFontParam(out.font);
        if (mapped) out.fontFamily = mapped;
    } else if (out.fontFamily !== undefined) {
        const mapped = normalizeFontParam(out.fontFamily);
        if (mapped) out.fontFamily = mapped;
    }
    if (out.fontSize === undefined && out.size !== undefined) out.fontSize = out.size;
    if (out.emoteSize === undefined && out.emote !== undefined) out.emoteSize = out.emote;
    if (out.messageSpacing === undefined && out.space !== undefined) out.messageSpacing = out.space;
    if (out.textShadowPreset === undefined && out.shadow !== undefined) out.textShadowPreset = out.shadow;

    if (out.animation !== undefined) {
        const norm = normalizeAnimParam(out.animation);
        if (norm !== undefined) out.animation = norm;
    } else if (out.anim !== undefined) {
        const norm = normalizeAnimParam(out.anim);
        if (norm !== undefined) out.animation = norm;
    }
    if (out.animSpeed === undefined && out.speed !== undefined) out.animSpeed = out.speed;

    if (out.showPlatformIcons === undefined && out.icons !== undefined) out.showPlatformIcons = out.icons;
    if (out.showBadges === undefined && out.badges !== undefined) out.showBadges = out.badges;
    if (out.showAvatars === undefined && out.avatars !== undefined) out.showAvatars = out.avatars;
    if (out.topFade === undefined && out.fade !== undefined) out.topFade = out.fade;
    if (out.showChats === undefined && out.chats !== undefined) out.showChats = out.chats;
    if (out.showLikes === undefined && out.likes !== undefined) out.showLikes = out.likes;
    if (out.showFollows === undefined && out.follows !== undefined) out.showFollows = out.follows;
    if (out.showJoins === undefined && out.joins !== undefined) out.showJoins = out.joins;
    if (out.antiSpam === undefined && out.spam !== undefined) out.antiSpam = out.spam;

    return out;
}
window.normalizeOverlaySettings = normalizeOverlaySettings;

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
    const base = normalizeOverlaySettings(window.settings || {});
    if (newSettings && typeof newSettings === 'object') {
        window.settings = Object.assign(base, normalizeOverlaySettings(newSettings));
    } else {
        window.settings = base;
    }

    const s = window.settings || {};
    $('#dynamic-overlay-styles, #dynamic-overlay-css').remove();

    const fontColor = s.fontColor ? sanitizeCssColor(s.fontColor, '#ffffff') : '#ffffff';
    const fontSize = sanitizeCssSize(s.fontSize) || '1.3em';
    const emoteSize = s.emoteSize && ALLOWED_EMOTE_SIZES.has(s.emoteSize)
        ? s.emoteSize
        : (sanitizeCssSize(s.emoteSize) || '1.55em');
    const spacingKey = (s.messageSpacing && Object.prototype.hasOwnProperty.call(OVERLAY_SPACING_PRESETS, s.messageSpacing))
        ? s.messageSpacing
        : 'normal';
    const sp = OVERLAY_SPACING_PRESETS[spacingKey];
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
    const rawAnim = s.animation === undefined ? 'anim-smoothUp' : s.animation;
    const anim = rawAnim && ALLOWED_OVERLAY_ANIMATIONS.has(rawAnim) ? rawAnim : '';
    const animSpeed = (s.animSpeed && Object.prototype.hasOwnProperty.call(OVERLAY_ANIM_SPEEDS, s.animSpeed)) ? s.animSpeed : 'normal';

    ensureOverlayFontLoaded(fontFamily);

    let cardCss = '';
    if (cardStyle === 'transparent') {
        cardCss = `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                background: transparent !important;
                box-shadow: none !important;
                border: none !important;
                padding: ${sp.transPad} !important;
                margin: ${sp.margin} !important;
                border-radius: 0 !important;
            }
            .twitch-message.is-first-msg {
                background: linear-gradient(90deg, rgba(34, 211, 238, 0.2), rgba(34, 211, 238, 0.04)) !important;
                border-left: 3px solid #22d3ee !important;
                border-radius: 8px !important;
                padding: ${sp.cardPad} !important;
            }
            .twitch-message.is-highlighted-msg {
                background: linear-gradient(90deg, rgba(145, 70, 255, 0.34), rgba(145, 70, 255, 0.08)) !important;
                border-left: 3px solid #a855f7 !important;
                border-radius: 8px !important;
                padding: ${sp.cardPad} !important;
            }
            .twitch-message.is-cheer-msg {
                background: linear-gradient(90deg, rgba(251, 191, 36, 0.26), rgba(251, 191, 36, 0.05)) !important;
                border-left: 3px solid #fbbf24 !important;
                border-radius: 8px !important;
                padding: ${sp.cardPad} !important;
            }
        `;
    } else if (cardStyle === 'glass') {
        cardCss = `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                background: linear-gradient(180deg, ${hexToRgba(rawBg, 0.8)} 0%, ${hexToRgba(rawBg, 0.68)} 100%) !important;
                border: 1px solid rgba(255, 255, 255, 0.11) !important;
                border-left: 3px solid rgba(255, 255, 255, 0.35) !important;
                border-radius: 10px !important;
                padding: ${sp.cardPad} !important;
                margin: ${sp.margin} !important;
                box-shadow: 0 4px 14px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.08) !important;
            }
            .twitch-message { border-left-color: #9146FF !important; }
            .kick-message { border-left-color: #53FC18 !important; }
            .tiktok-message { border-left-color: #FE2C55 !important; }
            .twitch-message.is-first-msg {
                border-left-color: #22d3ee !important;
                background: linear-gradient(135deg, rgba(22, 78, 99, 0.72), ${hexToRgba(rawBg, 0.74)}) !important;
            }
            .twitch-message.is-highlighted-msg {
                border-left-color: #c084fc !important;
                background: linear-gradient(135deg, rgba(126, 34, 206, 0.72), ${hexToRgba(rawBg, 0.78)}) !important;
            }
            .twitch-message.is-cheer-msg {
                border-left-color: #fbbf24 !important;
                background: linear-gradient(135deg, rgba(161, 98, 7, 0.64), ${hexToRgba(rawBg, 0.78)}) !important;
            }
        `;
    } else if (cardStyle === 'pills') {
        cardCss = `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                width: fit-content !important;
                max-width: 100% !important;
                background: linear-gradient(180deg, ${hexToRgba(rawBg, 0.85)} 0%, ${hexToRgba(rawBg, 0.74)} 100%) !important;
                border: 1px solid rgba(255, 255, 255, 0.13) !important;
                border-left: 3px solid rgba(255, 255, 255, 0.35) !important;
                border-radius: 14px !important;
                padding: ${sp.pillPad} !important;
                margin: ${sp.margin} !important;
                box-shadow: 0 3px 12px rgba(0, 0, 0, 0.44), inset 0 1px 0 rgba(255, 255, 255, 0.08) !important;
            }
            .twitch-message { border-left-color: #9146FF !important; }
            .kick-message { border-left-color: #53FC18 !important; }
            .tiktok-message { border-left-color: #FE2C55 !important; }
            .twitch-message.is-first-msg {
                border-left-color: #22d3ee !important;
                background: linear-gradient(135deg, rgba(22, 78, 99, 0.76), ${hexToRgba(rawBg, 0.8)}) !important;
            }
            .twitch-message.is-highlighted-msg {
                border-left-color: #c084fc !important;
                background: linear-gradient(135deg, rgba(126, 34, 206, 0.76), ${hexToRgba(rawBg, 0.82)}) !important;
            }
            .twitch-message.is-cheer-msg {
                border-left-color: #fbbf24 !important;
                background: linear-gradient(135deg, rgba(161, 98, 7, 0.68), ${hexToRgba(rawBg, 0.82)}) !important;
            }
        `;
    } else {
        // Solid cards
        cardCss = `
            .tiktok-message, .kick-message, .twitch-message, .eventcontainer > div, .kick-gifted-sub, .kick-gifted-sub-item {
                background: ${hexToRgba(rawBg, 0.94)} !important;
                border: 1px solid rgba(255, 255, 255, 0.08) !important;
                border-radius: 8px !important;
                padding: ${sp.cardPad} !important;
                margin: ${sp.margin} !important;
                box-shadow: 0 2px 10px rgba(0, 0, 0, 0.45) !important;
            }
            .twitch-message.is-first-msg { border-left: 3px solid #22d3ee !important; }
            .twitch-message.is-highlighted-msg { border-left: 3px solid #c084fc !important; }
            .twitch-message.is-cheer-msg { border-left: 3px solid #fbbf24 !important; }
        `;
    }

    let styleCss = `
        body {
            background-color: transparent !important;
            color: ${fontColor} !important;
            font-size: ${fontSize} !important;
            font-family: ${fontFamily} !important;
            font-weight: ${fw} !important;
            line-height: ${sp.lineHeight} !important;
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
        .eventcontainer > div {
            flex-shrink: 0 !important;
            contain: layout style !important;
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
            height: ${emoteSize} !important;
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
        .eventcontainer .chat-event-tags-row {
            display: flex !important;
            align-items: center !important;
            flex-wrap: wrap !important;
            gap: 0.3em !important;
            margin-bottom: 0.2em !important;
        }
        .eventcontainer .chat-event-tag {
            font-size: 0.68em !important;
            font-weight: 800 !important;
            padding: 0.1em 0.55em !important;
            border-radius: 999px !important;
            text-shadow: none !important;
        }
        .eventcontainer .chat-tag-first { color: #7eeeff !important; }
        .eventcontainer .chat-tag-highlight { color: #eadbff !important; }
        .eventcontainer .chat-tag-cheer { color: #fde68a !important; }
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
        const spec = getOverlayAnimationSpec(anim, animSpeed);
        if (spec) {
            styleCss += `
                .eventcontainer > div.chat-msg-entering {
                    animation: ${spec.name} ${spec.durationSec} ${spec.easing} both !important;
                    will-change: transform, opacity;
                }
            `;
        }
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
        renderOverlayLivePreview(null, true);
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
        emoteSize: document.getElementById('overlayEmoteSize')?.value || '1.55em',
        messageSpacing: document.getElementById('overlayMessageSpacing')?.value || 'normal',
        textShadowPreset: document.getElementById('overlayTextShadow')?.value || 'crisp',
        animation: document.getElementById('overlayAnimation')?.value ?? 'anim-smoothUp',
        animSpeed: document.getElementById('overlayAnimSpeed')?.value || 'normal',
        disappear: document.getElementById('overlayDisappear')?.value || '0',
        antiSpam: document.getElementById('overlayAntiSpam')?.value || 'normal',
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

function renderOverlayLivePreview(settings, animatePreview = false) {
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
    const emoteSize = s.emoteSize && ALLOWED_EMOTE_SIZES.has(s.emoteSize) ? s.emoteSize : '1.55em';
    const sp = OVERLAY_SPACING_PRESETS[s.messageSpacing] || OVERLAY_SPACING_PRESETS.normal;
    const animSpec = animatePreview ? getOverlayAnimationSpec(s.animation, s.animSpeed) : null;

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
    preview.style.lineHeight = sp.lineHeight;
    preview.style.color = s.fontColor;

    const iconStyle = showIcons ? '' : 'display:none;';
    const badgeStyle = showBadges ? '' : 'display:none;';
    const avatarHtml = (bg, letter) => showAvatars
        ? `<span class="preview-avatar" style="background:${bg};">${letter}</span>`
        : '';

    let rowBase = `padding:${sp.transPad};margin:${sp.margin};border-radius:0;background:transparent;border:none;`;
    if (cardStyle === 'glass') {
        rowBase = `padding:${sp.cardPad};margin:${sp.margin};border-radius:10px;background:linear-gradient(180deg, ${hexToRgba(rawBg, 0.8)} 0%, ${hexToRgba(rawBg, 0.68)} 100%);border:1px solid rgba(255,255,255,0.11);border-left:3px solid ACCENT;box-shadow:0 3px 10px rgba(0,0,0,0.38), inset 0 1px 0 rgba(255,255,255,0.08);`;
    } else if (cardStyle === 'pills') {
        rowBase = `width:fit-content;max-width:100%;padding:${sp.pillPad};margin:${sp.margin};border-radius:14px;background:linear-gradient(180deg, ${hexToRgba(rawBg, 0.85)} 0%, ${hexToRgba(rawBg, 0.74)} 100%);border:1px solid rgba(255,255,255,0.13);border-left:3px solid ACCENT;box-shadow:0 3px 10px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.08);`;
    } else if (cardStyle === 'solid') {
        rowBase = `padding:${sp.cardPad};margin:${sp.margin};border-radius:8px;background:${hexToRgba(rawBg, 0.94)};border:1px solid rgba(255,255,255,0.08);box-shadow:0 2px 8px rgba(0,0,0,0.4);`;
    }

    const rowAnimStyle = (idx) => animSpec
        ? `animation:${animSpec.name} ${animSpec.durationSec} ${animSpec.easing} ${idx * 110}ms both;`
        : '';

    const sampleBroadcaster = 'https://static-cdn.jtvnw.net/badges/v1/5527c58c-fb7d-422d-b71b-f309dcb85cc1/3';
    const sampleMod = 'https://static-cdn.jtvnw.net/badges/v1/3267646d-33f0-4b17-b3df-f923a41db1d0/3';
    const sampleEmote = 'https://static-cdn.jtvnw.net/emoticons/v2/425618/default/dark/3.0';
    const textStyle = `text-shadow:${shadow};color:${s.fontColor};`;
    const emoteInlineStyle = `height:${emoteSize};width:auto;vertical-align:-0.32em;margin:0 0.08em;`;

    preview.innerHTML = `
        <div class="preview-chat-row" style="${rowBase.replace('ACCENT', '#9146FF')}${rowAnimStyle(0)}">
            <span style="${iconStyle}">${PLATFORM_SVG.twitch}</span>${avatarHtml('#9146FF', 'L')}<span class="chat-badges" style="${badgeStyle}"><img src="${sampleBroadcaster}" class="twitch-badge-icon" alt="broadcaster" onerror="this.style.display='none'"><img src="${sampleMod}" class="twitch-badge-icon" alt="mod" onerror="this.style.display='none'"></span><b class="chat-username" style="color:#58a6ff;text-shadow:${shadow};">Lazesk:</b><span style="${textStyle}">Chat overlay looks super crisp <img src="${sampleEmote}" alt="LUL" style="${emoteInlineStyle}" onerror="this.style.display='none'"></span>
        </div>
        <div class="preview-chat-row" style="${rowBase.replace('ACCENT', '#53FC18')}${rowAnimStyle(1)}">
            <span class="chat-reply-header" style="text-shadow:${shadow};"><span class="chat-reply-arrow">↩</span><span class="chat-reply-user" style="color:#7bff4d;">@Lazesk</span><span class="chat-reply-preview">Chat overlay looks super crisp</span></span>
            <span style="${iconStyle}">${PLATFORM_SVG.kick}</span>${avatarHtml('#16a34a', 'K')}<b class="chat-username" style="color:#53FC18;text-shadow:${shadow};">KickViewer:</b><span style="${textStyle}">Logos, badges &amp; replies are razor sharp</span>
        </div>
        <div class="preview-chat-row" style="${rowBase.replace('ACCENT', '#22d3ee')}${rowAnimStyle(2)}">
            <div class="chat-event-tags-row"><span class="chat-event-tag chat-tag-first">✨ First-Time Chatter</span></div>
            <span style="${iconStyle}">${PLATFORM_SVG.twitch}</span>${avatarHtml('#22d3ee', 'N')}<b class="chat-username" style="color:#7eeeff;text-shadow:${shadow};">NewViewer:</b><span style="${textStyle}">First time here, W stream 🔥</span>
        </div>
    `;
}
window.renderOverlayLivePreview = renderOverlayLivePreview;

function replayOverlayPreviewAnimation() {
    const s = collectOverlaySettingsFromForm();
    if (!s.animation) {
        if (typeof showNotification === 'function') {
            showNotification('Pick an animation style first to preview it!', 'info');
        }
        return;
    }
    renderOverlayLivePreview(s, true);
}
window.replayOverlayPreviewAnimation = replayOverlayPreviewAnimation;

function saveOverlaySettings(replayAnim = false) {
    if (!document.getElementById('overlayBgColor')) return;
    updateBgColorFromToggle();

    const settings = collectOverlaySettingsFromForm();
    renderOverlayLivePreview(settings, replayAnim === true);

    try {
        localStorage.setItem('overlaySettings', JSON.stringify(settings));
    } catch (e) {}

    const urlBox = document.getElementById('overlayUrlBox');
    if (urlBox && urlBox.style.display !== 'none') {
        const built = buildOverlayUrl();
        if (built.hasChannel) urlBox.textContent = built.url;
    }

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
            if (settings.emoteSize && document.getElementById('overlayEmoteSize')) {
                document.getElementById('overlayEmoteSize').value = settings.emoteSize;
            }
            if (settings.messageSpacing && document.getElementById('overlayMessageSpacing')) {
                document.getElementById('overlayMessageSpacing').value = settings.messageSpacing;
            }
            if (settings.textShadowPreset && document.getElementById('overlayTextShadow')) {
                document.getElementById('overlayTextShadow').value = settings.textShadowPreset;
            }
            if (settings.animation !== undefined) document.getElementById('overlayAnimation').value = settings.animation;
            if (settings.animSpeed && document.getElementById('overlayAnimSpeed')) {
                document.getElementById('overlayAnimSpeed').value = settings.animSpeed;
            }
            if (settings.disappear !== undefined) document.getElementById('overlayDisappear').value = settings.disappear;
            if (settings.antiSpam && document.getElementById('overlayAntiSpam')) {
                document.getElementById('overlayAntiSpam').value = settings.antiSpam;
            }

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
    const add = (k, v) => params.push(encodeURIComponent(k) + '=' + encodeURIComponent(v));

    if (tiktokUsername) add('username', tiktokUsername);
    if (kickChannel) add('kick', kickChannel);
    if (twitchChannel) add('twitch', twitchChannel);

    const s = collectOverlaySettingsFromForm();
    const cardStyle = resolveCardStyle(s);
    if (cardStyle !== 'glass') add('style', cardStyle);

    if (cardStyle !== 'transparent') {
        const bgHex = String(s.bgColorHex || s.bgColor || '#141622').trim().toLowerCase();
        if (/^#[0-9a-f]{6}$/.test(bgHex) && bgHex !== '#141622') {
            add('bg', bgHex.slice(1));
        }
    }

    const fontHex = String(s.fontColor || '#ffffff').trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(fontHex) && fontHex !== '#ffffff') {
        add('color', fontHex.slice(1));
    }

    const fontShort = String(s.fontFamily || "'Inter', sans-serif").replace(/['"]/g, '').split(',')[0].trim();
    if (fontShort && fontShort.toLowerCase() !== 'inter') add('font', fontShort);

    if (s.fontSize && s.fontSize !== '1.3em') add('size', s.fontSize);
    if (s.emoteSize && s.emoteSize !== '1.55em') add('emote', s.emoteSize);
    if (s.messageSpacing && s.messageSpacing !== 'normal') add('space', s.messageSpacing);
    if (s.textShadowPreset && s.textShadowPreset !== 'crisp') add('shadow', s.textShadowPreset);

    if (s.animation === '') {
        add('anim', 'none');
    } else if (s.animation && s.animation !== 'anim-smoothUp') {
        add('anim', s.animation.replace(/^anim-/, ''));
    }
    if (s.animation !== '' && s.animSpeed && s.animSpeed !== 'normal') {
        add('speed', s.animSpeed);
    }

    if (s.disappear && String(s.disappear) !== '0') add('disappear', s.disappear);
    if (s.antiSpam && s.antiSpam !== 'normal') add('spam', s.antiSpam);

    // Only include toggles when changed from default
    if (s.showPlatformIcons === '0') add('icons', '0');
    if (s.showBadges === '0') add('badges', '0');
    if (s.showAvatars === '1') add('avatars', '1');
    if (s.topFade === '0') add('fade', '0');
    if (s.hideBots === '0') add('hideBots', '0');
    if (s.showChats === '0') add('chats', '0');
    if (s.showLikes === '0') add('likes', '0');
    if (s.showFollows === '0') add('follows', '0');
    if (s.showJoins === '0') add('joins', '0');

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

// Normalize compact query params on obs.html immediately on load so utils/chat/platforms read canonical keys
if (typeof isObsOverlayPage === 'function' && isObsOverlayPage() && window.settings) {
    window.settings = normalizeOverlaySettings(window.settings);
}

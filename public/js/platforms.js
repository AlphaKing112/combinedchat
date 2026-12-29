/* ==========================================================================
   Platform Integrations: TikTok, Kick & Twitch Chat, Badges, Emotes & Players
   ========================================================================== */

// --- Shared Platform State ---
window.currentKickChannel = null;
window.currentTwitchChannelName = null;
window.currentTwitchRoomId = null;
window.currentKickSubBadges = [];

let kickChatReady = false;
let tiktokConnected = false;
let viewerCount = 0;
let likeCount = 0;
let diamondsCount = 0;

let tiktokConnectTimeout = null;
let tiktokReconnectTimer = null;

// Skip rendering/downloading profile pictures on obs.html unless Show Avatars is explicitly enabled
function shouldRenderChatAvatars() {
    if (!isObsOverlayPage()) return true;
    const val = window.settings && window.settings.showAvatars;
    return val === '1' || val === 'true' || val === true;
}

// Unescape Twitch IRCv3 tag value escapes (\s -> space, \: -> ;, \\ -> \, \r/\n -> space)
function unescapeIrcTagValue(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw.replace(/\\([s:rn\\])/g, (_m, ch) => {
        if (ch === 's') return ' ';
        if (ch === ':') return ';';
        if (ch === 'r' || ch === 'n') return ' ';
        return '\\';
    });
}
window.unescapeIrcTagValue = unescapeIrcTagValue;

function renderReplyHeaderHtml(replyUser, rawReplyBody) {
    const cleanUser = String(replyUser || '').trim().replace(/^@/, '');
    // Replace Kick [emote:id:name] markup with readable emote name in compact reply snippet
    let cleanBody = String(rawReplyBody || '')
        .replace(/\[emote:\d+:([^\]]+)\]/gi, '$1')
        .replace(/\s+/g, ' ')
        .trim();

    if (!cleanUser && !cleanBody) return '';

    const snippet = cleanBody.length > 90 ? cleanBody.slice(0, 90) + '…' : cleanBody;
    const safeUser = escapeHtml(cleanUser || 'someone');
    const safeSnippet = escapeHtml(snippet);
    const fullTitle = escapeHtml(`Replying to @${cleanUser || 'someone'}${cleanBody ? ': ' + cleanBody : ''}`);

    return (
        `<span class="chat-reply-header" title="${fullTitle}">` +
            '<span class="chat-reply-arrow">↩</span>' +
            `<span class="chat-reply-user">@${safeUser}</span>` +
            (safeSnippet ? `<span class="chat-reply-preview">${safeSnippet}</span>` : '') +
        '</span>'
    );
}
window.renderReplyHeaderHtml = renderReplyHeaderHtml;

// Bounded event deduplication Set (fixes ReferenceError: processedLikeEvents is not defined)
const processedTikTokEvents = new Set();
function markTikTokEventProcessed(msgId) {
    if (!msgId) return false;
    if (processedTikTokEvents.has(msgId)) return true;
    processedTikTokEvents.add(msgId);
    if (processedTikTokEvents.size > 500) {
        const oldest = processedTikTokEvents.values().next().value;
        processedTikTokEvents.delete(oldest);
    }
    return false;
}

const ENUM_TYPE_ACTION = {
    SHARE_FOLLOW: 'SHARE_FOLLOW',
    LIKE: 'LIKE',
    GIFT: 'GIFT',
    COMMENT: 'COMMENT'
};

// ==========================================================================
// 1. KICK EMOTES & BADGES (Precompiled single-pass regex + O(1) Map)
// ==========================================================================
const KICK_FALLBACK_EMOTES = {
    Kappa: 'https://files.kick.com/emotes/1/fullsize',
    PogChamp: 'https://files.kick.com/emotes/2/fullsize',
    LUL: 'https://files.kick.com/emotes/3/fullsize',
    monkaS: 'https://files.kick.com/emotes/4/fullsize',
    PepeHands: 'https://files.kick.com/emotes/5/fullsize',
    FeelsBadMan: 'https://files.kick.com/emotes/6/fullsize',
    FeelsGoodMan: 'https://files.kick.com/emotes/7/fullsize',
    monkaW: 'https://files.kick.com/emotes/8/fullsize',
    monkaEyes: 'https://files.kick.com/emotes/9/fullsize',
    monkaGIGA: 'https://files.kick.com/emotes/10/fullsize',
    KEKLEO: 'https://files.kick.com/emotes/37225/fullsize',
    KEKW: 'https://files.kick.com/emotes/37226/fullsize',
    KEKWait: 'https://files.kick.com/emotes/37227/fullsize',
    KEKPoint: 'https://files.kick.com/emotes/37228/fullsize',
    KEK: 'https://files.kick.com/emotes/37229/fullsize',
    PepeLaugh: 'https://files.kick.com/emotes/37230/fullsize',
    PepeSmile: 'https://files.kick.com/emotes/37231/fullsize',
    PepeCry: 'https://files.kick.com/emotes/37232/fullsize',
    PepeAngry: 'https://files.kick.com/emotes/37233/fullsize',
    PepeCool: 'https://files.kick.com/emotes/37234/fullsize',
    PepeLove: 'https://files.kick.com/emotes/37235/fullsize',
    BibleThump: 'https://files.kick.com/emotes/37236/fullsize',
    DansGame: 'https://files.kick.com/emotes/37237/fullsize',
    EleGiggle: 'https://files.kick.com/emotes/37238/fullsize',
    FailFish: 'https://files.kick.com/emotes/37239/fullsize',
    FrankerZ: 'https://files.kick.com/emotes/37240/fullsize',
    HeyGuys: 'https://files.kick.com/emotes/37241/fullsize',
    Jebaited: 'https://files.kick.com/emotes/37242/fullsize',
    Keepo: 'https://files.kick.com/emotes/37243/fullsize',
    MingLee: 'https://files.kick.com/emotes/37244/fullsize',
    NotLikeThis: 'https://files.kick.com/emotes/37245/fullsize',
    PogU: 'https://files.kick.com/emotes/37233/fullsize',
    kkHuh: 'https://files.kick.com/emotes/39261/fullsize',
    ResidentSleeper: 'https://files.kick.com/emotes/37247/fullsize',
    SeemsGood: 'https://files.kick.com/emotes/37248/fullsize',
    SMOrc: 'https://files.kick.com/emotes/37249/fullsize',
    SwiftRage: 'https://files.kick.com/emotes/37250/fullsize',
    TriHard: 'https://files.kick.com/emotes/37251/fullsize',
    WutFace: 'https://files.kick.com/emotes/37252/fullsize',
    '4Head': 'https://files.kick.com/emotes/37253/fullsize',
    BabyRage: 'https://files.kick.com/emotes/37254/fullsize',
    Bruh: 'https://files.kick.com/emotes/37255/fullsize',
    CatFace: 'https://files.kick.com/emotes/37256/fullsize',
    CoolCat: 'https://files.kick.com/emotes/37257/fullsize',
    CorgiDerp: 'https://files.kick.com/emotes/37258/fullsize',
    DatSheffy: 'https://files.kick.com/emotes/37259/fullsize',
    DogFace: 'https://files.kick.com/emotes/37260/fullsize',
    FUNgineer: 'https://files.kick.com/emotes/37261/fullsize',
    GrammarKing: 'https://files.kick.com/emotes/37262/fullsize',
    MrDestructoid: 'https://files.kick.com/emotes/37263/fullsize',
    NinjaGrumpy: 'https://files.kick.com/emotes/37264/fullsize',
    OpieOP: 'https://files.kick.com/emotes/37265/fullsize',
    PanicVis: 'https://files.kick.com/emotes/37266/fullsize',
    PJSalt: 'https://files.kick.com/emotes/37267/fullsize',
    PJSugar: 'https://files.kick.com/emotes/37268/fullsize',
    PunchTrees: 'https://files.kick.com/emotes/37269/fullsize',
    RalpherZ: 'https://files.kick.com/emotes/37270/fullsize',
    AYAYA: 'https://files.kick.com/emotes/37286/fullsize',
    Bedge: 'https://files.kick.com/emotes/37287/fullsize',
    BlobDance: 'https://files.kick.com/emotes/37288/fullsize',
    BlobSweats: 'https://files.kick.com/emotes/37289/fullsize',
    BlobWOW: 'https://files.kick.com/emotes/37290/fullsize',
    CatJAM: 'https://files.kick.com/emotes/37291/fullsize',
    ChefKiss: 'https://files.kick.com/emotes/37292/fullsize',
    Clap: 'https://files.kick.com/emotes/37293/fullsize',
    CoolStoryBob: 'https://files.kick.com/emotes/37294/fullsize',
    PepeClap: 'https://files.kick.com/emotes/37295/fullsize',
    PepeD: 'https://files.kick.com/emotes/37296/fullsize',
    PepeG: 'https://files.kick.com/emotes/37297/fullsize',
    PepeJAM: 'https://files.kick.com/emotes/37298/fullsize',
    PepeModCheck: 'https://files.kick.com/emotes/37299/fullsize',
    KEKL: 'https://files.kick.com/emotes/37300/fullsize',
    HYPERCLAP: 'https://files.kick.com/emotes/37301/fullsize',
    HemojiDead: 'https://files.kick.com/emotes/37302/fullsize',
    EZ: 'https://files.kick.com/emotes/37303/fullsize',
    PogBones: 'https://files.kick.com/emotes/37304/fullsize',
    PogO: 'https://files.kick.com/emotes/37305/fullsize',
    PogTasty: 'https://files.kick.com/emotes/37306/fullsize',
    PogYou: 'https://files.kick.com/emotes/37307/fullsize',
    PogOff: 'https://files.kick.com/emotes/37308/fullsize',
    OkayChamp: 'https://files.kick.com/emotes/37318/fullsize',
    Okayge: 'https://files.kick.com/emotes/37319/fullsize',
    OkaygeBusiness: 'https://files.kick.com/emotes/37320/fullsize',
    WideHard: 'https://files.kick.com/emotes/37324/fullsize',
    WidePeepoHappy: 'https://files.kick.com/emotes/37325/fullsize',
    WidePeepoSad: 'https://files.kick.com/emotes/37326/fullsize',
    WidePeepoHands: 'https://files.kick.com/emotes/37328/fullsize',
    WidePeepoSmile: 'https://files.kick.com/emotes/37331/fullsize',
    Pepega: 'https://files.kick.com/emotes/37339/fullsize',
    PepegaAim: 'https://files.kick.com/emotes/37340/fullsize',
    monkaHmm: 'https://files.kick.com/emotes/37351/fullsize',
    monkaLaugh: 'https://files.kick.com/emotes/37352/fullsize',
    monkaOMEGA: 'https://files.kick.com/emotes/37353/fullsize',
    monkaPickle: 'https://files.kick.com/emotes/37354/fullsize',
    monkaTOS: 'https://files.kick.com/emotes/37356/fullsize',
    monkaX: 'https://files.kick.com/emotes/37358/fullsize',
    FeelsWeirdMan: 'https://files.kick.com/emotes/37359/fullsize',
    FeelsStrongMan: 'https://files.kick.com/emotes/37360/fullsize',
    FeelsBirthdayMan: 'https://files.kick.com/emotes/37361/fullsize',
    FeelsAmazingMan: 'https://files.kick.com/emotes/37362/fullsize',
    FeelsOkayMan: 'https://files.kick.com/emotes/37363/fullsize',
    FeelsOldMan: 'https://files.kick.com/emotes/37364/fullsize',
    FeelsDankMan: 'https://files.kick.com/emotes/37367/fullsize',
    FeelsDonkMan: 'https://files.kick.com/emotes/37368/fullsize'
};

// Precompile Kick fallback emote O(1) Map (used only if not already in Kick channel or 7TV/BTTV/FFZ)
const KICK_EMOTE_MAP = new Map();
for (const [code, url] of Object.entries(KICK_FALLBACK_EMOTES)) {
    KICK_EMOTE_MAP.set(code.toLowerCase(), { code, url });
}

function renderKickMessage(content) {
    if (typeof window.renderKickMessageWithEmotes === 'function') {
        return window.renderKickMessageWithEmotes(content, KICK_EMOTE_MAP);
    }
    return linkify(escapeHtml(content || ''));
}
window.renderKickMessage = renderKickMessage;

const DEFAULT_KICK_BADGES = {
    subscriber: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2353FC18'><path d='M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z'/></svg>",
    sub: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2353FC18'><path d='M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z'/></svg>",
    moderator: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2353FC18'><path d='M12 1L3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4z'/></svg>",
    broadcaster: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23FF0000'><path d='M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z'/></svg>",
    verified: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%2300C3FF'><path d='M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z'/></svg>",
    founder: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23FFD700'><path d='M12 2L2 22h20L12 2zM12 6l5 14H7l5-14z'/></svg>",
    og: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23FF9500'><path d='M12 2L2 22h20L12 2zM12 6l5 14H7l5-14z'/></svg>",
    vip: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M30 0C31.1 0 32 .9 32 2V30C32 31.1 31.1 32 30 32H2C.9 32 0 31.1 0 30V2C0 .9.9 0 2 0H30ZM16 5L9.8 15 3.5 11.9 4.6 25.1C4.7 25.6 5.1 26 5.7 26H26.3C26.8 26 27.2 25.6 27.3 25.1L30 13.1 22.1 15 16 5Z" fill="#FF6A4A"/></svg>'),
    sub_gifter: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23A855F7'><path d='M20 6h-2.18c.11-.31.18-.65.18-1 0-1.66-1.34-3-3-3-1.05 0-1.96.54-2.5 1.35l-.5.65-.5-.65C10.96 2.54 10.05 2 9 2 7.34 2 6 3.34 6 5c0 .35.07.69.18 1H4c-1.11 0-1.99.89-1.99 2L2 19c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V8c0-1.11-.89-2-2-2z'/></svg>",
    sub_gift_leader: "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='%23FFD700'><path d='M20 6h-2.18c.11-.31.18-.65.18-1 0-1.66-1.34-3-3-3-1.05 0-1.96.54-2.5 1.35l-.5.65-.5-.65C10.96 2.54 10.05 2 9 2 7.34 2 6 3.34 6 5c0 .35.07.69.18 1H4c-1.11 0-1.99.89-1.99 2L2 19c0 1.11.89 2 2 2h16c1.11 0 2-.89 2-2V8c0-1.11-.89-2-2-2z'/></svg>"
};

function fetchKickSubBadges(channelSlug) {
    if (!channelSlug) return;
    const lower = channelSlug.toLowerCase();

    try {
        const localCached = localStorage.getItem('kick_sub_badges_' + lower);
        if (localCached) {
            const parsed = JSON.parse(localCached);
            if (Array.isArray(parsed) && parsed.length > 0) {
                window.currentKickSubBadges = parsed;
            }
        }
    } catch (e) {}

    fetch(`/api/kick/badges/${encodeURIComponent(lower)}`)
        .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then(data => {
            const rawBadges = data.badges || data.subscriber_badges || [];
            if (Array.isArray(rawBadges) && rawBadges.length > 0) {
                window.currentKickSubBadges = rawBadges.map(b => ({
                    months: b.months || b.count || 1,
                    url: b.url || b.badge_image?.src || b.badge_url || b.src
                })).filter(b => b.url).sort((a, b) => a.months - b.months);
                try {
                    localStorage.setItem('kick_sub_badges_' + lower, JSON.stringify(window.currentKickSubBadges));
                } catch (e) {}
            }
        })
        .catch(() => {});
}

function renderKickBadges(badges) {
    if (!Array.isArray(badges) || !badges.length) return '';
    const imgs = badges.map((b) => {
        const badgeType = (b.type || b.name || '').toLowerCase();
        let src = b.icon_url || b.url || b.iconUrl || b.badge_url || b.active_badge?.url || b.badge?.url || b.image_url || b.src;

        if ((badgeType === 'subscriber' || badgeType === 'sub') && (!src || src === 'undefined')) {
            const months = b.count || b.months || 1;
            const custom = window.currentKickSubBadges;
            if (custom && custom.length > 0) {
                let matched = null;
                for (const cb of custom) {
                    if (cb.months <= months) matched = cb;
                }
                if (!matched) matched = custom[0];
                if (matched?.url) src = matched.url;
            }
        }

        if (!src || src === 'undefined') {
            src = DEFAULT_KICK_BADGES[badgeType] || '';
        }
        const safeSrc = sanitizeUrl(src);
        if (!safeSrc) return '';
        const badgeTitle = escapeHtml(b.title || b.name || b.text || (b.count ? `${b.count}-Month Subscriber` : badgeType));
        return `<img src="${safeSrc}" alt="${badgeTitle}" class="kick-badge" title="${badgeTitle}" onerror="this.style.display='none'">`;
    }).join('');
    return imgs ? `<span class="chat-badges">${imgs}</span>` : '';
}

function connectKickChannel(rawInput) {
    let kickInput = (rawInput || '').trim();
    const match = kickInput.match(/kick\.com\/([A-Za-z0-9_-]+)/i);
    if (match) kickInput = match[1];
    kickInput = kickInput.toLowerCase();

    if (!/^[a-z0-9_-]{2,32}$/.test(kickInput)) {
        return false;
    }

    window.currentKickChannel = kickInput;
    try { localStorage.setItem('saved_kick_channel', kickInput); } catch (e) {}
    kickChatReady = false;
    $('#stateText').text('Connecting to Kick...');
    fetchKickSubBadges(kickInput);

    // Connect directly through backend (avoids slow browser CORS/Cloudflare pre-fetch)
    window.connection.setKickChannel(kickInput, null);
    return true;
}

// ==========================================================================
// 2. TWITCH BADGES (O(1) Indexed Map) & EMOTES
// ==========================================================================
const DEFAULT_TWITCH_BADGES = {
    broadcaster: 'https://static-cdn.jtvnw.net/badges/v1/5527c58c-fb7d-422d-b71b-f309dcb85cc1/3',
    moderator: 'https://static-cdn.jtvnw.net/badges/v1/3267646d-33f0-4b17-b3df-f923a41db1d0/3',
    vip: 'https://static-cdn.jtvnw.net/badges/v1/b817aba4-fad8-49e2-b88a-7cc744dfa6ec/3',
    subscriber: 'https://static-cdn.jtvnw.net/badges/v1/5d9f2208-5dd8-11e7-8513-2ff4adfae661/3',
    founder: 'https://static-cdn.jtvnw.net/badges/v1/511b78a9-ab37-472f-9569-457753bbe7d3/3',
    partner: 'https://static-cdn.jtvnw.net/badges/v1/d12a2e27-16f6-41d0-ab77-b780518f00a3/3',
    verified: 'https://static-cdn.jtvnw.net/badges/v1/d12a2e27-16f6-41d0-ab77-b780518f00a3/3',
    turbo: 'https://static-cdn.jtvnw.net/badges/v1/bd444ec6-8f34-4bf9-91f4-af1e3428d80f/3',
    prime: 'https://static-cdn.jtvnw.net/badges/v1/bbbe0db0-a598-423e-86d0-f9fb98ca1933/3',
    premium: 'https://static-cdn.jtvnw.net/badges/v1/bbbe0db0-a598-423e-86d0-f9fb98ca1933/3',
    artist: 'https://static-cdn.jtvnw.net/badges/v1/4300a897-03dc-4e83-8c0e-c332fee7057f/3',
    'artist-badge': 'https://static-cdn.jtvnw.net/badges/v1/4300a897-03dc-4e83-8c0e-c332fee7057f/3',
    'sub-gifter': 'https://static-cdn.jtvnw.net/badges/v1/a5ef6c17-2e5b-4d8f-9b80-2779fd722414/3',
    'sub-gift-leader': 'https://static-cdn.jtvnw.net/badges/v1/21656088-7da2-4467-acd2-55220e1f45ad/3',
    bits: 'https://static-cdn.jtvnw.net/badges/v1/73b5c3fb-24f9-4a82-a852-2f475b59411c/3',
    'bits-leader': 'https://static-cdn.jtvnw.net/badges/v1/8bedf8c3-7a6d-4df2-b62f-791b96a5dd31/3',
    staff: 'https://static-cdn.jtvnw.net/badges/v1/d97c37bd-a6f5-4c38-8f57-4e4bef88af34/3',
    admin: 'https://static-cdn.jtvnw.net/badges/v1/9ef7e029-4cdf-4d4d-a0d5-e2b3fb2583fe/3',
    global_mod: 'https://static-cdn.jtvnw.net/badges/v1/9384c43e-4ce7-4e94-b2a1-b93656896eba/3',
    no_video: 'https://static-cdn.jtvnw.net/badges/v1/199a0dba-58f3-494e-a7fc-1fa0a1001fb8/3',
    no_audio: 'https://static-cdn.jtvnw.net/badges/v1/aef2cd08-f29b-45a1-8c12-d44d7fd5e6f0/3'
};

let twitchBadgeIndex = { roomId: null, channel: new Map(), global: new Map() };

function indexBadgeList(list) {
    const map = new Map();
    if (!Array.isArray(list)) return map;

    for (const set of list) {
        const setId = set.set_id || set.id;
        if (!setId || !Array.isArray(set.versions)) continue;

        const exact = new Map();
        const numeric = [];
        let firstUrl = null;

        for (const v of set.versions) {
            // Prefer HiDPI 4x / 2x badges so OBS overlays stay razor-sharp at large font sizes
            const url = v.image_url_4x || v.image_url_2x || v.image_url_1x || v.image_url;
            if (!url) continue;
            if (!firstUrl) firstUrl = url;
            exact.set(String(v.id), url);
            const num = parseInt(v.id, 10);
            if (!Number.isNaN(num)) {
                numeric.push({ num, url });
            }
        }
        numeric.sort((a, b) => b.num - a.num);
        map.set(setId, { exact, numeric, firstUrl });
    }
    return map;
}

function lookupIndexedBadge(map, setId, versionId) {
    const entry = map.get(setId);
    if (!entry) return null;
    const exactHit = entry.exact.get(String(versionId));
    if (exactHit) return exactHit;

    const reqNum = parseInt(versionId, 10);
    if (!Number.isNaN(reqNum) && entry.numeric.length > 0) {
        for (const item of entry.numeric) {
            if (item.num <= reqNum) return item.url;
        }
    }
    return entry.firstUrl;
}

function getTwitchBadgeUrl(setId, versionId) {
    return (
        lookupIndexedBadge(twitchBadgeIndex.channel, setId, versionId) ||
        lookupIndexedBadge(twitchBadgeIndex.global, setId, versionId) ||
        DEFAULT_TWITCH_BADGES[(setId || '').toLowerCase()] ||
        null
    );
}

window.fetchTwitchBadges = function (roomId) {
    if (!roomId || roomId === 'null' || roomId === 'undefined') return;
    if (twitchBadgeIndex.roomId === roomId && (twitchBadgeIndex.channel.size > 0 || twitchBadgeIndex.global.size > 0)) {
        return;
    }

    // Seed immediately from localStorage once (v2 key ensures HiDPI 4x badge URLs)
    try {
        const cached = localStorage.getItem('twitch_badges_v2_' + roomId);
        if (cached) {
            const parsed = JSON.parse(cached);
            twitchBadgeIndex = {
                roomId,
                channel: indexBadgeList(parsed.channelBadges),
                global: indexBadgeList(parsed.globalBadges)
            };
        } else if (twitchBadgeIndex.global.size === 0) {
            const cachedGlobal = localStorage.getItem('twitch_global_badges_v2');
            if (cachedGlobal) {
                twitchBadgeIndex.global = indexBadgeList(JSON.parse(cachedGlobal));
            }
        }
    } catch (e) {}

    fetch(`/api/twitch/badges/${encodeURIComponent(roomId)}`)
        .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then(badges => {
            twitchBadgeIndex = {
                roomId,
                channel: indexBadgeList(badges.channelBadges),
                global: indexBadgeList(badges.globalBadges)
            };
            try {
                localStorage.setItem('twitch_badges_v2_' + roomId, JSON.stringify(badges));
                if (badges.globalBadges?.length) {
                    localStorage.setItem('twitch_global_badges_v2', JSON.stringify(badges.globalBadges));
                }
            } catch (e) {}
        })
        .catch(() => {});
};

function parseTwitchEmotes(message, emotes) {
    if (typeof window.renderTwitchMessageWithEmotes === 'function') {
        return window.renderTwitchMessageWithEmotes(message, emotes);
    }
    return linkify(escapeHtml(message || ''));
}

// ==========================================================================
// 3. TWITCH AD TRACKER (30s API poll + 1s local countdown, clean teardown)
// ==========================================================================
let adApiInterval = null;
let adCountdownInterval = null;
let cachedAdInfo = null;
let lastAdState = 'none';

function stopAdTracker() {
    if (adApiInterval) {
        clearInterval(adApiInterval);
        adApiInterval = null;
    }
    if (adCountdownInterval) {
        clearInterval(adCountdownInterval);
        adCountdownInterval = null;
    }
    cachedAdInfo = null;
    lastAdState = 'none';
}
window.stopAdTracker = stopAdTracker;

function showTwitchAdBannerPlaying(remainingSeconds, totalDuration) {
    const banner = $('#twitchAdChatBanner');
    if (!banner.length) return;
    banner.css({
        background: 'linear-gradient(135deg, rgba(255, 85, 85, 0.4), rgba(145, 70, 255, 0.45))',
        borderBottom: '1px solid #ff5555'
    }).slideDown(200);
    $('#adBannerIcon').text('🚨');
    $('#adBannerStatusText').html(`📺 <b>Twitch Commercial Break Active!</b> (${parseInt(totalDuration, 10) || 0}s duration)`);
    $('#adBannerCountdown').text(`${remainingSeconds}s remaining`).css({ color: '#ffaa00', borderColor: '#ffaa00' });
}

function showTwitchAdBannerFinished() {
    const banner = $('#twitchAdChatBanner');
    if (!banner.length) return;
    banner.css({
        background: 'linear-gradient(135deg, rgba(83, 252, 24, 0.3), rgba(27, 185, 84, 0.35))',
        borderBottom: '1px solid #53fc18'
    }).slideDown(200);
    $('#adBannerIcon').text('✅');
    $('#adBannerStatusText').html('✅ <b>Commercial Break Completed!</b> Stream resumed.');
    $('#adBannerCountdown').text('COMPLETED').css({ color: '#53fc18', borderColor: '#53fc18' });
    showNotification('✅ Twitch Ads finished! Stream resumed.', 'success');
    setTimeout(() => banner.slideUp(400), 6000);
}

function renderAdCountdownTick() {
    if (!cachedAdInfo) return;
    const now = Math.floor(Date.now() / 1000);
    const { lastAdTime, nextAdTime, duration, prerollFreeEnd, snoozeCount } = cachedAdInfo;

    if (lastAdTime && duration && now >= lastAdTime && now < (lastAdTime + duration)) {
        const remaining = (lastAdTime + duration) - now;
        $('#twitchAdStatus').text(`Ads Playing (${remaining}s left)`);
        $('#twitchAdTracker').css({ background: 'rgba(255, 85, 85, 0.4)', color: '#ff5555' }).show();
        showTwitchAdBannerPlaying(remaining, duration);
        lastAdState = 'playing';
    } else if (lastAdState === 'playing') {
        showTwitchAdBannerFinished();
        lastAdState = 'finished';
    } else {
        const prerollLeft = prerollFreeEnd - now;
        if (prerollLeft > 0) {
            $('#twitchAdStatus').text(`Pre-roll free for ${Math.floor(prerollLeft / 60)}m ${prerollLeft % 60}s`);
            $('#twitchAdTracker').css({ background: 'rgba(0, 255, 0, 0.2)', color: '#00ff00' }).show();
        } else {
            const timeUntilNext = nextAdTime - now;
            if (timeUntilNext > 0) {
                $('#twitchAdStatus').text(`Next ad in ${Math.floor(timeUntilNext / 60)}m ${timeUntilNext % 60}s`);
                $('#twitchAdTracker').css({ background: 'rgba(145, 70, 255, 0.2)', color: '#e3e5eb' }).show();
            } else {
                $('#twitchAdStatus').text(`Ad scheduled (Snoozes: ${snoozeCount})`);
                $('#twitchAdTracker').css({ background: 'rgba(255, 170, 0, 0.2)', color: '#ffaa00' }).show();
            }
        }
    }
}

function startAdTracker() {
    stopAdTracker();
    if (!window.currentTwitchRoomId || isObsOverlayPage()) return;

    const pollAds = async () => {
        if (document.hidden) return;
        const roomId = window.currentTwitchRoomId;
        if (!roomId || roomId === 'null' || roomId === 'undefined') return;

        try {
            const res = await fetch(`/api/twitch/ads?broadcasterId=${encodeURIComponent(roomId)}`);
            const data = await res.json();

            if (!res.ok || data.error || data.unauthenticated) {
                if (typeof data.error === 'string' && data.error.includes('must match the user ID')) {
                    $('#twitchAdTracker').hide();
                    stopAdTracker();
                } else if (data.unauthenticated || res.status === 401 || res.status === 403) {
                    $('#twitchAdTracker').css({ background: 'rgba(255, 170, 0, 0.2)', color: '#ffaa00' }).show();
                    $('#twitchAdStatus').html('Ads: <a href="#" onclick="authorizeTwitch(); return false;" style="color:#ffaa00; font-weight: bold; text-decoration:underline;">Authorize Twitch</a>');
                    stopAdTracker();
                } else {
                    $('#twitchAdTracker').hide();
                }
                return;
            }

            const adInfo = data?.data?.[0];
            if (adInfo) {
                const now = Math.floor(Date.now() / 1000);
                cachedAdInfo = {
                    lastAdTime: adInfo.last_ad_at ? Math.floor(new Date(adInfo.last_ad_at).getTime() / 1000) : 0,
                    nextAdTime: adInfo.next_ad_at ? Math.floor(new Date(adInfo.next_ad_at).getTime() / 1000) : 0,
                    duration: adInfo.duration || 0,
                    prerollFreeEnd: now + (adInfo.preroll_free_time || 0),
                    snoozeCount: adInfo.snooze_count || 0
                };
                renderAdCountdownTick();
            }
        } catch (e) {}
    };

    pollAds();
    adApiInterval = setInterval(pollAds, 30000);       // Poll Twitch API every 30s (10x less load)
    adCountdownInterval = setInterval(renderAdCountdownTick, 1000); // Smooth local 1s countdown
}
window.startAdTracker = startAdTracker;

// ==========================================================================
// 4. LAZY-LOADED TWITCH & KICK STREAM PLAYERS
// ==========================================================================
let twitchPlayer = null;
let twitchEmbedScriptPromise = null;
let isTwitchPlayerShowing = false;
let isKickPlayerShowing = false;

function loadTwitchEmbedSdk() {
    if (window.Twitch && window.Twitch.Player) return Promise.resolve();
    if (twitchEmbedScriptPromise) return twitchEmbedScriptPromise;

    twitchEmbedScriptPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://player.twitch.tv/js/embed/v1.js';
        script.async = true;
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
    });
    return twitchEmbedScriptPromise;
}

function toggleTwitchPlayer() {
    isTwitchPlayerShowing = !isTwitchPlayerShowing;

    if (isTwitchPlayerShowing) {
        $('#twitchPlayerContainer').show();
        $('#twitchPlayerButton').val('Hide Stream').css('background-color', '#555');

        if (!twitchPlayer && window.currentTwitchChannelName) {
            loadTwitchEmbedSdk()
                .then(() => {
                    if (!isTwitchPlayerShowing || twitchPlayer || !window.currentTwitchChannelName) return;
                    twitchPlayer = new window.Twitch.Player('twitchPlayerContainer', {
                        width: '100%',
                        height: '100%',
                        channel: window.currentTwitchChannelName,
                        parent: [window.location.hostname, 'localhost'],
                        autoplay: true,
                        muted: true
                    });
                })
                .catch(() => showNotification('Failed to load Twitch player script.', 'error'));
        }
    } else {
        $('#twitchPlayerContainer').hide().empty();
        $('#twitchPlayerButton').val('Watch Stream').css('background-color', '#9146FF');
        twitchPlayer = null;
    }
}
window.toggleTwitchPlayer = toggleTwitchPlayer;

function resizeKickPlayer() {
    if (!isKickPlayerShowing) return;
    const container = $('#kickPlayerContainer');
    const iframe = $('#kickPlayerIframe');
    if (!iframe.length) return;

    const containerWidth = container.width();
    if (containerWidth > 0 && containerWidth < 800) {
        const scale = containerWidth / 800;
        iframe.css({ width: '800px', height: '450px', transform: `scale(${scale})` });
    } else {
        iframe.css({ width: '100%', height: '100%', transform: 'none' });
    }
}
window.resizeKickPlayer = resizeKickPlayer;

function toggleKickPlayer() {
    isKickPlayerShowing = !isKickPlayerShowing;

    if (isKickPlayerShowing) {
        $('#kickPlayerContainer').show();
        $('#kickPlayerButton').val('Hide Stream').css({ 'background-color': '#555', color: 'white' });

        if (window.currentKickChannel) {
            const safeChan = encodeURIComponent(window.currentKickChannel);
            $('#kickPlayerContainer').html(
                `<iframe id="kickPlayerIframe" src="https://player.kick.com/${safeChan}?autoplay=true&muted=true" allow="autoplay; fullscreen" style="border:none; transform-origin: top left;" frameborder="0" scrolling="no" allowfullscreen="true"></iframe>`
            );
            resizeKickPlayer();
        }
    } else {
        $('#kickPlayerContainer').hide().empty();
        $('#kickPlayerButton').val('Watch Stream').css({ 'background-color': '#53fc18', color: 'black' });
    }
}
window.toggleKickPlayer = toggleKickPlayer;

$(window).on('resize', resizeKickPlayer);

// ==========================================================================
// 5. TIKTOK HELPERS & CONNECT
// ==========================================================================
function isValidTikTokUsername(username) {
    return /^[A-Za-z0-9._]{2,24}$/.test(username);
}

function updateRoomStats() {
    $('#tiktokStats').html(
        `<span><b>TikTok Viewers:</b> ${viewerCount.toLocaleString()}</span> &nbsp; ` +
        `<span><b>TikTok Likes:</b> ${likeCount.toLocaleString()}</span> &nbsp; ` +
        `<span><b>Earned Diamonds:</b> ${diamondsCount.toLocaleString()}</span>`
    );
}
window.updateRoomStats = updateRoomStats;

function toggleTiktokFilters() {
    $('body').toggleClass('hide-tiktok-likes', !$('#filterTiktokLikes').is(':checked'));
    $('body').toggleClass('hide-tiktok-follows', !$('#filterTiktokFollows').is(':checked'));
    $('body').toggleClass('hide-tiktok-joins', !$('#filterTiktokJoins').is(':checked'));
}
window.toggleTiktokFilters = toggleTiktokFilters;

function extractViewerCount(obj) {
    let maxCount = -1;
    function search(o, depth) {
        if (!o || typeof o !== 'object' || depth > 5) return;
        for (const key in o) {
            const k = key.toLowerCase();
            if (k === 'viewercount' || k === 'usercount' || k === 'total') {
                const val = parseInt(o[key], 10);
                if (!Number.isNaN(val) && val > maxCount) maxCount = val;
            }
            if (typeof o[key] === 'object') search(o[key], depth + 1);
        }
    }
    try { search(obj, 0); } catch (e) {}
    return maxCount;
}

function handleTikTokEventLive(typeEvent, data) {
    if (!data) return;
    if (data.msgId && markTikTokEventProcessed(data.msgId)) return;

    const pic = sanitizeUrl(data.profilePictureUrl);
    const avatarHtml = shouldRenderChatAvatars() && pic ? `<img class="miniprofilepicture" src="${pic}">` : '';
    const displayUser = escapeHtml(data.nickname || data.uniqueId || 'Viewer');
    const userColor = stringToColor(data.uniqueId || data.nickname || '');

    if (typeEvent === ENUM_TYPE_ACTION.GIFT) {
        const dc = parseInt(data.diamondCount, 10);
        if (!Number.isNaN(dc) && dc > 0) {
            appendChatMessage(
                `<div class="tiktok-message gift-msg">
                    ${PLATFORM_SVG.tiktok}
                    ${avatarHtml}
                    <b class="chat-username" style="color: ${userColor}">${displayUser}:</b><span class="chat-message-text">💎 [GIFT] sent ${dc} diamonds</span>
                </div>`
            );
        }
    } else if (typeEvent === ENUM_TYPE_ACTION.LIKE) {
        appendChatMessage(
            `<div class="tiktok-message like-msg">
                ${PLATFORM_SVG.tiktok}
                ${avatarHtml}
                <b class="chat-username" style="color: ${userColor}">${displayUser}:</b><span class="chat-message-text" style="color: #ff6b81;">❤️ liked the stream</span>
            </div>`
        );
    } else if (typeEvent === ENUM_TYPE_ACTION.SHARE_FOLLOW) {
        appendChatMessage(
            `<div class="tiktok-message follow-msg">
                ${PLATFORM_SVG.tiktok}
                ${avatarHtml}
                <b class="chat-username" style="color: ${userColor}">${displayUser}:</b><span class="chat-message-text">🤝 shared or followed</span>
            </div>`
        );
    }
}

function connect() {
    if (tiktokReconnectTimer) {
        clearTimeout(tiktokReconnectTimer);
        tiktokReconnectTimer = null;
    }

    if ($('#connectButton').val() === 'disconnect') {
        window.connection.clearUniqueId();
        window.connection.socket.emit('disconnectTikTok');
        $('#uniqueIdInput').val('');
        $('.tiktok-message').remove();
        $('#connectButton').val('connect');
        $('#stateText').text('Disconnected from TikTok');
        $('#tiktokFilters').hide();
        setLiveDot('tiktokDot', false);
        viewerCount = 0;
        likeCount = 0;
        diamondsCount = 0;
        updateRoomStats();
        return;
    }

    const rawId = (window.settings.username || $('#uniqueIdInput').val() || '').trim().replace(/^@/, '');
    if (rawId && isValidTikTokUsername(rawId)) {
        try { localStorage.setItem('saved_tiktok_channel', rawId); } catch (e) {}
        $('#stateText').text('Connecting...');

        if (tiktokConnectTimeout) clearTimeout(tiktokConnectTimeout);
        tiktokConnectTimeout = setTimeout(() => {
            $('#stateText').text('Connection timeout. User might not be live.');
        }, 15000);

        window.connection.setUniqueId(rawId, { enableExtendedGiftInfo: false });
    } else if (
        document.activeElement === document.getElementById('connectButton') ||
        document.activeElement === document.getElementById('uniqueIdInput')
    ) {
        alert('Please enter a valid TikTok username (2-24 letters, numbers, underscores, or periods).');
    }
}
window.connect = connect;

// ==========================================================================
// 6. BIND SOCKET.IO EVENTS & UI CONTROLS
// ==========================================================================
function initPlatformListeners() {
    const socket = window.connection && window.connection.socket;
    if (!socket) return;

    // --- UI Controls ---
    $('#connectButton').on('click', connect);
    $('#uniqueIdInput').on('keyup', (e) => { if (e.key === 'Enter') connect(); });

    $('#kickConnectButton').on('click', () => {
        if ($('#kickConnectButton').val() === 'disconnect') {
            window.connection.clearKickChannel();
            window.connection.socket.emit('disconnectKick');
            $('#kickLinkInput').val('');
            $('.kick-message, .kick-gift, .kick-subscription, .kick-follow, .kick-gifted-sub').remove();
            $('#kickConnectButton').val('connect');
            window.currentKickChannel = null;
            kickChatReady = false;
            $('#stateText').text('Disconnected from Kick');
            setLiveDot('kickDot', false);
            return;
        }

        const ok = connectKickChannel($('#kickLinkInput').val());
        if (!ok) {
            alert('Please enter a valid Kick channel name (2-32 letters, numbers, underscores, or hyphens).');
        }
    });
    $('#kickLinkInput').on('keyup', (e) => { if (e.key === 'Enter') $('#kickConnectButton').click(); });

    $('#twitchConnectButton').on('click', () => {
        if ($('#twitchConnectButton').val() === 'disconnect') {
            window.connection.clearTwitchChannel();
            window.connection.socket.emit('disconnectTwitch');
            $('#twitchInput').val('');
            $('.twitch-message').remove();
            $('#twitchConnectButton').val('connect');
            $('#stateText').text('Disconnected from Twitch');
            setLiveDot('twitchDot', false);
            return;
        }
        const channel = ($('#twitchInput').val() || '').trim().replace(/^#/, '');
        if (channel) {
            try { localStorage.setItem('saved_twitch_channel', channel); } catch (e) {}
            window.connection.setTwitchChannel(channel);
        }
    });
    $('#twitchInput').on('keyup', (e) => { if (e.key === 'Enter') $('#twitchConnectButton').click(); });

    // Initial live dots
    setLiveDot('tiktokDot', false);
    setLiveDot('kickDot', false);
    setLiveDot('twitchDot', false);

    // --- OBS Overlay Settings & Refresh ---
    socket.on('overlaySettingsUpdated', (newSettings) => {
        if (typeof window.applyDynamicOverlaySettings === 'function') {
            window.applyDynamicOverlaySettings(newSettings);
        }
    });

    socket.on('refreshOverlay', () => {
        if (isObsOverlayPage()) {
            window.location.reload();
        }
    });

    // --- TikTok Events ---
    socket.on('tiktokConnected', (state) => {
        if (tiktokConnectTimeout) {
            clearTimeout(tiktokConnectTimeout);
            tiktokConnectTimeout = null;
        }
        tiktokConnected = true;
        $('#tiktokFilters').css('display', 'flex');
        setLiveDot('tiktokDot', true);
        $('#connectButton').val('disconnect');

        viewerCount = 0;
        likeCount = 0;
        diamondsCount = 0;

        if (state) {
            const vCount = extractViewerCount(state);
            if (vCount > -1) viewerCount = vCount;
            const directLikes = parseInt(
                state.roomInfo?.like_count ??
                state.roomInfo?.likeCount ??
                state.totalLikeCount ??
                state.likeCount ??
                state.like_count ??
                0,
                10
            );
            if (!Number.isNaN(directLikes) && directLikes > 0) {
                likeCount = directLikes;
            }
        }
        updateRoomStats();
    });

    socket.on('tiktokDisconnected', (reason) => {
        if (tiktokConnectTimeout) {
            clearTimeout(tiktokConnectTimeout);
            tiktokConnectTimeout = null;
        }
        tiktokConnected = false;
        $('#tiktokFilters').hide();
        setLiveDot('tiktokDot', false);
        $('#connectButton').val('connect');

        const displayReason = (typeof reason === 'string' && (reason.includes('not live') || reason.includes('offline') || reason.includes('not found')))
            ? 'User is not currently live. Please try a different username.'
            : (reason || 'Disconnected from TikTok');
        $('#stateText').text(displayReason);

        // Single non-overlapping retry timer for OBS overlay
        if (window.settings.username && !tiktokReconnectTimer) {
            tiktokReconnectTimer = setTimeout(() => {
                tiktokReconnectTimer = null;
                connect();
            }, 30000);
        }
    });

    socket.on('chat', (msg) => {
        if (!msg || isBotMessage(msg.uniqueId)) return;
        const spamCheck = typeof window.checkOverlaySpam === 'function'
            ? window.checkOverlaySpam('tiktok', msg.uniqueId || msg.nickname || '', msg.comment || '', {
                isPrivileged: Boolean(msg.isModerator || msg.userDetails?.isModerator)
            })
            : { blocked: false, fingerprint: '' };
        if (spamCheck.blocked) return;
        const spamAttr = spamCheck.fingerprint ? ` data-spam-fp="${escapeHtml(spamCheck.fingerprint)}"` : '';
        const pic = sanitizeUrl(msg.profilePictureUrl);
        const avatarHtml = shouldRenderChatAvatars() && pic ? `<img class="miniprofilepicture" src="${pic}">` : '';
        const displayUser = escapeHtml(msg.nickname || msg.uniqueId || 'Viewer');
        const userColor = stringToColor(msg.uniqueId || msg.nickname || '');
        const renderedComment = typeof window.renderTikTokMessageWithEmotes === 'function'
            ? window.renderTikTokMessageWithEmotes(msg.comment || '')
            : linkify(escapeHtml(msg.comment || ''));
        appendChatMessage(
            `<div class="tiktok-message chat-msg"${spamAttr}>
                ${PLATFORM_SVG.tiktok}
                ${avatarHtml}
                <b class="chat-username" style="color: ${userColor}">${displayUser}:</b><span class="message-text chat-message-text">${renderedComment}</span>
            </div>`,
            'TikTok chat: message received'
        );
    });

    socket.on('roomUser', (msg) => {
        const vCount = extractViewerCount(msg);
        if (vCount > -1) {
            viewerCount = vCount;
            updateRoomStats();
        }
    });

    socket.on('like', (data) => {
        if (!data) return;
        if (typeof data.totalLikeCount === 'number') likeCount = Math.max(likeCount, data.totalLikeCount);
        else if (typeof data.likeCount === 'number') likeCount += data.likeCount;
        else if (typeof data.count === 'number') likeCount += data.count;
        updateRoomStats();
        handleTikTokEventLive(ENUM_TYPE_ACTION.LIKE, data);
    });

    socket.on('gift', (data) => {
        if (!data) return;
        const dc = parseInt(data.diamondCount, 10);
        if (!Number.isNaN(dc)) {
            diamondsCount += dc;
            updateRoomStats();
        }
        handleTikTokEventLive(ENUM_TYPE_ACTION.GIFT, data);
    });

    socket.on('social', (data) => handleTikTokEventLive(ENUM_TYPE_ACTION.SHARE_FOLLOW, data));

    socket.on('member', (data) => {
        if (!data) return;
        const pic = sanitizeUrl(data.profilePictureUrl);
        const avatarHtml = shouldRenderChatAvatars() && pic ? `<img class="miniprofilepicture" src="${pic}">` : '';
        const displayUser = escapeHtml(data.nickname || data.uniqueId || 'Viewer');
        const userColor = stringToColor(data.uniqueId || data.nickname || '');
        appendChatMessage(
            `<div class="tiktok-message join-msg">
                ${PLATFORM_SVG.tiktok}
                ${avatarHtml}
                <b class="chat-username" style="color: ${userColor}">${displayUser}:</b><span class="chat-message-text" style="color: #4ade80;">🚪 joined the chat</span>
            </div>`
        );
    });

    // --- Kick Events ---
    socket.on('kickConnected', (data) => {
        const slug = (data?.channelSlug || '').toLowerCase();
        if (slug) window.currentKickChannel = slug;
        $('#stateText').text('Connected to Kick!');
        $('#kickConnectButton').val('disconnect');
        $('#kickPlayerButton').show();
        kickChatReady = true;
        setLiveDot('kickDot', true);
        if (slug) {
            fetchKickSubBadges(slug);
            if (typeof window.loadKickThirdPartyEmotes === 'function') {
                window.loadKickThirdPartyEmotes(slug);
            }
        }
    });

    socket.on('kickDisconnected', (reason) => {
        $('#stateText').text(reason || 'Disconnected from Kick');
        setLiveDot('kickDot', false);
        kickChatReady = false;
        $('#kickConnectButton').val('connect');
        $('#kickPlayerButton').hide();
        if (isKickPlayerShowing) toggleKickPlayer();
        window.currentKickChannel = null;
        if (typeof window.clearKickThirdPartyEmotes === 'function') {
            window.clearKickThirdPartyEmotes();
        }
    });

    socket.on('kickChat', (msg) => {
        if (!kickChatReady || !msg) return;
        if (!msg.channelSlug || msg.channelSlug.toLowerCase() !== (window.currentKickChannel || '').toLowerCase()) return;
        if (isBotMessage(msg.sender?.username) || isBotMessage(msg.sender?.slug)) return;

        const kickBadgesList = Array.isArray(msg.sender?.badges || msg.badges) ? (msg.sender?.badges || msg.badges) : [];
        const isKickPrivileged = kickBadgesList.some((b) => {
            const t = String(b?.type || b?.text || '').toLowerCase();
            return t === 'broadcaster' || t === 'moderator' || t === 'staff' || t === 'owner';
        });
        const spamCheck = typeof window.checkOverlaySpam === 'function'
            ? window.checkOverlaySpam('kick', msg.sender?.username || msg.sender?.slug || '', msg.content || '', {
                isPrivileged: isKickPrivileged
            })
            : { blocked: false, fingerprint: '' };
        if (spamCheck.blocked) return;
        const spamAttr = spamCheck.fingerprint ? ` data-spam-fp="${escapeHtml(spamCheck.fingerprint)}"` : '';

        const rawUsername = msg.sender?.username || 'Unknown';
        const safeUsername = escapeHtml(rawUsername);
        const safeLowerUser = rawUsername.toLowerCase().replace(/[^a-z0-9_-]/g, '');
        const msgId = String(msg.messageId || msg.id || Date.now());
        const safeMsgId = escapeHtml(msgId);
        const rawPic = msg.sender?.profile_picture || msg.sender?.profilePic || msg.sender?.profile_picture_url || INLINE_KICK_FALLBACK_SVG;
        const safePic = sanitizeUrl(rawPic, INLINE_KICK_FALLBACK_SVG);
        const avatarHtml = shouldRenderChatAvatars()
            ? `<img class="miniprofilepicture kick-avatar-img" src="${safePic}" onerror="this.onerror=null;this.src=window.INLINE_KICK_FALLBACK_SVG;" data-username="${safeUsername}">`
            : '';
        const color = ensureReadableColor(msg.sender?.color, stringToColor(rawUsername));
        const badgeHtml = renderKickBadges(msg.sender?.badges || msg.badges);
        const messageHtml = renderKickMessage(msg.content);
        const replyHtml = msg.reply ? renderReplyHeaderHtml(msg.reply.username, msg.reply.content) : '';
        if (typeof window.recordUserChatMessage === 'function') {
            window.recordUserChatMessage('kick', rawUsername, msg.content);
        }

        appendChatMessage(
            `<div class="kick-message kick-user-${safeLowerUser}${replyHtml ? ' is-reply-msg' : ''}" id="kick-msg-${safeMsgId}"${spamAttr}>
                ${replyHtml}
                ${PLATFORM_SVG.kick}
                ${avatarHtml}
                ${badgeHtml}
                <b class="kick-user-trigger chat-username" style="color:${color} !important; cursor: pointer;"
                   data-user-id="${escapeHtml(msg.sender?.id || '')}"
                   data-msg-id="${safeMsgId}"
                   data-username="${safeUsername}"
                   data-user-color="${escapeHtml(color)}"
                   data-profile-pic="${safePic}">${safeUsername}:</b>
                <span class="chat-message-text">${messageHtml}</span>
            </div>`,
            'Kick chat: message received'
        );
    });

    socket.on('kickGift', (gift) => {
        if (!kickChatReady || !gift || gift.channelSlug?.toLowerCase() !== (window.currentKickChannel || '').toLowerCase()) return;
        const rawUser = gift.sender?.username || 'Viewer';
        const safeUser = escapeHtml(rawUser);
        const safePic = sanitizeUrl(gift.sender?.profile_picture, INLINE_KICK_FALLBACK_SVG);
        const avatarHtml = shouldRenderChatAvatars()
            ? `<img class="miniprofilepicture kick-avatar-img" src="${safePic}" onerror="this.onerror=null;this.src=window.INLINE_KICK_FALLBACK_SVG;" data-username="${safeUser}">`
            : '';
        const color = ensureReadableColor(gift.sender?.color, stringToColor(rawUser));
        appendChatMessage(
            `<div class="kick-gift">
                ${PLATFORM_SVG.kick}
                ${avatarHtml}
                <span class="gift-icon">🎁</span>
                <b style="color:${color} !important">${safeUser}</b>
                <span>sent ${escapeHtml(gift.gift?.count || 1)}x ${escapeHtml(gift.gift?.name || 'Gift')}</span>
            </div>`,
            'Kick: gift received'
        );
    });

    socket.on('kickSubscription', (sub) => {
        if (!kickChatReady || !sub || sub.channelSlug?.toLowerCase() !== (window.currentKickChannel || '').toLowerCase()) return;
        const rawUser = sub.sender?.username || 'Viewer';
        const safeUser = escapeHtml(rawUser);
        const safePic = sanitizeUrl(sub.sender?.profile_picture, INLINE_KICK_FALLBACK_SVG);
        const avatarHtml = shouldRenderChatAvatars()
            ? `<img class="miniprofilepicture kick-avatar-img" src="${safePic}" onerror="this.onerror=null;this.src=window.INLINE_KICK_FALLBACK_SVG;" data-username="${safeUser}">`
            : '';
        const color = ensureReadableColor(sub.sender?.color, stringToColor(rawUser));
        const months = parseInt(sub.subscription?.months, 10) || 1;
        const subMsg = sub.subscription?.message ? `<span class="sub-message">"${escapeHtml(sub.subscription.message)}"</span>` : '';
        appendChatMessage(
            `<div class="kick-subscription">
                ${PLATFORM_SVG.kick}
                ${avatarHtml}
                <span class="sub-icon">💜</span>
                <b style="color:${color} !important">${safeUser}</b>
                <span>subscribed for ${months} month${months > 1 ? 's' : ''}</span>
                ${subMsg}
            </div>`,
            'Kick: new subscriber'
        );
    });

    socket.on('kickGiftedSubscriptions', (payload) => {
        if (!kickChatReady || !payload || payload.channelSlug?.toLowerCase() !== (window.currentKickChannel || '').toLowerCase()) return;
        const gifter = escapeHtml(payload.data?.gifter_username || 'Someone');
        const recipients = Array.isArray(payload.data?.gifted_usernames) ? payload.data.gifted_usernames.length : 1;
        appendChatMessage(
            `<div class="kick-gifted-sub">
                ${PLATFORM_SVG.kick}
                <span class="kick-gifted-sub-icon">🎁</span>
                <div class="kick-gifted-sub-column">
                    <span><b>${gifter}</b> gifted ${recipients} sub${recipients === 1 ? '' : 's'}!</span>
                </div>
            </div>`,
            'Kick: gifted subscriptions'
        );
    });

    socket.on('kickFollow', (follow) => {
        if (!kickChatReady || !follow || follow.channelSlug?.toLowerCase() !== (window.currentKickChannel || '').toLowerCase()) return;
        const rawUser = follow.sender?.username || 'Viewer';
        const safeUser = escapeHtml(rawUser);
        const safePic = sanitizeUrl(follow.sender?.profile_picture, INLINE_KICK_FALLBACK_SVG);
        const avatarHtml = shouldRenderChatAvatars()
            ? `<img class="miniprofilepicture kick-avatar-img" src="${safePic}" onerror="this.onerror=null;this.src=window.INLINE_KICK_FALLBACK_SVG;" data-username="${safeUser}">`
            : '';
        const color = ensureReadableColor(follow.sender?.color, stringToColor(rawUser));
        appendChatMessage(
            `<div class="kick-follow">
                ${PLATFORM_SVG.kick}
                ${avatarHtml}
                <span class="follow-icon">👋</span>
                <b style="color:${color} !important">${safeUser}</b>
                <span>followed the channel</span>
            </div>`,
            'Kick: new follower'
        );
    });

    socket.on('kickStreamStart', (event) => {
        if (!kickChatReady || event?.channelSlug?.toLowerCase() !== (window.currentKickChannel || '').toLowerCase()) return;
        setLiveDot('kickDot', true);
        appendChatMessage('<div class="kick-stream-event"><span class="stream-icon">🔴</span><span class="stream-text">Stream started</span></div>', 'Kick: stream started');
    });

    socket.on('kickStreamEnd', (event) => {
        if (!kickChatReady || event?.channelSlug?.toLowerCase() !== (window.currentKickChannel || '').toLowerCase()) return;
        setLiveDot('kickDot', false);
        appendChatMessage('<div class="kick-stream-event"><span class="stream-icon">⚫</span><span class="stream-text">Stream ended</span></div>', 'Kick: stream ended');
    });

    socket.on('updateKickAvatar', (data) => {
        if (!shouldRenderChatAvatars() || !data?.username || !data?.url) return;
        const safeUrl = sanitizeUrl(data.url);
        if (!safeUrl) return;
        try {
            const imgs = document.querySelectorAll(`.kick-avatar-img[data-username="${CSS.escape(data.username)}"]`);
            imgs.forEach((img) => { img.src = data.url; });
        } catch (e) {}
    });

    socket.on('kickMessageDeleted', (data) => {
        if (!data?.messageId) return;
        const el = document.getElementById(`kick-msg-${data.messageId}`);
        if (el) {
            if ($('.chatcontainer').length > 0) {
                $(el).find('span').css({ 'text-decoration': 'line-through', opacity: '0.5' });
            } else {
                $(el).remove();
            }
        }
        if ($('.chatcontainer').length > 0 && data.username) {
            showNotification(`Kick message deleted from ${data.username}`, 'info');
        }
    });

    socket.on('kickTimeout', (data) => {
        const cls = (data?.username || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!cls) return;
        $(`.chatcontainer .kick-user-${cls} span`).css({ 'text-decoration': 'line-through', opacity: '0.5' });
        $(`.eventcontainer .kick-user-${cls}`).remove();
        if ($('.chatcontainer').length > 0) showNotification(`${data.username} timed out on Kick for ${data.duration}s`, 'warning');
    });

    socket.on('kickBan', (data) => {
        const cls = (data?.username || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!cls) return;
        $(`.chatcontainer .kick-user-${cls} span`).css({ 'text-decoration': 'line-through', opacity: '0.5' });
        $(`.eventcontainer .kick-user-${cls}`).remove();
        if ($('.chatcontainer').length > 0) showNotification(`${data.username} was banned on Kick`, 'error');
    });

    // --- Twitch Events ---
    socket.on('twitchConnected', (data) => {
        window.currentTwitchRoomId = data.roomId;
        window.currentTwitchChannelName = data.channelName;
        $('#stateText').text('Connected to Twitch!');
        $('#twitchConnectButton').val('disconnect');
        $('#twitchPlayerButton, #twitchClipButton').show();
        $('#chatInputContainer').css('display', 'flex');
        setLiveDot('twitchDot', true);

        if (typeof window.checkTwitchAuthStatus === 'function') window.checkTwitchAuthStatus();

        if (typeof window.loadTwitchThirdPartyEmotes === 'function') {
            window.loadTwitchThirdPartyEmotes(data.channelName, data.roomId);
        }

        if (data.roomId && data.roomId !== 'null' && data.roomId !== 'undefined') {
            if (typeof window.loadEmotes === 'function') window.loadEmotes(data.roomId);
            window.fetchTwitchBadges(data.roomId);
            if (typeof window.startPinnedMessagePolling === 'function') {
                window.startPinnedMessagePolling(data.roomId);
            }
        }
        startAdTracker();
    });

    socket.on('twitchDisconnected', () => {
        setLiveDot('twitchDot', false);
        $('#twitchConnectButton').val('connect');
        $('#chatInputContainer, #twitchClipButton, #twitchPlayerButton, #twitchAuthButton').hide();
        if (isTwitchPlayerShowing) toggleTwitchPlayer();

        stopAdTracker();
        if (typeof window.stopPinnedMessagePolling === 'function') {
            window.stopPinnedMessagePolling();
        }
        if (typeof window.clearTwitchThirdPartyEmotes === 'function') {
            window.clearTwitchThirdPartyEmotes();
        }
        window.currentTwitchChannelName = null;
        window.currentTwitchRoomId = null;
    });

    socket.on('updateTwitchAvatar', (data) => {
        if (!shouldRenderChatAvatars() || !data?.username || !data?.url) return;
        const safeUrl = sanitizeUrl(data.url);
        if (!safeUrl) return;
        try {
            const target = data.username.toLowerCase();
            const imgs = document.querySelectorAll(`.twitch-avatar-img[data-username-lower="${CSS.escape(target)}"]`);
            imgs.forEach((img) => { img.src = data.url; });
        } catch (e) {}
    });

    socket.on('twitchChat', (data) => {
        if (!data) return;
        const tags = data.tags || {};
        const displayName = tags['display-name'] || data.username || 'unknown';
        const rawUsername = data.username || tags.username || displayName;
        if (isBotMessage(rawUsername) || isBotMessage(displayName)) return;

        setLiveDot('twitchDot', true);

        if (!window.currentTwitchRoomId && tags['room-id']) {
            window.currentTwitchRoomId = tags['room-id'];
            startAdTracker();
            window.fetchTwitchBadges(window.currentTwitchRoomId);
            if (typeof window.loadTwitchThirdPartyEmotes === 'function') {
                window.loadTwitchThirdPartyEmotes(window.currentTwitchChannelName || data.channel, window.currentTwitchRoomId);
            }
        }

        const color = ensureReadableColor(tags.color, '#9146FF');

        let badgeImgs = '';
        if (tags.badges && typeof tags.badges === 'object') {
            for (const [badgeId, version] of Object.entries(tags.badges)) {
                const badgeUrl = getTwitchBadgeUrl(badgeId, version) || DEFAULT_TWITCH_BADGES.subscriber;
                const safeBadgeId = escapeHtml(badgeId);
                badgeImgs += `<img src="${sanitizeUrl(badgeUrl)}" class="twitch-badge-icon" alt="${safeBadgeId}" title="${safeBadgeId}" onerror="this.style.display='none'">`;
            }
        }
        const badgeHtml = badgeImgs ? `<span class="chat-badges">${badgeImgs}</span>` : '';

        const safePic = sanitizeUrl(data.profilePic);
        const safeLowerUser = rawUsername.toLowerCase().replace(/[^a-z0-9_-]/g, '');
        const profilePicHtml = (shouldRenderChatAvatars() && safePic)
            ? `<img src="${safePic}" class="miniprofilepicture twitch-avatar-img" data-username="${escapeHtml(rawUsername)}" data-username-lower="${escapeHtml(rawUsername.toLowerCase())}" style="border: 2px solid #9146FF !important;">`
            : '';

        const replyParentUser = tags['reply-parent-display-name'] || tags['reply-parent-user-login'] || '';
        const replyParentBody = unescapeIrcTagValue(tags['reply-parent-msg-body'] || '');
        const replyHtml = replyParentUser ? renderReplyHeaderHtml(replyParentUser, replyParentBody) : '';

        // Strip Twitch's auto-prepended leading "@replyParent " when a reply banner is already shown
        let displayMessage = data.message || '';
        let adjustedEmotes = tags.emotes;
        if (replyParentUser && displayMessage) {
            const mentionPrefixRegex = new RegExp(`^@${replyParentUser.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+`, 'i');
            const loginPrefixRegex = tags['reply-parent-user-login']
                ? new RegExp(`^@${String(tags['reply-parent-user-login']).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+`, 'i')
                : null;
            const prefixMatch = displayMessage.match(mentionPrefixRegex) || (loginPrefixRegex && displayMessage.match(loginPrefixRegex));
            if (prefixMatch && prefixMatch[0].length < displayMessage.length) {
                const shift = prefixMatch[0].length;
                displayMessage = displayMessage.slice(shift);
                if (adjustedEmotes && typeof adjustedEmotes === 'object') {
                    const shifted = {};
                    for (const [id, positions] of Object.entries(adjustedEmotes)) {
                        if (!Array.isArray(positions)) continue;
                        const nextPos = positions
                            .map((pos) => {
                                const [s, e] = String(pos).split('-').map(n => parseInt(n, 10));
                                return (s >= shift && e >= shift) ? `${s - shift}-${e - shift}` : null;
                            })
                            .filter(Boolean);
                        if (nextPos.length) shifted[id] = nextPos;
                    }
                    adjustedEmotes = shifted;
                }
            }
        }

        const parsedMessage = parseTwitchEmotes(displayMessage, adjustedEmotes);
        if (typeof window.recordUserChatMessage === 'function') {
            window.recordUserChatMessage('twitch', rawUsername, displayMessage);
        }
        const safeUserId = escapeHtml(tags['user-id'] || '');
        const safeRoomId = escapeHtml(tags['room-id'] || window.currentTwitchRoomId || '');
        const safeMsgId = escapeHtml(tags.id || '');
        const safeDisplayName = escapeHtml(displayName);
        const safeRawLogin = escapeHtml(rawUsername);
        const subMonths = escapeHtml(tags['badge-info']?.subscriber || '');

        const isFirstMsg = tags['first-msg'] === true || tags['first-msg'] === '1';
        const isHighlighted = tags['msg-id'] === 'highlighted-message';
        const isActionMsg = tags['message-type'] === 'action';
        const bitsAmount = parseInt(tags.bits, 10) || 0;
        const isTwitchPrivileged = Boolean(tags.mod || tags.badges?.broadcaster || tags.badges?.moderator || tags.badges?.staff);

        const spamCheck = typeof window.checkOverlaySpam === 'function'
            ? window.checkOverlaySpam('twitch', rawUsername, displayMessage, {
                isPrivileged: isTwitchPrivileged,
                isPaid: bitsAmount > 0
            })
            : { blocked: false, fingerprint: '' };
        if (spamCheck.blocked) return;
        const spamAttr = spamCheck.fingerprint ? ` data-spam-fp="${escapeHtml(spamCheck.fingerprint)}"` : '';

        const specialTags = [];
        if (isFirstMsg) specialTags.push('<span class="chat-event-tag chat-tag-first">✨ First-Time Chatter</span>');
        if (isHighlighted) specialTags.push('<span class="chat-event-tag chat-tag-highlight">⚡ Highlighted</span>');
        if (bitsAmount > 0) specialTags.push(`<span class="chat-event-tag chat-tag-cheer">💎 ${bitsAmount.toLocaleString()} Bits</span>`);
        const specialTagsHtml = specialTags.length ? `<div class="chat-event-tags-row">${specialTags.join('')}</div>` : '';

        const extraClasses = [
            replyHtml ? 'is-reply-msg' : '',
            isFirstMsg ? 'is-first-msg' : '',
            isHighlighted ? 'is-highlighted-msg' : '',
            bitsAmount > 0 ? 'is-cheer-msg' : '',
            isActionMsg ? 'is-action-msg' : ''
        ].filter(Boolean).join(' ');

        const actionTextStyle = isActionMsg ? ` style="color: ${color} !important; font-style: italic;"` : '';
        const nameSuffix = isActionMsg ? '' : ':';

        appendChatMessage(
            `<div class="twitch-message twitch-user-${safeUserId} twitch-username-${safeLowerUser}${extraClasses ? ' ' + extraClasses : ''}" id="twitch-msg-${safeMsgId}"${spamAttr}>
                ${specialTagsHtml}
                ${replyHtml}
                ${PLATFORM_SVG.twitch}
                ${profilePicHtml}
                ${badgeHtml}<b class="twitch-user-trigger chat-username" style="color: ${color}; cursor: pointer;"
                   data-user-id="${safeUserId}"
                   data-room-id="${safeRoomId}"
                   data-msg-id="${safeMsgId}"
                   data-display-name="${safeDisplayName}"
                   data-user-login="${safeRawLogin}"
                   data-user-color="${escapeHtml(color)}"
                   data-is-vip="${tags.badges?.vip ? '1' : '0'}"
                   data-sub-months="${subMonths}"
                   data-profile-pic="${safePic}">${safeDisplayName}${nameSuffix}</b>
                <span class="chat-message-text"${actionTextStyle}>${parsedMessage}</span>
            </div>`
        );
    });

    socket.on('twitchMessageDeleted', (data) => {
        if (!data?.messageId) return;
        const el = document.getElementById(`twitch-msg-${data.messageId}`);
        if (el) {
            if ($('.chatcontainer').length > 0) {
                $(el).find('span').css({ 'text-decoration': 'line-through', opacity: '0.5' });
            } else {
                $(el).remove();
            }
        }
        if ($('.chatcontainer').length > 0 && data.username) {
            showNotification(`Message deleted from ${data.username}`, 'info');
        }
    });

    socket.on('twitchTimeout', (data) => {
        const cls = (data?.username || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!cls) return;
        $(`.chatcontainer .twitch-username-${cls} span`).css({ 'text-decoration': 'line-through', opacity: '0.5' });
        $(`.eventcontainer .twitch-username-${cls}`).remove();
        if ($('.chatcontainer').length > 0) showNotification(`${data.username} timed out for ${data.duration}s`, 'warning');
    });

    socket.on('twitchBan', (data) => {
        const cls = (data?.username || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
        if (!cls) return;
        $(`.chatcontainer .twitch-username-${cls} span`).css({ 'text-decoration': 'line-through', opacity: '0.5' });
        $(`.eventcontainer .twitch-username-${cls}`).remove();
        if ($('.chatcontainer').length > 0) showNotification(`${data.username} was banned`, 'error');
    });

    socket.on('twitchClearChat', () => {
        $('.twitch-message').remove();
        showNotification('Chat cleared by moderator', 'info');
    });

    // --- Auto-connect from OBS query params ---
    if (window.settings.username) {
        connect();
    }
    if (window.settings.kick) {
        connectKickChannel(window.settings.kick);
    }
    if (window.settings.twitch) {
        const twitchChannel = window.settings.twitch.trim().replace(/^#/, '');
        if (twitchChannel) {
            try { localStorage.setItem('saved_twitch_channel', twitchChannel); } catch (e) {}
            window.connection.setTwitchChannel(twitchChannel);
            $('#stateText').text('Connecting to Twitch...');
        }
    }
}
window.initPlatformListeners = initPlatformListeners;

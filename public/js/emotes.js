/* ==========================================================================
   Third-Party Emote Engine: 7TV, BetterTTV (BTTV), FrankerFaceZ (FFZ) & Kick
   O(1) per-token lookup with 7TV/FFZ zero-width emote stacking for Chat & OBS
   ========================================================================== */

const globalThirdPartyEmotes = new Map(); // name -> { name, url, provider, zeroWidth }
const twitchChannelThirdPartyEmotes = new Map();
const kickChannelThirdPartyEmotes = new Map();

const GLOBAL_EMOTE_PROVIDER_URLS = {
    '7tv': 'https://7tv.app/emotes',
    bttv: 'https://betterttv.com/emotes/global',
    ffz: 'https://www.frankerfacez.com/emoticons/'
};

let globalThirdPartyLoaded = false;
let loadedTwitchChannelKey = '';
let loadedKickChannelKey = '';
let twitchProviderState = { channel: '', providers: {} };
let kickProviderState = { slug: '', providers: {} };

function indexEmotesIntoMap(targetMap, emotesArray) {
    targetMap.clear();
    if (!Array.isArray(emotesArray)) return;
    for (const em of emotesArray) {
        if (em && em.name && em.url) {
            targetMap.set(em.name, {
                name: String(em.name),
                url: String(em.url),
                provider: String(em.provider || '7tv'),
                zeroWidth: !!em.zeroWidth
            });
        }
    }
}

function notifyEmotePickerRefresh() {
    if (typeof window.renderEnabledEmoteProvidersBar === 'function') {
        try { window.renderEnabledEmoteProvidersBar(); } catch (e) {}
    }
    if (typeof window.refreshThirdPartyEmotePicker === 'function') {
        try { window.refreshThirdPartyEmotePicker(); } catch (e) {}
    }
}

function loadGlobalThirdPartyEmotes() {
    if (globalThirdPartyLoaded) return Promise.resolve();
    globalThirdPartyLoaded = true;

    return fetch('/api/emotes/global')
        .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((data) => {
            indexEmotesIntoMap(globalThirdPartyEmotes, data?.emotes || []);
            notifyEmotePickerRefresh();
        })
        .catch(() => {
            globalThirdPartyLoaded = false;
        });
}
window.loadGlobalThirdPartyEmotes = loadGlobalThirdPartyEmotes;

function loadTwitchThirdPartyEmotes(channelName, roomId) {
    const cleanChan = String(channelName || '').trim().replace(/^#/, '').toLowerCase();
    const cleanRoom = roomId && roomId !== 'null' && roomId !== 'undefined' ? String(roomId).trim() : '';
    const key = `${cleanChan}:${cleanRoom}`;
    if (!cleanChan && !cleanRoom) return Promise.resolve();
    if (key === loadedTwitchChannelKey && twitchChannelThirdPartyEmotes.size > 0) return Promise.resolve();
    loadedTwitchChannelKey = key;

    const target = encodeURIComponent(cleanChan || cleanRoom);
    const qs = cleanRoom ? `?roomId=${encodeURIComponent(cleanRoom)}` : '';

    return fetch(`/api/emotes/twitch/${target}${qs}`)
        .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((data) => {
            if (loadedTwitchChannelKey !== key) return;
            indexEmotesIntoMap(twitchChannelThirdPartyEmotes, data?.emotes || []);
            twitchProviderState = {
                channel: data?.channel || cleanChan || '',
                providers: (data?.providers && typeof data.providers === 'object') ? data.providers : {}
            };
            notifyEmotePickerRefresh();
        })
        .catch(() => {});
}
window.loadTwitchThirdPartyEmotes = loadTwitchThirdPartyEmotes;

function clearTwitchThirdPartyEmotes() {
    loadedTwitchChannelKey = '';
    twitchChannelThirdPartyEmotes.clear();
    twitchProviderState = { channel: '', providers: {} };
    notifyEmotePickerRefresh();
}
window.clearTwitchThirdPartyEmotes = clearTwitchThirdPartyEmotes;

function loadKickThirdPartyEmotes(channelSlug) {
    const cleanSlug = String(channelSlug || '').trim().toLowerCase();
    if (!cleanSlug) return Promise.resolve();
    if (cleanSlug === loadedKickChannelKey && kickChannelThirdPartyEmotes.size > 0) return Promise.resolve();
    loadedKickChannelKey = cleanSlug;

    return fetch(`/api/emotes/kick/${encodeURIComponent(cleanSlug)}`)
        .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then((data) => {
            if (loadedKickChannelKey !== cleanSlug) return;
            indexEmotesIntoMap(kickChannelThirdPartyEmotes, data?.emotes || []);
            kickProviderState = {
                slug: data?.slug || cleanSlug,
                providers: (data?.providers && typeof data.providers === 'object') ? data.providers : {}
            };
            notifyEmotePickerRefresh();
        })
        .catch(() => {});
}
window.loadKickThirdPartyEmotes = loadKickThirdPartyEmotes;

function clearKickThirdPartyEmotes() {
    loadedKickChannelKey = '';
    kickChannelThirdPartyEmotes.clear();
    kickProviderState = { slug: '', providers: {} };
    notifyEmotePickerRefresh();
}
window.clearKickThirdPartyEmotes = clearKickThirdPartyEmotes;

function getEmoteProviderLinks() {
    const twP = twitchProviderState.providers || {};
    const kkP = kickProviderState.providers || {};
    const twChan = twitchProviderState.channel || '';
    const kkChan = kickProviderState.slug || '';

    const globalCounts = { '7tv': 0, bttv: 0, ffz: 0 };
    for (const em of globalThirdPartyEmotes.values()) {
        if (em.provider && Object.prototype.hasOwnProperty.call(globalCounts, em.provider)) {
            globalCounts[em.provider]++;
        }
    }

    const enabledBarItems = [];
    const seenUrls = new Set();

    const addBarItem = (provider, label, platform, channel, meta) => {
        if (!meta || !meta.enabled || !meta.count || !meta.url) return;
        if (seenUrls.has(meta.url)) return;
        seenUrls.add(meta.url);
        enabledBarItems.push({
            provider,
            label,
            platform,
            channel,
            count: meta.count,
            url: meta.url
        });
    };

    addBarItem('7tv', '7TV', 'twitch', twChan, twP['7tv']);
    addBarItem('bttv', 'BTTV', 'twitch', twChan, twP.bttv);
    addBarItem('ffz', 'FFZ', 'twitch', twChan, twP.ffz);
    addBarItem('7tv', '7TV', 'kick', kkChan, kkP['7tv']);
    addBarItem('kick', 'Kick', 'kick', kkChan, kkP.kick);

    // Flag if both Twitch and Kick have separate 7TV sets enabled so the UI can distinguish them
    const stvCount = enabledBarItems.filter(i => i.provider === '7tv').length;
    if (stvCount > 1) {
        for (const item of enabledBarItems) {
            if (item.provider === '7tv') item.showPlatformDot = true;
        }
    }

    const stvSource = (twP['7tv'] && twP['7tv'].enabled)
        ? { meta: twP['7tv'], channel: twChan }
        : ((kkP['7tv'] && kkP['7tv'].enabled) ? { meta: kkP['7tv'], channel: kkChan } : { meta: twP['7tv'] || null, channel: twChan });

    const buildPickerLink = (id, label, meta, channel) => {
        const isChannelEnabled = Boolean(meta && meta.enabled && meta.count > 0);
        const url = (isChannelEnabled && meta.url)
            ? meta.url
            : GLOBAL_EMOTE_PROVIDER_URLS[id];
        return {
            provider: id,
            label,
            enabled: isChannelEnabled,
            channelCount: isChannelEnabled ? meta.count : 0,
            globalCount: globalCounts[id] || 0,
            channel: isChannelEnabled ? channel : '',
            isChannelPage: isChannelEnabled && Boolean(meta && meta.url),
            url
        };
    };

    const pickerLinks = {
        '7tv': buildPickerLink('7tv', '7TV', stvSource.meta, stvSource.channel),
        bttv: buildPickerLink('bttv', 'BTTV', twP.bttv, twChan),
        ffz: buildPickerLink('ffz', 'FFZ', twP.ffz, twChan)
    };

    return { enabledBarItems, pickerLinks };
}
window.getEmoteProviderLinks = getEmoteProviderLinks;

function getThirdPartyEmotesForPicker() {
    const merged = new Map();
    for (const [k, v] of globalThirdPartyEmotes.entries()) {
        merged.set(k, { ...v, scope: 'global' });
    }
    for (const [k, v] of twitchChannelThirdPartyEmotes.entries()) {
        merged.set(k, { ...v, scope: 'channel' });
    }
    return Array.from(merged.values());
}
window.getThirdPartyEmotesForPicker = getThirdPartyEmotesForPicker;

function buildEmoteImgHtml(em, extraClass = '') {
    const safeUrl = sanitizeUrl(em.url);
    const safeName = escapeHtml(em.name || 'emote');
    if (!safeUrl) return safeName;
    const providerTag = em.provider ? ` (${em.provider.toUpperCase()})` : '';
    const cls = extraClass ? `emote-img chat-emote ${extraClass}` : 'emote-img chat-emote';
    return `<img src="${safeUrl}" class="${cls}" alt="${safeName}" title="${safeName}${escapeHtml(providerTag)}" loading="lazy" decoding="async" onerror="this.replaceWith(document.createTextNode(this.alt))">`;
}

function tokenizeTextWithLookup(rawText, lookupFn, outTokens) {
    if (!rawText) return;
    const parts = String(rawText).split(/(\s+)/);
    for (const part of parts) {
        if (!part) continue;
        if (/^\s+$/.test(part)) {
            outTokens.push({ type: 'space', text: part });
            continue;
        }
        // Never replace URLs with emotes
        if (!/^https?:\/\//i.test(part)) {
            const found = lookupFn(part);
            if (found) {
                outTokens.push({
                    type: 'emote',
                    name: found.name,
                    url: found.url,
                    provider: found.provider,
                    zeroWidth: !!found.zeroWidth,
                    overlays: []
                });
                continue;
            }
        }
        outTokens.push({ type: 'text', text: part });
    }
}

/**
 * Collapses 7TV/FFZ zero-width emotes onto the immediately preceding emote (skipping whitespace),
 * then renders all tokens safely with HTML escaping & URL linkification.
 */
function renderEmoteTokenStream(tokens) {
    const collapsed = [];

    for (const tok of tokens) {
        if (tok.type === 'emote' && tok.zeroWidth) {
            // Find the previous non-space token
            let prevIdx = collapsed.length - 1;
            while (prevIdx >= 0 && collapsed[prevIdx].type === 'space') {
                prevIdx--;
            }
            if (prevIdx >= 0 && collapsed[prevIdx].type === 'emote') {
                // Attach zero-width overlay onto base emote and drop separating spaces
                collapsed[prevIdx].overlays.push(tok);
                collapsed.length = prevIdx + 1;
                continue;
            }
        }
        collapsed.push(tok);
    }

    const htmlParts = [];
    for (const tok of collapsed) {
        if (tok.type === 'emote') {
            if (tok.overlays && tok.overlays.length > 0) {
                const stackNames = [tok.name, ...tok.overlays.map(o => o.name)].join(' + ');
                const baseImg = buildEmoteImgHtml(tok, 'zero-width-base');
                const overlayImgs = tok.overlays.map(o => buildEmoteImgHtml(o, 'zero-width-overlay')).join('');
                htmlParts.push(`<span class="zero-width-emote-stack" title="${escapeHtml(stackNames)}">${baseImg}${overlayImgs}</span>`);
            } else {
                htmlParts.push(buildEmoteImgHtml(tok));
            }
        } else if (tok.type === 'space') {
            htmlParts.push(tok.text);
        } else {
            htmlParts.push(linkify(escapeHtml(tok.text)));
        }
    }
    return htmlParts.join('');
}

function renderTwitchMessageWithEmotes(rawMessage, nativeEmotes) {
    const message = String(rawMessage || '');
    const tokens = [];
    const lookupThirdParty = (word) => twitchChannelThirdPartyEmotes.get(word) || globalThirdPartyEmotes.get(word) || null;

    const replacements = [];
    if (nativeEmotes) {
        if (typeof nativeEmotes === 'string') {
            for (const block of nativeEmotes.split('/')) {
                const [id, positions] = block.split(':');
                if (!positions) continue;
                for (const pos of positions.split(',')) {
                    const [start, end] = pos.split('-');
                    const s = parseInt(start, 10);
                    const e = parseInt(end, 10);
                    if (!Number.isNaN(s) && !Number.isNaN(e)) replacements.push({ id, start: s, end: e });
                }
            }
        } else if (typeof nativeEmotes === 'object') {
            for (const [id, positions] of Object.entries(nativeEmotes)) {
                if (!Array.isArray(positions)) continue;
                for (const pos of positions) {
                    const [start, end] = String(pos).split('-');
                    const s = parseInt(start, 10);
                    const e = parseInt(end, 10);
                    if (!Number.isNaN(s) && !Number.isNaN(e)) replacements.push({ id, start: s, end: e });
                }
            }
        }
    }

    replacements.sort((a, b) => a.start - b.start);

    let cursor = 0;
    for (const rep of replacements) {
        if (rep.start >= cursor && rep.end < message.length) {
            if (rep.start > cursor) {
                tokenizeTextWithLookup(message.substring(cursor, rep.start), lookupThirdParty, tokens);
            }
            const name = message.substring(rep.start, rep.end + 1);
            const safeId = encodeURIComponent(rep.id);
            tokens.push({
                type: 'emote',
                name,
                url: `https://static-cdn.jtvnw.net/emoticons/v2/${safeId}/default/dark/3.0`,
                provider: 'twitch',
                zeroWidth: false,
                overlays: []
            });
            cursor = rep.end + 1;
        }
    }

    if (cursor < message.length) {
        tokenizeTextWithLookup(message.substring(cursor), lookupThirdParty, tokens);
    }

    return renderEmoteTokenStream(tokens);
}
window.renderTwitchMessageWithEmotes = renderTwitchMessageWithEmotes;

function renderKickMessageWithEmotes(rawContent, fallbackEmoteMap) {
    const content = String(rawContent || '');
    const tokens = [];
    const lookupKick = (word) => {
        const channelHit = kickChannelThirdPartyEmotes.get(word);
        if (channelHit) return channelHit;
        const globalHit = globalThirdPartyEmotes.get(word);
        if (globalHit) return globalHit;
        if (fallbackEmoteMap) {
            const fb = fallbackEmoteMap.get(word.toLowerCase());
            if (fb) return { name: fb.code, url: fb.url, provider: 'kick', zeroWidth: false };
        }
        return null;
    };

    const nativePattern = /\[emote:(\d+):([^\]]+)\]/gi;
    let cursor = 0;
    let match;
    while ((match = nativePattern.exec(content)) !== null) {
        if (match.index > cursor) {
            tokenizeTextWithLookup(content.slice(cursor, match.index), lookupKick, tokens);
        }
        tokens.push({
            type: 'emote',
            name: match[2],
            url: `https://files.kick.com/emotes/${encodeURIComponent(match[1])}/fullsize`,
            provider: 'kick',
            zeroWidth: false,
            overlays: []
        });
        cursor = match.index + match[0].length;
    }

    if (cursor < content.length) {
        tokenizeTextWithLookup(content.slice(cursor), lookupKick, tokens);
    }

    return renderEmoteTokenStream(tokens);
}
window.renderKickMessageWithEmotes = renderKickMessageWithEmotes;

function renderTikTokMessageWithEmotes(rawComment) {
    const tokens = [];
    const lookupGlobal = (word) => globalThirdPartyEmotes.get(word) || null;
    tokenizeTextWithLookup(String(rawComment || ''), lookupGlobal, tokens);
    return renderEmoteTokenStream(tokens);
}
window.renderTikTokMessageWithEmotes = renderTikTokMessageWithEmotes;

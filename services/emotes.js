const http = require('http');
const https = require('https');
const axios = require('axios');
const { BoundedCache, dedupeInFlight } = require('./cache');
const { fetchKickChannelData, fetchKickJson } = require('./kickApi');
const { twitchHttp, getTwitchAuthHeaders } = require('./twitchApi');

const emoteHttp = axios.create({
    timeout: 7000,
    httpAgent: new http.Agent({ keepAlive: true, maxSockets: 32 }),
    httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 32 }),
    headers: {
        'User-Agent': 'CombinedChat/1.0',
        'Accept': 'application/json'
    }
});

const globalEmotesCache = new BoundedCache(1, 30 * 60 * 1000); // 30 min TTL
const twitchEmotesCache = new BoundedCache(150, 10 * 60 * 1000); // 10 min TTL
const kickEmotesCache = new BoundedCache(150, 10 * 60 * 1000); // 10 min TTL
const twitchIdCache = new BoundedCache(300, 60 * 60 * 1000); // 1 hour TTL
const pendingFetches = new Map();

function normalizeUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    const trimmed = raw.trim();
    if (trimmed.startsWith('//')) return 'https:' + trimmed;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return '';
}

function pick7tvUrl(emote) {
    const host = emote?.data?.host;
    if (!host || !host.url) return '';
    const base = normalizeUrl(host.url);
    if (!base) return '';

    const files = Array.isArray(host.files) ? host.files : [];
    const names = new Set(files.map(f => f && f.name).filter(Boolean));
    for (const pref of ['3x.webp', '2x.webp', '4x.webp', '1x.webp', '2x.gif', '2x.png', '1x.png']) {
        if (names.has(pref)) return `${base}/${pref}`;
    }
    if (files[0]?.name) return `${base}/${files[0].name}`;
    return `${base}/2x.webp`;
}

function parse7tvEmotes(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
        const name = item?.name || item?.data?.name;
        const url = pick7tvUrl(item);
        if (!name || !url) continue;
        // 7TV v3 zero-width bit: ActiveEmote flags bit 0 (1) or Emote data flags bit 8 (256)
        const zeroWidth = Boolean(((item.flags || 0) & 1) || ((item.data?.flags || 0) & 256));
        out.push({ name, url, provider: '7tv', zeroWidth });
    }
    return out;
}

function parseBttvEmotes(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
        const name = item?.code;
        const id = item?.id;
        if (!name || !id) continue;
        out.push({
            name,
            url: `https://cdn.betterttv.net/emote/${encodeURIComponent(id)}/3x.webp`,
            provider: 'bttv',
            zeroWidth: false
        });
    }
    return out;
}

function parseFfzSets(setsObj, onlySetIds = null) {
    if (!setsObj || typeof setsObj !== 'object') return [];
    const out = [];
    const keys = Array.isArray(onlySetIds) && onlySetIds.length ? onlySetIds.map(String) : Object.keys(setsObj);

    for (const setId of keys) {
        const set = setsObj[setId];
        const emoticons = set?.emoticons;
        if (!Array.isArray(emoticons)) continue;

        for (const em of emoticons) {
            const name = em?.name;
            if (!name) continue;
            const rawUrl =
                em.animated?.['4'] || em.animated?.['2'] || em.animated?.['1'] ||
                em.urls?.['4'] || em.urls?.['2'] || em.urls?.['1'] || '';
            const url = normalizeUrl(rawUrl);
            if (!url) continue;
            out.push({
                name,
                url,
                provider: 'ffz',
                zeroWidth: Boolean(em.modifier)
            });
        }
    }
    return out;
}

/**
 * Resolves a Twitch login name to its numeric broadcaster roomId using Helix (if configured)
 * or api.ivr.fi fallback so 7TV/BTTV/FFZ channel emotes work even without Twitch login.
 */
async function resolveTwitchRoomId(channelLogin) {
    if (!channelLogin) return null;
    const clean = String(channelLogin).trim().replace(/^#/, '').toLowerCase();
    if (!clean) return null;
    if (/^\d+$/.test(clean)) return clean;

    const cached = twitchIdCache.get(clean);
    if (cached) return cached;

    return dedupeInFlight(pendingFetches, `twid:${clean}`, async () => {
        try {
            const headers = await getTwitchAuthHeaders();
            if (headers) {
                const res = await twitchHttp.get(
                    `https://api.twitch.tv/helix/users?login=${encodeURIComponent(clean)}`,
                    { headers, timeout: 4500 }
                );
                const id = res.data?.data?.[0]?.id;
                if (id) {
                    twitchIdCache.set(clean, String(id));
                    return String(id);
                }
            }
        } catch (e) {}

        try {
            const ivrRes = await emoteHttp.get(`https://api.ivr.fi/v2/twitch/user?login=${encodeURIComponent(clean)}`, {
                timeout: 4500
            });
            const id = Array.isArray(ivrRes.data) ? ivrRes.data[0]?.id : ivrRes.data?.id;
            if (id) {
                twitchIdCache.set(clean, String(id));
                return String(id);
            }
        } catch (e) {}

        return null;
    });
}

/**
 * Fetches Global 7TV + BTTV + FFZ emotes in parallel (cached 30 min).
 */
async function fetchGlobalThirdPartyEmotes() {
    const cached = globalEmotesCache.get('global');
    if (cached) return cached;

    return dedupeInFlight(pendingFetches, 'emotes:global', async () => {
        const [stvRes, bttvRes, ffzRes] = await Promise.allSettled([
            emoteHttp.get('https://7tv.io/v3/emote-sets/global'),
            emoteHttp.get('https://api.betterttv.net/3/cached/emotes/global'),
            emoteHttp.get('https://api.frankerfacez.com/v1/set/global')
        ]);

        // Precedence order: FFZ -> BTTV -> 7TV (later entries override earlier ones on collisions)
        const byName = new Map();
        const addAll = (list) => {
            for (const em of list) byName.set(em.name, em);
        };

        if (ffzRes.status === 'fulfilled') {
            addAll(parseFfzSets(ffzRes.value.data?.sets, ffzRes.value.data?.default_sets));
        }
        if (bttvRes.status === 'fulfilled') {
            addAll(parseBttvEmotes(bttvRes.value.data));
        }
        if (stvRes.status === 'fulfilled') {
            addAll(parse7tvEmotes(stvRes.value.data?.emotes));
        }

        const emotes = Array.from(byName.values());
        if (emotes.length > 0) {
            globalEmotesCache.set('global', emotes);
        }
        return emotes;
    });
}

/**
 * Fetches Twitch Channel 7TV + BTTV (channel + shared) + FFZ emotes in parallel (cached 10 min).
 */
async function fetchTwitchChannelThirdPartyEmotes(channelOrId, explicitRoomId = null) {
    const raw = String(channelOrId || '').trim().replace(/^#/, '').toLowerCase();
    const roomId = (explicitRoomId && /^\d+$/.test(String(explicitRoomId)))
        ? String(explicitRoomId)
        : await resolveTwitchRoomId(raw);

    const cacheKey = roomId || raw;
    if (!cacheKey) return { roomId: null, channel: null, providers: {}, emotes: [] };

    const cached = twitchEmotesCache.get(cacheKey);
    if (cached) return cached;

    return dedupeInFlight(pendingFetches, `emotes:tw:${cacheKey}`, async () => {
        const stvPromise = roomId
            ? emoteHttp.get(`https://7tv.io/v3/users/twitch/${encodeURIComponent(roomId)}`)
            : Promise.reject(new Error('No roomId'));
        const bttvPromise = roomId
            ? emoteHttp.get(`https://api.betterttv.net/3/cached/users/twitch/${encodeURIComponent(roomId)}`)
            : Promise.reject(new Error('No roomId'));
        const ffzPromise = roomId
            ? emoteHttp.get(`https://api.frankerfacez.com/v1/room/id/${encodeURIComponent(roomId)}`)
            : emoteHttp.get(`https://api.frankerfacez.com/v1/room/${encodeURIComponent(raw)}`);

        const [stvRes, bttvRes, ffzRes] = await Promise.allSettled([stvPromise, bttvPromise, ffzPromise]);

        const byName = new Map();
        const addAll = (list) => {
            for (const em of list) byName.set(em.name, em);
        };

        const stvData = stvRes.status === 'fulfilled' ? stvRes.value.data : null;
        const bttvData = bttvRes.status === 'fulfilled' ? bttvRes.value.data : null;
        const ffzData = ffzRes.status === 'fulfilled' ? ffzRes.value.data : null;

        const ffzList = ffzData ? parseFfzSets(ffzData?.sets) : [];
        const bttvChannelList = bttvData ? parseBttvEmotes(bttvData?.channelEmotes) : [];
        const bttvSharedList = bttvData ? parseBttvEmotes(bttvData?.sharedEmotes) : [];
        const bttvUniqueCount = new Set([...bttvChannelList, ...bttvSharedList].map(e => e.name)).size;
        const stvList = stvData ? parse7tvEmotes(stvData?.emote_set?.emotes) : [];

        addAll(ffzList);
        addAll(bttvChannelList);
        addAll(bttvSharedList);
        addAll(stvList);

        const stvSetId = stvData?.emote_set?.id || null;
        const stvUserId = stvData?.user?.id || null;
        const bttvUserId = bttvData?.id || null;
        const ffzRoomLogin = ffzData?.room?.id || (/^\d+$/.test(raw) ? null : raw) || null;

        const providers = {
            '7tv': {
                enabled: stvList.length > 0,
                count: stvList.length,
                setId: stvSetId,
                userId: stvUserId,
                url: stvSetId
                    ? `https://7tv.app/emote-sets/${encodeURIComponent(stvSetId)}`
                    : (stvUserId ? `https://7tv.app/users/${encodeURIComponent(stvUserId)}` : 'https://7tv.app/emotes')
            },
            bttv: {
                enabled: bttvUniqueCount > 0,
                count: bttvUniqueCount,
                userId: bttvUserId,
                url: bttvUserId
                    ? `https://betterttv.com/users/${encodeURIComponent(bttvUserId)}`
                    : 'https://betterttv.com/emotes/global'
            },
            ffz: {
                enabled: ffzList.length > 0,
                count: ffzList.length,
                room: ffzRoomLogin,
                url: ffzRoomLogin
                    ? `https://www.frankerfacez.com/channel/${encodeURIComponent(ffzRoomLogin)}`
                    : 'https://www.frankerfacez.com/emoticons/'
            }
        };

        const payload = {
            roomId: roomId || null,
            channel: ffzRoomLogin || raw || null,
            providers,
            emotes: Array.from(byName.values())
        };
        twitchEmotesCache.set(cacheKey, payload);
        return payload;
    });
}

/**
 * Fetches Kick Channel 7TV emotes + Kick native channel/global emotes in parallel (cached 10 min).
 */
async function fetchKickChannelThirdPartyEmotes(channelSlug) {
    const slug = String(channelSlug || '').trim().toLowerCase();
    if (!slug) return { userId: null, slug: null, providers: {}, emotes: [] };

    const cached = kickEmotesCache.get(slug);
    if (cached) return cached;

    return dedupeInFlight(pendingFetches, `emotes:kick:${slug}`, async () => {
        let kickUserId = null;
        try {
            const chData = await fetchKickChannelData(slug);
            kickUserId = chData?.user_id || chData?.user?.id || null;
        } catch (e) {}

        const stvPromise = kickUserId
            ? emoteHttp.get(`https://7tv.io/v3/users/kick/${encodeURIComponent(kickUserId)}`)
            : Promise.reject(new Error('No Kick userId'));
        const kickNativePromise = fetchKickJson(`https://kick.com/emotes/${encodeURIComponent(slug)}`, 7000);

        const [stvRes, kickNativeRes] = await Promise.allSettled([stvPromise, kickNativePromise]);

        const byName = new Map();
        let kickChannelCount = 0;
        let kickNativeTotal = 0;

        // Kick native channel + global sets first
        if (kickNativeRes.status === 'fulfilled' && Array.isArray(kickNativeRes.value)) {
            for (const set of kickNativeRes.value) {
                const emotes = Array.isArray(set?.emotes) ? set.emotes : [];
                const isChannelSet = Boolean(set?.channel_id || set?.user_id);
                for (const em of emotes) {
                    if (!em?.id || !em?.name) continue;
                    kickNativeTotal++;
                    if (isChannelSet) kickChannelCount++;
                    byName.set(em.name, {
                        name: em.name,
                        url: `https://files.kick.com/emotes/${encodeURIComponent(em.id)}/fullsize`,
                        provider: 'kick',
                        zeroWidth: false
                    });
                }
            }
        }

        // 7TV Kick channel emotes (override native if same name)
        const stvData = stvRes.status === 'fulfilled' ? stvRes.value.data : null;
        const stvList = stvData ? parse7tvEmotes(stvData?.emote_set?.emotes) : [];
        for (const em of stvList) {
            byName.set(em.name, em);
        }

        const stvSetId = stvData?.emote_set?.id || null;
        const stvUserId = stvData?.user?.id || null;
        const providers = {
            '7tv': {
                enabled: stvList.length > 0,
                count: stvList.length,
                setId: stvSetId,
                userId: stvUserId,
                url: stvSetId
                    ? `https://7tv.app/emote-sets/${encodeURIComponent(stvSetId)}`
                    : (stvUserId ? `https://7tv.app/users/${encodeURIComponent(stvUserId)}` : 'https://7tv.app/emotes')
            },
            kick: {
                enabled: kickChannelCount > 0 || kickNativeTotal > 0,
                count: kickChannelCount > 0 ? kickChannelCount : kickNativeTotal,
                url: `https://kick.com/${encodeURIComponent(slug)}`
            }
        };

        const payload = {
            userId: kickUserId ? String(kickUserId) : null,
            slug,
            providers,
            emotes: Array.from(byName.values())
        };
        kickEmotesCache.set(slug, payload);
        return payload;
    });
}

module.exports = {
    fetchGlobalThirdPartyEmotes,
    fetchTwitchChannelThirdPartyEmotes,
    fetchKickChannelThirdPartyEmotes,
    resolveTwitchRoomId,
    parse7tvEmotes,
    parseBttvEmotes,
    parseFfzSets
};

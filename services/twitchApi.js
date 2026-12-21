const http = require('http');
const https = require('https');
const axios = require('axios');
const { BoundedCache, dedupeInFlight } = require('./cache');

const twitchHttp = axios.create({
    timeout: 8000,
    httpAgent: new http.Agent({ keepAlive: true, maxSockets: 32 }),
    httpsAgent: new https.Agent({ keepAlive: true, maxSockets: 32 })
});

const twitchAvatarCache = new BoundedCache(2000, 60 * 60 * 1000); // 1 hour TTL
const pendingAvatarRequests = new Map();
const MAX_CONCURRENT_TWITCH_AVATARS = 4;
let activeTwitchAvatarFetches = 0;

const globalBadgesCache = new BoundedCache(1, 30 * 60 * 1000); // 30 min TTL
const channelBadgesCache = new BoundedCache(100, 5 * 60 * 1000); // 5 min TTL
const globalEmotesCache = new BoundedCache(1, 30 * 60 * 1000); // 30 min TTL
const channelEmotesCache = new BoundedCache(100, 5 * 60 * 1000); // 5 min TTL
const twitchAuthStates = new BoundedCache(500, 10 * 60 * 1000); // 10 min OAuth CSRF state TTL
const twitchAuthStatusCache = new BoundedCache(10, 60 * 1000); // 60s auth status TTL
const pendingBadgeEmoteFetches = new Map();

let twitchModeratorId = null;
let pendingModIdFetch = null;
let twitchAppAccessToken = null;
let twitchAppAccessTokenExpiry = 0;

function getDefaultTwitchAvatar(username) {
    if (!username) {
        return 'https://static-cdn.jtvnw.net/user-default-pictures-uv/41780b5a-def8-11e9-94d9-784f43822e80-profile_image-70x70.png';
    }
    return `https://ui-avatars.com/api/?name=${encodeURIComponent(username)}&background=random`;
}

function getCachedTwitchAvatar(username) {
    if (!username) return getDefaultTwitchAvatar('');
    return twitchAvatarCache.get(username.toLowerCase()) || null;
}

async function fetchTwitchAvatar(username) {
    if (!username) return getDefaultTwitchAvatar('');
    const lower = username.toLowerCase();

    const cached = twitchAvatarCache.get(lower);
    if (cached) return cached;

    if (activeTwitchAvatarFetches >= MAX_CONCURRENT_TWITCH_AVATARS && !pendingAvatarRequests.has(lower)) {
        return getDefaultTwitchAvatar(lower);
    }

    return dedupeInFlight(pendingAvatarRequests, lower, async () => {
        activeTwitchAvatarFetches++;
        try {
            const res = await twitchHttp.get(`https://decapi.me/twitch/avatar/${encodeURIComponent(lower)}`, {
                timeout: 3000,
                responseType: 'text'
            });
            const url = typeof res.data === 'string' ? res.data.trim() : '';
            if (url && /^https?:\/\//i.test(url)) {
                twitchAvatarCache.set(lower, url);
                return url;
            }
        } catch (e) {
            // Silently fall back to default avatar on decapi timeout/rate limit
        } finally {
            activeTwitchAvatarFetches = Math.max(0, activeTwitchAvatarFetches - 1);
        }

        const fallback = getDefaultTwitchAvatar(lower);
        // Short TTL on fallback so it retries later if decapi was transiently unavailable
        twitchAvatarCache.set(lower, fallback, 2 * 60 * 1000);
        return fallback;
    });
}

function getUserAuthHeaders(extraHeaders = {}) {
    if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_ACCESS_TOKEN) {
        return null;
    }
    return {
        'Client-ID': process.env.TWITCH_CLIENT_ID,
        'Authorization': `Bearer ${process.env.TWITCH_ACCESS_TOKEN}`,
        ...extraHeaders
    };
}

async function getTwitchAuthHeaders() {
    if (!process.env.TWITCH_CLIENT_ID) return null;

    let token = process.env.TWITCH_ACCESS_TOKEN;

    if (!token && process.env.TWITCH_CLIENT_SECRET) {
        if (twitchAppAccessToken && Date.now() < twitchAppAccessTokenExpiry) {
            token = twitchAppAccessToken;
        } else {
            try {
                const params = new URLSearchParams({
                    client_id: process.env.TWITCH_CLIENT_ID,
                    client_secret: process.env.TWITCH_CLIENT_SECRET,
                    grant_type: 'client_credentials'
                });
                const tokenRes = await twitchHttp.post('https://id.twitch.tv/oauth2/token', params.toString(), {
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
                });
                if (tokenRes.data?.access_token) {
                    twitchAppAccessToken = tokenRes.data.access_token;
                    twitchAppAccessTokenExpiry = Date.now() + ((tokenRes.data.expires_in - 60) * 1000);
                    token = twitchAppAccessToken;
                }
            } catch (e) {
                console.error('[Twitch] Failed to generate App Access Token:', e.message);
            }
        }
    }

    if (!token) return null;

    return {
        'Client-ID': process.env.TWITCH_CLIENT_ID,
        'Authorization': `Bearer ${token}`
    };
}

function resetTwitchModeratorId() {
    twitchModeratorId = null;
    pendingModIdFetch = null;
    twitchAuthStatusCache.clear();
}

async function getTwitchModeratorId() {
    if (twitchModeratorId) return twitchModeratorId;

    const headers = getUserAuthHeaders();
    if (!headers) {
        throw new Error('Twitch API credentials not configured in .env');
    }

    if (!pendingModIdFetch) {
        pendingModIdFetch = twitchHttp.get('https://api.twitch.tv/helix/users', { headers })
            .then((userRes) => {
                const id = userRes.data?.data?.[0]?.id;
                if (!id) throw new Error('Could not fetch user ID from access token.');
                twitchModeratorId = id;
                return id;
            })
            .finally(() => {
                pendingModIdFetch = null;
            });
    }

    return pendingModIdFetch;
}

function normalizeIvrBadges(rawList) {
    if (!Array.isArray(rawList)) return [];
    return rawList.map(set => ({
        set_id: set.set_id || set.id,
        versions: (set.versions || []).map(v => ({
            id: String(v.id),
            image_url_1x: v.image_url_1x || v.image_url_2x || v.image_url_4x || v.url,
            image_url_2x: v.image_url_2x || v.image_url_1x || v.url,
            image_url_4x: v.image_url_4x || v.image_url_2x || v.url,
            title: v.title || v.description || set.set_id
        }))
    }));
}

async function fetchTwitchBadges(broadcasterId) {
    const headers = await getTwitchAuthHeaders();

    const channelPromise = (async () => {
        const cached = channelBadgesCache.get(broadcasterId);
        if (cached) return cached;

        return dedupeInFlight(pendingBadgeEmoteFetches, `badges:ch:${broadcasterId}`, async () => {
            let result = [];
            if (headers) {
                try {
                    const res = await twitchHttp.get(
                        `https://api.twitch.tv/helix/chat/badges?broadcaster_id=${encodeURIComponent(broadcasterId)}`,
                        { headers, timeout: 5000 }
                    );
                    result = res.data?.data || [];
                } catch (e) {
                    console.warn('[Twitch] Channel badges fetch notice:', e.response?.data?.message || e.message);
                }
            }
            if (!result.length) {
                try {
                    const ivrRes = await twitchHttp.get(
                        `https://api.ivr.fi/v2/twitch/badges/channel?id=${encodeURIComponent(broadcasterId)}`,
                        { headers: { 'User-Agent': 'CombinedChat/1.0' }, timeout: 4000 }
                    );
                    result = normalizeIvrBadges(ivrRes.data);
                } catch (e) {}
            }
            if (result.length) channelBadgesCache.set(broadcasterId, result);
            return result;
        });
    })();

    const globalPromise = (async () => {
        const cached = globalBadgesCache.get('global');
        if (cached) return cached;

        return dedupeInFlight(pendingBadgeEmoteFetches, 'badges:global', async () => {
            let result = [];
            if (headers) {
                try {
                    const res = await twitchHttp.get('https://api.twitch.tv/helix/chat/badges/global', {
                        headers,
                        timeout: 5000
                    });
                    result = res.data?.data || [];
                } catch (e) {
                    console.warn('[Twitch] Global badges fetch notice:', e.response?.data?.message || e.message);
                }
            }
            if (!result.length) {
                try {
                    const ivrRes = await twitchHttp.get('https://api.ivr.fi/v2/twitch/badges/global', {
                        headers: { 'User-Agent': 'CombinedChat/1.0' },
                        timeout: 4000
                    });
                    result = normalizeIvrBadges(ivrRes.data);
                } catch (e) {}
            }
            if (result.length) globalBadgesCache.set('global', result);
            return result;
        });
    })();

    const [channelBadges, globalBadges] = await Promise.all([channelPromise, globalPromise]);
    return { channelBadges, globalBadges };
}

async function fetchTwitchEmotes(broadcasterId) {
    const headers = await getTwitchAuthHeaders();
    if (!headers) {
        return null;
    }

    const channelPromise = (async () => {
        const cached = channelEmotesCache.get(broadcasterId);
        if (cached) return cached;

        return dedupeInFlight(pendingBadgeEmoteFetches, `emotes:ch:${broadcasterId}`, async () => {
            try {
                const res = await twitchHttp.get(
                    `https://api.twitch.tv/helix/chat/emotes?broadcaster_id=${encodeURIComponent(broadcasterId)}`,
                    { headers, timeout: 6000 }
                );
                const data = res.data?.data || [];
                channelEmotesCache.set(broadcasterId, data);
                return data;
            } catch (e) {
                console.warn('[Twitch] Channel emotes fetch notice:', e.response?.data?.message || e.message);
                return [];
            }
        });
    })();

    const globalPromise = (async () => {
        const cached = globalEmotesCache.get('global');
        if (cached) return cached;

        return dedupeInFlight(pendingBadgeEmoteFetches, 'emotes:global', async () => {
            try {
                const res = await twitchHttp.get('https://api.twitch.tv/helix/chat/emotes/global', {
                    headers,
                    timeout: 6000
                });
                const data = res.data?.data || [];
                if (data.length) globalEmotesCache.set('global', data);
                return data;
            } catch (e) {
                console.warn('[Twitch] Global emotes fetch notice:', e.response?.data?.message || e.message);
                return [];
            }
        });
    })();

    const [channelEmotes, globalEmotes] = await Promise.all([channelPromise, globalPromise]);
    return { channelEmotes, globalEmotes };
}

module.exports = {
    twitchHttp,
    twitchAuthStates,
    twitchAuthStatusCache,
    getDefaultTwitchAvatar,
    getCachedTwitchAvatar,
    fetchTwitchAvatar,
    getUserAuthHeaders,
    getTwitchAuthHeaders,
    getTwitchModeratorId,
    resetTwitchModeratorId,
    fetchTwitchBadges,
    fetchTwitchEmotes
};

const http = require('http');
const https = require('https');
const axios = require('axios');
const { BoundedCache, dedupeInFlight } = require('./cache');
const { updateEnvVars } = require('./envStore');

const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 32 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 32 });

const kickHttp = axios.create({
    timeout: 8000,
    httpAgent,
    httpsAgent,
    headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept': 'application/json'
    }
});

let cachedGotScraping = null;
async function getGotScraping() {
    if (!cachedGotScraping) {
        const mod = await import('got-scraping');
        cachedGotScraping = mod.gotScraping;
    }
    return cachedGotScraping;
}

const kickAvatarCache = new BoundedCache(2000, 60 * 60 * 1000); // 1 hour TTL
const kickAvatarPending = new Map();
const kickChannelDataCache = new BoundedCache(200, 5 * 60 * 1000); // 5 min TTL
const kickChannelDataPending = new Map();
const kickSubBadgeCache = new BoundedCache(200, 15 * 60 * 1000); // 15 min TTL
const kickSubBadgePending = new Map();
const kickChannelCache = new BoundedCache(200, 10 * 60 * 1000); // 10 min TTL
const kickAuthStates = new BoundedCache(500, 10 * 60 * 1000); // 10 min OAuth state TTL

const MAX_CONCURRENT_AVATAR_FETCHES = 4;
let activeAvatarFetches = 0;
let pendingTokenRefresh = null;

function getDefaultKickAvatar(username) {
    let defaultNum = 1;
    if (username) {
        let hash = 0;
        for (let i = 0; i < username.length; i++) {
            hash = username.charCodeAt(i) + ((hash << 5) - hash);
        }
        defaultNum = Math.abs(hash % 6) + 1;
    }
    return `https://kick.com/img/default-profile-pictures/default-avatar-${defaultNum}.webp`;
}

function getCachedKickAvatar(username) {
    if (!username) return getDefaultKickAvatar('');
    return kickAvatarCache.get(username.toLowerCase()) || null;
}

function getCachedKickSubBadges(channelSlug) {
    if (!channelSlug) return [];
    return kickSubBadgeCache.get(channelSlug.toLowerCase()) || [];
}

async function fetchKickJson(url, timeoutMs = 8000) {
    try {
        const res = await kickHttp.get(url, { timeout: timeoutMs });
        return res.data;
    } catch (err) {
        const status = err.response?.status;
        if (status === 403 || status === 429 || !status) {
            const gotScraping = await getGotScraping();
            const resp = await gotScraping({
                url,
                responseType: 'json',
                timeout: { request: timeoutMs }
            });
            return resp.body;
        }
        throw err;
    }
}

async function fetchKickChannelData(channelSlug, { forceRefresh = false } = {}) {
    if (!channelSlug) return null;
    const slug = channelSlug.toLowerCase();

    if (!forceRefresh) {
        const cached = kickChannelDataCache.get(slug);
        if (cached) return cached;
    }

    return dedupeInFlight(kickChannelDataPending, slug, async () => {
        // Prefer v2 (has id, chatroom.id, subscriber_badges, livestream), fall back to v1
        let data = null;
        for (const ver of ['v2', 'v1']) {
            try {
                const candidate = await fetchKickJson(`https://kick.com/api/${ver}/channels/${encodeURIComponent(slug)}`, 8000);
                if (candidate && (candidate.id || candidate.chatroom?.id || candidate.chatroom_id)) {
                    data = candidate;
                    break;
                }
            } catch (e) {}
        }
        if (data) {
            kickChannelDataCache.set(slug, data);
        }
        return data;
    });
}

async function fetchKickChannelSubBadges(channelSlug) {
    if (!channelSlug) return [];
    const lower = channelSlug.toLowerCase();

    const cached = kickSubBadgeCache.get(lower);
    if (cached) return cached;

    return dedupeInFlight(kickSubBadgePending, lower, async () => {
        try {
            const data = await fetchKickChannelData(lower);
            const rawBadges = data?.subscriber_badges || data?.subscriberBadges || data?.badges || [];
            const parsed = rawBadges
                .map(b => ({
                    months: b.months || b.count || 1,
                    url: b.badge_image?.src || b.badge_image?.srcset || b.url || b.badge_url || b.src || b.image_url
                }))
                .filter(b => b.url)
                .sort((a, b) => a.months - b.months);

            kickSubBadgeCache.set(lower, parsed);
            return parsed;
        } catch (e) {
            return [];
        }
    });
}

async function fetchKickAvatar(username) {
    const fallbackUrl = getDefaultKickAvatar(username);
    if (!username) return fallbackUrl;

    const lowerUser = username.toLowerCase();
    const cached = kickAvatarCache.get(lowerUser);
    if (cached) return cached;

    // Cap concurrent outbound avatar lookups so fast chats don't flood Kick API
    if (activeAvatarFetches >= MAX_CONCURRENT_AVATAR_FETCHES && !kickAvatarPending.has(lowerUser)) {
        return fallbackUrl;
    }

    return dedupeInFlight(kickAvatarPending, lowerUser, async () => {
        activeAvatarFetches++;
        try {
            const data = await fetchKickJson(`https://kick.com/api/v2/channels/${encodeURIComponent(lowerUser)}`, 4000);
            const pic = data?.user?.profile_pic;
            if (pic && /^https?:\/\//i.test(pic)) {
                kickAvatarCache.set(lowerUser, pic);
                return pic;
            }
            kickAvatarCache.set(lowerUser, fallbackUrl, 10 * 60 * 1000);
            return fallbackUrl;
        } catch (e) {
            const status = e.response?.status;
            // Cache 404 for 1h, transient failures for 2 min
            kickAvatarCache.set(lowerUser, fallbackUrl, status === 404 ? 60 * 60 * 1000 : 2 * 60 * 1000);
            return fallbackUrl;
        } finally {
            activeAvatarFetches = Math.max(0, activeAvatarFetches - 1);
        }
    });
}

/**
 * Automatically refreshes an expired Kick OAuth access token using KICK_REFRESH_TOKEN.
 */
async function refreshKickAccessToken() {
    const refreshToken = process.env.KICK_REFRESH_TOKEN;
    const clientId = process.env.KICK_CLIENT_ID;
    const clientSecret = process.env.KICK_CLIENT_SECRET || '';
    if (!refreshToken || !clientId) return null;

    if (!pendingTokenRefresh) {
        pendingTokenRefresh = (async () => {
            try {
                const bodyParams = new URLSearchParams({
                    grant_type: 'refresh_token',
                    client_id: clientId,
                    refresh_token: refreshToken
                });
                if (clientSecret) bodyParams.append('client_secret', clientSecret);

                const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
                if (clientSecret) {
                    headers.Authorization = 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
                }

                const res = await kickHttp.post('https://id.kick.com/oauth/token', bodyParams.toString(), { headers });
                const newAccess = res.data?.access_token;
                if (!newAccess) return null;

                const updates = { KICK_ACCESS_TOKEN: newAccess };
                if (res.data?.refresh_token) updates.KICK_REFRESH_TOKEN = res.data.refresh_token;
                await updateEnvVars(updates);
                console.info('[Kick Auth] Refreshed expired Kick OAuth access token.');
                return newAccess;
            } catch (err) {
                console.warn('[Kick Auth] Token refresh failed:', err.response?.data?.error || err.message);
                return null;
            }
        })().finally(() => {
            pendingTokenRefresh = null;
        });
    }

    return pendingTokenRefresh;
}

/**
 * Executes an authenticated Kick public API request, transparently refreshing the token once on 401.
 */
async function kickAuthedRequest(config) {
    const makeReq = (token) => kickHttp({
        ...config,
        headers: {
            Accept: 'application/json',
            ...(config.headers || {}),
            Authorization: `Bearer ${token}`
        }
    });

    const token = process.env.KICK_ACCESS_TOKEN;
    if (!token) {
        const err = new Error('Kick access token missing');
        err.response = { status: 401, data: { message: 'Kick access token missing' } };
        throw err;
    }

    try {
        return await makeReq(token);
    } catch (err) {
        if (err.response?.status === 401 && process.env.KICK_REFRESH_TOKEN) {
            const refreshed = await refreshKickAccessToken();
            if (refreshed) {
                return await makeReq(refreshed);
            }
        }
        throw err;
    }
}

module.exports = {
    kickHttp,
    getGotScraping,
    kickChannelCache,
    kickAuthStates,
    getDefaultKickAvatar,
    getCachedKickAvatar,
    getCachedKickSubBadges,
    fetchKickJson,
    fetchKickChannelData,
    fetchKickChannelSubBadges,
    fetchKickAvatar,
    refreshKickAccessToken,
    kickAuthedRequest
};

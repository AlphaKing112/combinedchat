const axios = require('axios');
const { BoundedCache, dedupeInFlight } = require('./cache');

const kickHttp = axios.create({
    timeout: 8000,
    headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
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
const kickSubBadgeCache = new BoundedCache(200, 15 * 60 * 1000); // 15 min TTL
const kickSubBadgePending = new Map();
const kickChannelCache = new BoundedCache(200, 10 * 60 * 1000); // 10 min TTL
const kickAuthStates = new BoundedCache(500, 10 * 60 * 1000); // 10 min OAuth state TTL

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

async function fetchKickChannelData(channelSlug) {
    if (!channelSlug) return null;
    const slug = channelSlug.toLowerCase();
    const url = `https://kick.com/api/v1/channels/${encodeURIComponent(slug)}`;
    return fetchKickJson(url, 8000);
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

    return dedupeInFlight(kickAvatarPending, lowerUser, async () => {
        try {
            const res = await axios.get(
                `https://api.allorigins.win/raw?url=${encodeURIComponent(`https://kick.com/api/v2/channels/${lowerUser}`)}`,
                { timeout: 3500 }
            );
            const pic = res.data?.user?.profile_pic;
            if (pic && /^https?:\/\//i.test(pic)) {
                kickAvatarCache.set(lowerUser, pic);
                return pic;
            }
        } catch (e) {
            if (e.response?.status === 404) {
                kickAvatarCache.set(lowerUser, fallbackUrl);
                return fallbackUrl;
            }
        }
        // Cache fallback briefly to avoid hammering on transient failures
        kickAvatarCache.set(lowerUser, fallbackUrl, 60 * 1000);
        return fallbackUrl;
    });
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
    fetchKickAvatar
};

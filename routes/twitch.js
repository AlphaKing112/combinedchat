const express = require('express');
const crypto = require('crypto');
const { updateEnvVars } = require('../services/envStore');
const { requireSameOrigin } = require('../services/security');
const {
    twitchHttp,
    twitchAuthStates,
    twitchAuthStatusCache,
    getUserAuthHeaders,
    getTwitchModeratorId,
    resetTwitchModeratorId,
    fetchTwitchBadges,
    fetchTwitchEmotes
} = require('../services/twitchApi');

function createTwitchRouter(io) {
    const router = express.Router();

    function sendError(res, status, message, extra = {}) {
        return res.status(status).json({ error: message, message, ...extra });
    }

    // TWITCH MODERATION ENDPOINT
    router.post('/api/twitch/moderate', requireSameOrigin, async (req, res) => {
        const { action, targetUserId, broadcasterId, messageId, duration: reqDuration, reason: reqReason } = req.body || {};
        const headers = getUserAuthHeaders();

        if (!headers) {
            return sendError(res, 400, 'Twitch API credentials not configured in .env');
        }
        if (!broadcasterId) {
            return sendError(res, 400, 'broadcasterId is required');
        }

        try {
            const modId = await getTwitchModeratorId();
            const encBroadcaster = encodeURIComponent(broadcasterId);
            const encMod = encodeURIComponent(modId);

            if (action === 'delete') {
                if (!messageId) return sendError(res, 400, 'messageId is required');
                await twitchHttp.delete(
                    `https://api.twitch.tv/helix/moderation/chat?broadcaster_id=${encBroadcaster}&moderator_id=${encMod}&message_id=${encodeURIComponent(messageId)}`,
                    { headers }
                );
                io.emit('twitchMessageDeleted', { username: '', messageId });
                return res.json({ success: true });
            } else if (action === 'clear') {
                await twitchHttp.delete(
                    `https://api.twitch.tv/helix/moderation/chat?broadcaster_id=${encBroadcaster}&moderator_id=${encMod}`,
                    { headers }
                );
                return res.json({ success: true });
            } else if (action === 'timeout' || action === 'ban') {
                if (!targetUserId) return sendError(res, 400, 'targetUserId is required');
                const duration = action === 'timeout' ? (parseInt(reqDuration, 10) || 600) : undefined;
                await twitchHttp.post(
                    `https://api.twitch.tv/helix/moderation/bans?broadcaster_id=${encBroadcaster}&moderator_id=${encMod}`,
                    {
                        data: {
                            user_id: String(targetUserId),
                            duration,
                            reason: reqReason || 'Moderated via Chat Reader'
                        }
                    },
                    { headers: { ...headers, 'Content-Type': 'application/json' } }
                );
                return res.json({ success: true });
            } else if (action === 'unban') {
                if (!targetUserId) return sendError(res, 400, 'targetUserId is required');
                await twitchHttp.delete(
                    `https://api.twitch.tv/helix/moderation/bans?broadcaster_id=${encBroadcaster}&moderator_id=${encMod}&user_id=${encodeURIComponent(targetUserId)}`,
                    { headers }
                );
                return res.json({ success: true });
            } else if (action === 'vip') {
                if (!targetUserId) return sendError(res, 400, 'targetUserId is required');
                await twitchHttp.post(
                    `https://api.twitch.tv/helix/channels/vips?broadcaster_id=${encBroadcaster}&user_id=${encodeURIComponent(targetUserId)}`,
                    null,
                    { headers }
                );
                return res.json({ success: true });
            } else if (action === 'unvip') {
                if (!targetUserId) return sendError(res, 400, 'targetUserId is required');
                await twitchHttp.delete(
                    `https://api.twitch.tv/helix/channels/vips?broadcaster_id=${encBroadcaster}&user_id=${encodeURIComponent(targetUserId)}`,
                    { headers }
                );
                return res.json({ success: true });
            } else if (action === 'shoutout') {
                if (!targetUserId) return sendError(res, 400, 'targetUserId is required');
                await twitchHttp.post(
                    `https://api.twitch.tv/helix/chat/shoutouts?from_broadcaster_id=${encBroadcaster}&to_broadcaster_id=${encodeURIComponent(targetUserId)}&moderator_id=${encMod}`,
                    null,
                    { headers }
                );
                return res.json({ success: true });
            } else if (action === 'warning') {
                if (!targetUserId) return sendError(res, 400, 'targetUserId is required');
                await twitchHttp.post(
                    `https://api.twitch.tv/helix/moderation/warnings?broadcaster_id=${encBroadcaster}&moderator_id=${encMod}`,
                    {
                        data: {
                            user_id: String(targetUserId),
                            reason: reqReason || 'Warning via Chat Reader'
                        }
                    },
                    { headers: { ...headers, 'Content-Type': 'application/json' } }
                );
                return res.json({ success: true });
            }

            return sendError(res, 400, 'Invalid action');
        } catch (error) {
            console.error('[Twitch] Moderation Error:', error.response?.data || error.message);
            const errMsg = error.response?.data?.message || error.message;
            const status = error.response?.status;
            if (errMsg.includes('Missing scope') || status === 401 || status === 403) {
                return sendError(
                    res,
                    403,
                    `${errMsg}. Please click "Logout Twitch ❌" and then "Authorize Twitch 🔑" to update your account permissions.`,
                    { needsReauth: true }
                );
            }
            return sendError(res, 500, errMsg);
        }
    });

    // TWITCH CHAT SEND ENDPOINT
    router.post('/api/twitch/chat', requireSameOrigin, async (req, res) => {
        const { broadcasterId, message, replyMessageId } = req.body || {};
        const headers = getUserAuthHeaders({ 'Content-Type': 'application/json' });

        if (!headers) {
            return sendError(res, 400, 'Twitch API credentials not configured in .env');
        }
        if (!broadcasterId || !message) {
            return sendError(res, 400, 'broadcasterId and message are required');
        }

        try {
            const modId = await getTwitchModeratorId();
            const payload = {
                broadcaster_id: String(broadcasterId),
                sender_id: modId,
                message: String(message)
            };
            if (replyMessageId) {
                payload.reply_parent_message_id = String(replyMessageId);
            }

            await twitchHttp.post('https://api.twitch.tv/helix/chat/messages', payload, { headers });
            return res.json({ success: true });
        } catch (error) {
            console.error('[Twitch] Chat Send Error:', error.response?.data || error.message);
            return sendError(res, 500, error.response?.data?.message || error.message);
        }
    });

    // TWITCH PINS ENDPOINTS
    router.get('/api/twitch/pins/:broadcasterId', async (req, res) => {
        const { broadcasterId } = req.params;
        const headers = getUserAuthHeaders();

        if (!headers) {
            return res.json({ data: [], unauthenticated: true });
        }

        try {
            const modId = await getTwitchModeratorId();
            const response = await twitchHttp.get(
                `https://api.twitch.tv/helix/chat/pins?broadcaster_id=${encodeURIComponent(broadcasterId)}&moderator_id=${encodeURIComponent(modId)}`,
                { headers }
            );
            return res.json({ data: response.data?.data || [] });
        } catch (error) {
            const status = error.response?.status;
            if (status === 401 || status === 403) {
                return res.json({ data: [], unauthenticated: true });
            }
            if (status !== 404) {
                console.error('[Twitch] Get Pins Error:', error.response?.data || error.message);
            }
            return res.json({ data: [] });
        }
    });

    router.post('/api/twitch/pins', requireSameOrigin, async (req, res) => {
        const { broadcasterId, messageId, action } = req.body || {};
        const headers = getUserAuthHeaders();

        if (!headers) {
            return sendError(res, 400, 'Twitch API credentials not configured in .env');
        }
        if (!broadcasterId || !messageId) {
            return sendError(res, 400, 'broadcasterId and messageId are required to pin or unpin');
        }

        try {
            const modId = await getTwitchModeratorId();
            const qs = `broadcaster_id=${encodeURIComponent(broadcasterId)}&moderator_id=${encodeURIComponent(modId)}&message_id=${encodeURIComponent(messageId)}`;

            if (action === 'pin') {
                await twitchHttp.put(`https://api.twitch.tv/helix/chat/pins?${qs}`, {}, { headers });
            } else if (action === 'unpin') {
                await twitchHttp.delete(`https://api.twitch.tv/helix/chat/pins?${qs}`, { headers });
            } else {
                return sendError(res, 400, 'Invalid action. Must be "pin" or "unpin".');
            }

            return res.json({ success: true });
        } catch (error) {
            console.error('[Twitch] Post/Delete Pins Error:', error.response?.data || error.message);
            return sendError(res, 500, error.response?.data?.message || error.message);
        }
    });

    // TWITCH AUTH ENDPOINTS
    router.get('/api/twitch/auth/url', (req, res) => {
        if (!process.env.TWITCH_CLIENT_ID) {
            return sendError(res, 400, 'TWITCH_CLIENT_ID not configured in .env');
        }
        const scopes = [
            'moderator:manage:chat_messages',
            'moderator:manage:banned_users',
            'channel:manage:vips',
            'channel:manage:moderators',
            'channel:manage:broadcast',
            'channel:manage:raids',
            'channel:edit:commercial',
            'user:bot',
            'channel:bot',
            'user:read:email',
            'chat:read',
            'chat:edit',
            'user:write:chat',
            'channel:moderate',
            'moderation:read',
            'moderator:read:chatters',
            'user:edit:broadcast',
            'moderator:read:followers',
            'channel:read:ads'
        ].join(' ');
        const protocol = String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim();
        const host = req.headers.host;
        const redirectUri = `${protocol}://${host}/twitch-callback.html`;
        const state = crypto.randomBytes(16).toString('hex');
        twitchAuthStates.set(state, true);
        const authUrl = `https://id.twitch.tv/oauth2/authorize?client_id=${encodeURIComponent(process.env.TWITCH_CLIENT_ID)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=token&scope=${encodeURIComponent(scopes)}&state=${encodeURIComponent(state)}`;
        return res.json({ url: authUrl });
    });

    router.get('/api/twitch/auth/status', async (req, res) => {
        const headers = getUserAuthHeaders();
        if (!headers) return res.json({ authorized: false });

        const tokenKey = crypto.createHash('sha256').update(process.env.TWITCH_ACCESS_TOKEN || '').digest('hex').slice(0, 16);
        const cached = twitchAuthStatusCache.get(tokenKey);
        if (cached) return res.json(cached);

        try {
            const response = await twitchHttp.get('https://api.twitch.tv/helix/users', { headers });
            const user = response.data?.data?.[0];
            if (!user) return res.json({ authorized: false });
            const statusPayload = { authorized: true, username: user.login, displayName: user.display_name || user.login };
            twitchAuthStatusCache.set(tokenKey, statusPayload);
            return res.json(statusPayload);
        } catch (e) {
            return res.json({ authorized: false });
        }
    });

    router.post('/api/twitch/auth', requireSameOrigin, async (req, res) => {
        const { token, state, restore } = req.body || {};
        if (!token || typeof token !== 'string' || !token.trim()) {
            return sendError(res, 400, 'Token is required');
        }

        // Validate OAuth CSRF state on fresh OAuth callbacks (restore=true allows saved localStorage re-sync)
        if (!restore) {
            if (!state || !twitchAuthStates.get(String(state))) {
                return sendError(res, 400, 'Invalid or expired Twitch OAuth state. Please click Authorize Twitch again.');
            }
            twitchAuthStates.delete(String(state));
        }

        await updateEnvVars({ TWITCH_ACCESS_TOKEN: token.trim() });
        resetTwitchModeratorId();
        return res.json({ success: true });
    });

    router.post('/api/twitch/auth/logout', requireSameOrigin, async (req, res) => {
        await updateEnvVars({ TWITCH_ACCESS_TOKEN: '' });
        resetTwitchModeratorId();
        return res.json({ success: true });
    });

    // TWITCH BADGES & EMOTES (parallel + cached)
    router.get('/api/twitch/badges/:broadcasterId', async (req, res) => {
        const { broadcasterId } = req.params;
        if (!broadcasterId || broadcasterId === 'null' || broadcasterId === 'undefined') {
            return res.status(400).json({ error: 'Invalid broadcasterId', channelBadges: [], globalBadges: [] });
        }
        const badges = await fetchTwitchBadges(broadcasterId);
        return res.json(badges);
    });

    router.get('/api/twitch/emotes/:broadcasterId', async (req, res) => {
        const { broadcasterId } = req.params;
        if (!broadcasterId || broadcasterId === 'null' || broadcasterId === 'undefined') {
            return res.status(400).json({ error: 'Invalid broadcasterId', channelEmotes: [], globalEmotes: [] });
        }
        const emotes = await fetchTwitchEmotes(broadcasterId);
        if (!emotes) {
            return res.status(400).json({ error: 'Twitch API credentials not configured', channelEmotes: [], globalEmotes: [] });
        }
        return res.json(emotes);
    });

    // TWITCH CLIP ENDPOINT
    router.post('/api/twitch/clip/:channelName', requireSameOrigin, async (req, res) => {
        const { channelName } = req.params;
        const headers = getUserAuthHeaders({ 'Content-Type': 'application/json' });
        if (!headers) {
            return sendError(res, 400, 'Twitch credentials not configured in server');
        }

        try {
            const userRes = await twitchHttp.get(
                `https://api.twitch.tv/helix/users?login=${encodeURIComponent(channelName)}`,
                { headers }
            );
            const broadcasterId = userRes.data?.data?.[0]?.id;
            if (!broadcasterId) {
                return sendError(res, 404, 'Twitch channel not found');
            }

            const response = await twitchHttp.post(
                `https://api.twitch.tv/helix/clips?broadcaster_id=${encodeURIComponent(broadcasterId)}`,
                {},
                { headers }
            );
            return res.json(response.data?.data?.[0] || {});
        } catch (error) {
            console.error('[Twitch] Clip Error:', error.response?.data || error.message);
            return sendError(res, error.response?.status || 500, error.response?.data?.message || error.message);
        }
    });

    // TWITCH AD SCHEDULE ENDPOINT
    router.get('/api/twitch/ads', async (req, res) => {
        const { broadcasterId } = req.query;
        if (!broadcasterId || broadcasterId === 'null' || broadcasterId === 'undefined') {
            return res.status(400).json({ error: 'Missing or invalid broadcasterId', unauthenticated: false });
        }

        const headers = getUserAuthHeaders();
        if (!headers) {
            return res.json({ error: 'Twitch API credentials not configured', unauthenticated: true });
        }

        try {
            const response = await twitchHttp.get(
                `https://api.twitch.tv/helix/channels/ads?broadcaster_id=${encodeURIComponent(broadcasterId)}`,
                { headers }
            );
            return res.json(response.data);
        } catch (error) {
            const statusCode = error.response?.status || 500;
            const errorMessage = error.response?.data?.message || error.message;
            return res.json({
                error: errorMessage,
                unauthenticated: statusCode === 401 || statusCode === 403,
                status: statusCode
            });
        }
    });

    // TWITCH USERINFO ENDPOINT (Rich Viewer Card: Helix + IVR fallback so profiles work even without login)
    router.get('/api/twitch/userinfo', async (req, res) => {
        const { broadcasterId, userId, broadcasterLogin, userLogin } = req.query;
        const headers = getUserAuthHeaders();
        const cleanUserLogin = String(userLogin || '').trim().replace(/^@/, '').toLowerCase();
        const cleanBroadcasterLogin = String(broadcasterLogin || '').trim().replace(/^#/, '').toLowerCase();

        if (!userId && !cleanUserLogin) {
            return res.json({ profilePic: null, followDate: null });
        }

        try {
            const helixUserPromise = (headers && (userId || cleanUserLogin))
                ? twitchHttp.get(
                    userId
                        ? `https://api.twitch.tv/helix/users?id=${encodeURIComponent(userId)}`
                        : `https://api.twitch.tv/helix/users?login=${encodeURIComponent(cleanUserLogin)}`,
                    { headers, timeout: 4500 }
                ).then(r => r.data?.data?.[0] || null).catch(() => null)
                : Promise.resolve(null);

            const ivrUserPromise = (cleanUserLogin || userId)
                ? twitchHttp.get(
                    cleanUserLogin
                        ? `https://api.ivr.fi/v2/twitch/user?login=${encodeURIComponent(cleanUserLogin)}`
                        : `https://api.ivr.fi/v2/twitch/user?id=${encodeURIComponent(userId)}`,
                    { headers: { 'User-Agent': 'CombinedChat/1.0' }, timeout: 4500 }
                ).then(r => (Array.isArray(r.data) ? r.data[0] : r.data) || null).catch(() => null)
                : Promise.resolve(null);

            const helixFollowPromise = (headers && broadcasterId && userId)
                ? twitchHttp.get(
                    `https://api.twitch.tv/helix/channels/followers?broadcaster_id=${encodeURIComponent(broadcasterId)}&user_id=${encodeURIComponent(userId)}`,
                    { headers, timeout: 4500 }
                ).then(r => ({ ok: true, followedAt: r.data?.data?.[0]?.followed_at || null }))
                 .catch(() => ({ ok: false, followedAt: null }))
                : Promise.resolve({ ok: false, followedAt: null });

            const ivrSubagePromise = (cleanBroadcasterLogin && cleanUserLogin)
                ? twitchHttp.get(
                    `https://api.ivr.fi/v2/twitch/subage/${encodeURIComponent(cleanUserLogin)}/${encodeURIComponent(cleanBroadcasterLogin)}`,
                    { headers: { 'User-Agent': 'CombinedChat/1.0' }, timeout: 4500 }
                ).then(r => r.data || null).catch(() => null)
                : Promise.resolve(null);

            const [helixUser, ivrUser, helixFollow, ivrSubage] = await Promise.all([
                helixUserPromise,
                ivrUserPromise,
                helixFollowPromise,
                ivrSubagePromise
            ]);

            const followDate = helixFollow.followedAt || ivrSubage?.followedAt || null;
            const followHidden = !followDate && (Boolean(ivrSubage?.statusHidden) || !helixFollow.ok);

            const roles = [];
            const bType = helixUser?.broadcaster_type || '';
            if (ivrUser?.roles?.isStaff) roles.push('Staff');
            if (ivrUser?.roles?.isPartner || bType === 'partner') roles.push('Partner');
            else if (ivrUser?.roles?.isAffiliate || bType === 'affiliate') roles.push('Affiliate');
            if (ivrUser?.verifiedBot) roles.push('Verified Bot');

            const subInfo = ivrSubage && (ivrSubage.cumulative?.months || ivrSubage.meta)
                ? {
                    months: ivrSubage.cumulative?.months || 0,
                    streak: ivrSubage.streak?.months || 0,
                    tier: ivrSubage.meta?.tier || '',
                    type: ivrSubage.meta?.type || '',
                    isFounder: Boolean(ivrSubage.meta?.giftMeta ? false : ivrSubage.founder)
                }
                : null;

            return res.json({
                login: helixUser?.login || ivrUser?.login || cleanUserLogin || '',
                displayName: helixUser?.display_name || ivrUser?.displayName || '',
                profilePic: helixUser?.profile_image_url || ivrUser?.logo || null,
                banner: ivrUser?.banner || helixUser?.offline_image_url || null,
                bio: helixUser?.description || ivrUser?.bio || '',
                createdAt: helixUser?.created_at || ivrUser?.createdAt || null,
                followers: typeof ivrUser?.followers === 'number' ? ivrUser.followers : null,
                chatColor: ivrUser?.chatColor || null,
                banned: Boolean(ivrUser?.banned),
                roles,
                followDate,
                followHidden,
                subInfo
            });
        } catch (err) {
            console.error('[Twitch] Userinfo error:', err.message);
            return sendError(res, 500, err.message);
        }
    });

    // TWITCH BANNED USERS ENDPOINT
    router.get('/api/twitch/banned', async (req, res) => {
        const { broadcasterId } = req.query;
        const headers = getUserAuthHeaders();
        if (!broadcasterId || !headers) {
            return sendError(res, 400, 'Missing broadcasterId or Twitch authorization');
        }

        try {
            const response = await twitchHttp.get(
                `https://api.twitch.tv/helix/moderation/banned?broadcaster_id=${encodeURIComponent(broadcasterId)}&first=100`,
                { headers }
            );
            return res.json(response.data);
        } catch (err) {
            console.error('[Twitch] Banned Fetch Error:', err.response?.data || err.message);
            return sendError(res, err.response?.status || 500, err.response?.data?.message || err.message);
        }
    });

    // TWITCH CHANNEL INFO & UPDATE ENDPOINTS
    router.get('/api/twitch/channel', async (req, res) => {
        const { broadcasterId } = req.query;
        const headers = getUserAuthHeaders();
        if (!broadcasterId || !headers) {
            return sendError(res, 400, 'Missing parameters or token');
        }

        try {
            const response = await twitchHttp.get(
                `https://api.twitch.tv/helix/channels?broadcaster_id=${encodeURIComponent(broadcasterId)}`,
                { headers }
            );
            return res.json(response.data?.data?.[0] || {});
        } catch (err) {
            return sendError(res, err.response?.status || 500, err.response?.data?.message || err.message);
        }
    });

    router.patch('/api/twitch/channel', requireSameOrigin, async (req, res) => {
        const { broadcasterId, title, game_id } = req.body || {};
        const headers = getUserAuthHeaders({ 'Content-Type': 'application/json' });
        if (!broadcasterId || !headers) {
            return sendError(res, 400, 'Missing parameters or token');
        }

        try {
            const payload = {};
            if (title !== undefined) payload.title = title;
            if (game_id !== undefined) payload.game_id = game_id;

            const response = await twitchHttp.patch(
                `https://api.twitch.tv/helix/channels?broadcaster_id=${encodeURIComponent(broadcasterId)}`,
                payload,
                { headers, validateStatus: () => true }
            );

            if (response.status === 204 || response.status === 200) {
                return res.json({ success: true });
            }
            return sendError(res, response.status, response.data?.message || 'Failed to update channel');
        } catch (err) {
            console.error('[Twitch] PATCH /channels error:', err.message);
            return sendError(res, 500, err.message);
        }
    });

    router.get('/api/twitch/search-categories', async (req, res) => {
        const { query } = req.query;
        const headers = getUserAuthHeaders();
        if (!query || !headers) {
            return sendError(res, 400, 'Missing query or token');
        }

        try {
            const response = await twitchHttp.get(
                `https://api.twitch.tv/helix/search/categories?query=${encodeURIComponent(query)}`,
                { headers }
            );
            return res.json(response.data);
        } catch (err) {
            return sendError(res, err.response?.status || 500, err.response?.data?.message || err.message);
        }
    });

    router.get('/api/twitch/search-channels', async (req, res) => {
        const { query } = req.query;
        const headers = getUserAuthHeaders();
        if (!query || !headers) return res.json({ data: [] });

        try {
            const searchRes = await twitchHttp.get(
                `https://api.twitch.tv/helix/search/channels?query=${encodeURIComponent(query)}&first=10`,
                { headers }
            );
            const channels = searchRes.data?.data || [];
            if (!channels.length) return res.json({ data: [] });

            const userIds = channels.map(c => `user_id=${encodeURIComponent(c.id)}`).join('&');
            const streamRes = await twitchHttp.get(
                `https://api.twitch.tv/helix/streams?${userIds}`,
                { headers }
            );

            const viewerMap = new Map();
            for (const stream of streamRes.data?.data || []) {
                viewerMap.set(stream.user_id, stream.viewer_count);
            }

            const enrichedData = channels
                .map(c => ({ ...c, viewer_count: viewerMap.get(c.id) || 0 }))
                .filter(c => c.viewer_count > 0)
                .sort((a, b) => b.viewer_count - a.viewer_count);

            return res.json({ data: enrichedData });
        } catch (err) {
            console.error('[Twitch] Channel Search error:', err.message);
            return res.json({ data: [] });
        }
    });

    // TWITCH RAID ENDPOINTS
    router.post('/api/twitch/raid', requireSameOrigin, async (req, res) => {
        const { broadcasterId, targetUsername } = req.body || {};
        const headers = getUserAuthHeaders();
        if (!broadcasterId || !targetUsername || !headers) {
            return sendError(res, 400, 'Missing parameters or token');
        }

        try {
            const userRes = await twitchHttp.get(
                `https://api.twitch.tv/helix/users?login=${encodeURIComponent(targetUsername)}`,
                { headers }
            );
            const targetId = userRes.data?.data?.[0]?.id;
            if (!targetId) {
                return sendError(res, 404, 'Target user not found');
            }

            const raidRes = await twitchHttp.post(
                `https://api.twitch.tv/helix/raids?from_broadcaster_id=${encodeURIComponent(broadcasterId)}&to_broadcaster_id=${encodeURIComponent(targetId)}`,
                null,
                { headers }
            );
            return res.json(raidRes.data);
        } catch (err) {
            return sendError(res, err.response?.status || 500, err.response?.data?.message || err.message);
        }
    });

    router.delete('/api/twitch/raid', requireSameOrigin, async (req, res) => {
        const { broadcasterId } = req.body || {};
        const headers = getUserAuthHeaders();
        if (!broadcasterId || !headers) {
            return sendError(res, 400, 'Missing parameters or token');
        }

        try {
            const response = await twitchHttp.delete(
                `https://api.twitch.tv/helix/raids?broadcaster_id=${encodeURIComponent(broadcasterId)}`,
                { headers, validateStatus: () => true }
            );
            if (response.status === 204 || response.status === 200) {
                return res.json({ success: true });
            }
            return sendError(res, response.status, response.data?.message || 'Failed to cancel raid');
        } catch (err) {
            return sendError(res, 500, err.message);
        }
    });

    return router;
}

module.exports = createTwitchRouter;

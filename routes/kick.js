const express = require('express');
const crypto = require('crypto');
const { updateEnvVars } = require('../services/envStore');
const { escapeHtml, requireSameOrigin } = require('../services/security');
const {
    kickHttp,
    kickAuthedRequest,
    kickChannelCache,
    kickAuthStates,
    fetchKickJson,
    fetchKickChannelData,
    fetchKickChannelSubBadges,
    fetchKickAvatar
} = require('../services/kickApi');

function base64UrlEncode(buf) {
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function createKickRouter(io) {
    const router = express.Router();

    function sendError(res, status, message) {
        return res.status(status).json({ error: message, message });
    }

    // KICK OAUTH URL GENERATION
    router.get('/api/kick/auth/url', (req, res) => {
        const clientId = process.env.KICK_CLIENT_ID;
        if (!clientId) {
            return sendError(res, 400, 'KICK_CLIENT_ID is not configured in .env');
        }

        const protocol = String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0].trim();
        const host = req.headers.host;
        const redirectUri = process.env.KICK_REDIRECT_URI || `${protocol}://${host}/api/kick-oauth/callback`;
        const state = crypto.randomBytes(16).toString('hex');

        const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
        const codeChallenge = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());

        kickAuthStates.set(state, { codeVerifier, redirectUri });

        const scopes = 'user:read channel:read channel:write chat:write';
        const authUrl = `https://id.kick.com/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(scopes)}&state=${encodeURIComponent(state)}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=S256`;

        return res.json({ url: authUrl, redirectUri });
    });

    // KICK OAUTH CALLBACK (strict state validation + escaped errors + fragment redirect)
    router.get('/api/kick-oauth/callback', async (req, res) => {
        const { code, state, error, error_description } = req.query;
        if (error) {
            const safeMsg = escapeHtml(error_description || error);
            return res.status(400).send(
                `<html><body style="background:#121212;color:white;font-family:sans-serif;padding:20px;"><h2 style="color:#ff5555">Authorization Failed</h2><p>${safeMsg}</p></body></html>`
            );
        }
        if (!code || !state) {
            return res.status(400).send('Missing code or state');
        }

        const stateData = kickAuthStates.get(String(state));
        if (!stateData) {
            return res.status(400).send(
                '<html><body style="background:#121212;color:white;font-family:sans-serif;padding:20px;"><h2 style="color:#ff5555">Invalid or Expired OAuth State</h2><p>Please close this window and click Authorize Kick again.</p></body></html>'
            );
        }
        kickAuthStates.delete(String(state));

        const clientId = process.env.KICK_CLIENT_ID;
        const clientSecret = process.env.KICK_CLIENT_SECRET || '';
        if (!clientId) {
            return res.status(500).send('KICK_CLIENT_ID is not configured on the server');
        }

        try {
            const bodyParams = new URLSearchParams();
            bodyParams.append('grant_type', 'authorization_code');
            bodyParams.append('client_id', clientId);
            if (clientSecret) bodyParams.append('client_secret', clientSecret);
            bodyParams.append('code', String(code));
            bodyParams.append('redirect_uri', stateData.redirectUri);
            bodyParams.append('code_verifier', stateData.codeVerifier);

            const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
            if (clientSecret) {
                headers.Authorization = 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
            }

            const tokenRes = await kickHttp.post('https://id.kick.com/oauth/token', bodyParams.toString(), { headers });
            const tokenData = tokenRes.data;

            if (!tokenData?.access_token) {
                throw new Error(tokenData?.error || 'No access_token returned');
            }

            let resolvedUsername = process.env.KICK_USERNAME || '';
            try {
                const uRes = await kickHttp.get('https://api.kick.com/public/v1/users', {
                    headers: { 'Authorization': `Bearer ${tokenData.access_token}`, 'Accept': 'application/json' }
                });
                const uData = uRes.data;
                const u = Array.isArray(uData?.data) ? uData.data[0] : (uData?.data || uData);
                if (u && (u.username || u.name)) {
                    resolvedUsername = u.username || u.name;
                }
            } catch (e) {}

            const envUpdates = { KICK_ACCESS_TOKEN: tokenData.access_token };
            if (tokenData.refresh_token) envUpdates.KICK_REFRESH_TOKEN = tokenData.refresh_token;
            if (resolvedUsername) envUpdates.KICK_USERNAME = resolvedUsername;
            await updateEnvVars(envUpdates);

            // Use URL fragment (#) so tokens are not sent in Referer headers or logged in server access logs
            return res.redirect(
                `/kick-callback.html#token=${encodeURIComponent(tokenData.access_token)}&username=${encodeURIComponent(resolvedUsername)}`
            );
        } catch (err) {
            console.error('[Kick Auth Error]:', err.response?.status, err.response?.data || err.message);
            const rawDetail = err.response?.data
                ? (typeof err.response.data === 'object' ? JSON.stringify(err.response.data, null, 2) : String(err.response.data))
                : err.message;
            const safeDetail = escapeHtml(rawDetail);
            const status = err.response?.status || 500;
            return res.status(500).send(
                `<html><body style="background:#121212;color:white;font-family:sans-serif;padding:20px;"><h2 style="color:#ff5555">Token Exchange Failed</h2><p style="color:#aaa;">Details from Kick API (Status ${escapeHtml(status)}):</p><pre style="background:#222;padding:15px;border-radius:6px;color:#ffaa00;overflow-x:auto;">${safeDetail}</pre></body></html>`
            );
        }
    });

    router.post('/api/kick/auth/restore', requireSameOrigin, async (req, res) => {
        const { token, username } = req.body || {};
        if (!token || typeof token !== 'string' || !token.trim()) {
            return sendError(res, 400, 'Token is required');
        }

        const updates = { KICK_ACCESS_TOKEN: token.trim() };
        if (username && typeof username === 'string') {
            updates.KICK_USERNAME = username.trim();
        }
        await updateEnvVars(updates);
        return res.json({ success: true });
    });

    router.get('/api/kick/auth/status', async (req, res) => {
        const hasToken = !!process.env.KICK_ACCESS_TOKEN;
        if (!hasToken) return res.json({ authorized: false });

        if (process.env.KICK_USERNAME) {
            return res.json({ authorized: true, username: process.env.KICK_USERNAME, displayName: process.env.KICK_USERNAME });
        }

        try {
            const chanRes = await kickAuthedRequest({ method: 'GET', url: 'https://api.kick.com/public/v1/channels' });
            const firstChan = chanRes.data?.data?.[0];
            if (firstChan?.slug) {
                process.env.KICK_USERNAME = firstChan.slug;
                return res.json({ authorized: true, username: firstChan.slug, displayName: firstChan.slug });
            }

            const userRes = await kickAuthedRequest({ method: 'GET', url: 'https://api.kick.com/public/v1/users' });
            const uData = userRes.data;
            const user = Array.isArray(uData?.data) ? uData.data[0] : (uData?.data || uData);
            if (user && (user.username || user.name)) {
                const name = user.username || user.name;
                process.env.KICK_USERNAME = name;
                return res.json({ authorized: true, username: name, displayName: user.name || name });
            }
            return res.json({ authorized: true, username: process.env.KICK_CHANNEL_NAME || 'Kick User' });
        } catch (e) {
            return res.json({ authorized: hasToken, username: process.env.KICK_USERNAME || process.env.KICK_CHANNEL_NAME || 'Authorized' });
        }
    });

    router.post('/api/kick/auth/logout', requireSameOrigin, async (req, res) => {
        await updateEnvVars({ KICK_ACCESS_TOKEN: '', KICK_REFRESH_TOKEN: '', KICK_USERNAME: '' });
        return res.json({ success: true });
    });

    // KICK CHANNEL INFO & TITLE MANAGEMENT
    router.get('/api/kick/channel', async (req, res) => {
        let channelSlug = req.query.channel || process.env.KICK_USERNAME || process.env.KICK_CHANNEL_NAME || '';

        if (process.env.KICK_ACCESS_TOKEN && (!channelSlug || channelSlug === 'Kick User' || channelSlug === 'Kick Streamer')) {
            try {
                const chanRes = await kickAuthedRequest({ method: 'GET', url: 'https://api.kick.com/public/v1/channels' });
                const firstChan = chanRes.data?.data?.[0];
                if (firstChan?.slug) {
                    channelSlug = firstChan.slug;
                    process.env.KICK_USERNAME = firstChan.slug;
                }
            } catch (e) {}
        }

        if (!channelSlug) {
            return sendError(res, 400, 'Channel slug required');
        }

        const lower = String(channelSlug).toLowerCase();
        const cached = kickChannelCache.get(lower);

        try {
            const data = (await fetchKickChannelData(lower)) || {};
            const live = data.livestream;
            const prev = data.previous_livestreams?.length ? data.previous_livestreams[0] : null;
            const recentCat = data.recent_categories?.length ? data.recent_categories[0] : null;

            return res.json({
                title: live?.session_title || cached?.title || prev?.session_title || data.title || '',
                category_name: live?.categories?.[0]?.name || cached?.category_name || prev?.categories?.[0]?.name || recentCat?.name || data.category?.name || '',
                category_id: live?.categories?.[0]?.id || cached?.category_id || prev?.categories?.[0]?.id || recentCat?.id || data.category?.id || '',
                is_live: !!live
            });
        } catch (e) {
            console.error(`[Kick Channel Error] for ${channelSlug}:`, e.message);
            return res.json({
                title: cached?.title || '',
                category_name: cached?.category_name || '',
                category_id: cached?.category_id || '',
                is_live: false
            });
        }
    });

    router.get('/api/kick/categories/search', async (req, res) => {
        const query = req.query.q || req.query.query || '';
        if (!query) return res.json({ data: [] });

        try {
            const body = await fetchKickJson(`https://kick.com/api/v1/subcategories?q=${encodeURIComponent(query)}`, 6000);
            const items = body?.data || (Array.isArray(body) ? body : []);
            const formatted = items.map(c => {
                let imgUrl = 'https://kick.com/img/kick-logo.svg';
                if (c.banner) {
                    if (typeof c.banner === 'string') imgUrl = c.banner.split(' ')[0];
                    else if (c.banner.url) imgUrl = c.banner.url;
                    else if (c.banner.src) imgUrl = c.banner.src;
                    else if (typeof c.banner.responsive === 'string') imgUrl = c.banner.responsive.split(' ')[0];
                }
                return { id: c.id, name: c.name, box_art_url: imgUrl };
            });
            return res.json({ data: formatted });
        } catch (e) {
            console.error('[Kick Category Search Error]:', e.message);
            return res.json({ data: [] });
        }
    });

    router.patch('/api/kick/channel', requireSameOrigin, async (req, res) => {
        const { title, category_id, category_name } = req.body || {};
        if (!process.env.KICK_ACCESS_TOKEN) {
            return sendError(res, 400, 'Kick access token missing. Please authorize Kick first!');
        }

        try {
            const payload = {};
            if (title !== undefined && title !== '') payload.stream_title = title;
            if (category_id !== undefined && category_id !== '') payload.category_id = parseInt(category_id, 10);

            const response = await kickAuthedRequest({
                method: 'PATCH',
                url: 'https://api.kick.com/public/v1/channels',
                data: payload,
                headers: { 'Content-Type': 'application/json' }
            });

            const channelSlug = (process.env.KICK_USERNAME || process.env.KICK_CHANNEL_NAME || 'mychannel').toLowerCase();
            const currentCache = kickChannelCache.get(channelSlug) || {};
            kickChannelCache.set(channelSlug, {
                title: title !== undefined ? title : currentCache.title,
                category_name: category_name !== undefined ? category_name : currentCache.category_name,
                category_id: category_id !== undefined ? category_id : currentCache.category_id
            });

            return res.json({ success: true, data: response.data });
        } catch (err) {
            console.error('[Kick Update Channel Error]:', err.response?.data || err.message);
            return sendError(res, err.response?.status || 500, err.response?.data?.message || err.message);
        }
    });

    // KICK MODERATION ENDPOINT
    router.post('/api/kick/moderate', requireSameOrigin, async (req, res) => {
        const { action, targetUserId, username, messageId, duration, reason, channel } = req.body || {};
        if (!process.env.KICK_ACCESS_TOKEN) {
            return sendError(res, 401, 'Kick access token missing. Please authorize Kick first!');
        }

        try {
            let authorizedUsername = process.env.KICK_USERNAME || null;
            if (!authorizedUsername) {
                try {
                    const userRes = await kickAuthedRequest({ method: 'GET', url: 'https://api.kick.com/public/v1/users' });
                    const uData = userRes.data;
                    const u = Array.isArray(uData?.data) ? uData.data[0] : (uData?.data || uData);
                    authorizedUsername = u?.username || u?.name || null;
                } catch (e) {}
            }

            if (channel && authorizedUsername && channel.toLowerCase() !== authorizedUsername.toLowerCase()) {
                return sendError(
                    res,
                    403,
                    `Moderation failed: You are authorized as '${authorizedUsername}', but currently viewing channel '${channel}'. You can only moderate your own channel.`
                );
            }

            if (action === 'delete') {
                if (!messageId) return sendError(res, 400, 'Message ID required for deletion');
                const encMsgId = encodeURIComponent(messageId);
                let success = false;
                let lastError = null;

                for (const url of [
                    `https://api.kick.com/public/v1/chat/messages/${encMsgId}`,
                    `https://api.kick.com/public/v1/moderation/messages/${encMsgId}`
                ]) {
                    try {
                        await kickAuthedRequest({ method: 'DELETE', url });
                        success = true;
                        break;
                    } catch (e) {
                        lastError = e;
                    }
                }

                if (!success) {
                    const errMsg = lastError?.response?.data?.message || lastError?.response?.data?.error || 'Failed to delete message. Make sure you are authorized as a moderator/owner of this channel.';
                    return sendError(res, lastError?.response?.status || 403, errMsg);
                }

                io.emit('kickMessageDeleted', { username, messageId });
                return res.json({ success: true });
            } else if (action === 'timeout' || action === 'ban') {
                const timeoutSecs = action === 'timeout' ? (parseInt(duration, 10) || 600) : undefined;
                const payload = {
                    banned_user_id: targetUserId || username,
                    reason: reason || 'Moderated via CombinedChat'
                };
                if (timeoutSecs) payload.duration = timeoutSecs;

                let success = false;
                let lastError = null;

                for (const url of [
                    'https://api.kick.com/public/v1/moderation/bans',
                    'https://api.kick.com/public/v1/channels/bans'
                ]) {
                    try {
                        await kickAuthedRequest({
                            method: 'POST',
                            url,
                            data: payload,
                            headers: { 'Content-Type': 'application/json' }
                        });
                        success = true;
                        break;
                    } catch (e) {
                        lastError = e;
                    }
                }

                if (!success) {
                    const errMsg = lastError?.response?.data?.message || lastError?.response?.data?.error || `Failed to ${action} user. Make sure you are authorized as a moderator/owner of this channel.`;
                    return sendError(res, lastError?.response?.status || 403, errMsg);
                }

                io.emit(action === 'timeout' ? 'kickTimeout' : 'kickBan', { username, duration: timeoutSecs });
                return res.json({ success: true });
            }

            return sendError(res, 400, 'Invalid moderation action');
        } catch (err) {
            console.error('[Kick Moderate Error]:', err.response?.data || err.message);
            return sendError(res, err.response?.status || 500, err.response?.data?.message || 'Kick moderation failed');
        }
    });

    // KICK USER INFO, BADGES & AVATAR
    router.get('/api/kick/userinfo', async (req, res) => {
        const { channel, username } = req.query;
        if (!channel || !username) {
            return sendError(res, 400, 'Missing channel or username');
        }

        try {
            let userLookupOk = false;
            const [userInChannel, userChannel] = await Promise.all([
                fetchKickJson(
                    `https://kick.com/api/v2/channels/${encodeURIComponent(channel)}/users/${encodeURIComponent(username)}`,
                    6000
                ).then((res) => {
                    if (res && (res.id || res.username || 'following_since' in res)) userLookupOk = true;
                    return res || {};
                }).catch(() => ({})),
                fetchKickJson(
                    `https://kick.com/api/v2/channels/${encodeURIComponent(username)}`,
                    5000
                ).catch(() => ({}))
            ]);

            const data = userInChannel || {};
            const ch = userChannel || {};
            const roles = [];
            if (data.is_staff) roles.push('Staff');
            if (data.is_channel_owner) roles.push('Owner');
            if (data.is_moderator) roles.push('Mod');
            if (ch.verified) roles.push('Verified');

            return res.json({
                username: data.username || ch.user?.username || username,
                slug: data.slug || ch.slug || String(username).toLowerCase(),
                profilePic: data.profile_pic || ch.user?.profile_pic || null,
                banner: ch.banner_image?.url || ch.offline_banner_image?.src || null,
                bio: ch.user?.bio || '',
                followers: typeof ch.followers_count === 'number' ? ch.followers_count : (typeof ch.followersCount === 'number' ? ch.followersCount : null),
                isLive: Boolean(ch.livestream && ch.livestream.is_live),
                followingSince: data.following_since || null,
                followUnavailable: !data.following_since && !userLookupOk,
                subscribedFor: data.subscribed_for || 0,
                createdAt: data.created_at || ch.user?.created_at || null,
                isModerator: Boolean(data.is_moderator),
                isChannelOwner: Boolean(data.is_channel_owner),
                isBanned: Boolean(data.banned),
                roles
            });
        } catch (e) {
            console.error(`[Kick UserInfo Error] for ${username} in ${channel}:`, e.message);
            return res.json({ profilePic: null, followingSince: null, followUnavailable: true, subscribedFor: 0, createdAt: null, roles: [] });
        }
    });

    router.get('/api/kick/badges/:channel', async (req, res) => {
        const { channel } = req.params;
        if (!channel) return res.status(400).json({ error: 'Missing channel parameter', badges: [] });

        try {
            const badges = await fetchKickChannelSubBadges(channel);
            return res.json({ channel, badges: badges || [] });
        } catch (e) {
            console.error(`[Kick Badges] Error fetching badges for ${channel}:`, e.message);
            return res.json({ channel, badges: [] });
        }
    });

    router.get('/api/kick-avatar/:username', async (req, res) => {
        const url = await fetchKickAvatar(req.params.username);
        return res.json({ url });
    });

    return router;
}

module.exports = createKickRouter;

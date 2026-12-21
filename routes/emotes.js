const express = require('express');
const {
    fetchGlobalThirdPartyEmotes,
    fetchTwitchChannelThirdPartyEmotes,
    fetchKickChannelThirdPartyEmotes
} = require('../services/emotes');

function createEmotesRouter() {
    const router = express.Router();

    router.get('/api/emotes/global', async (_req, res) => {
        try {
            const emotes = await fetchGlobalThirdPartyEmotes();
            res.setHeader('Cache-Control', 'public, max-age=300');
            return res.json({ emotes });
        } catch (err) {
            console.warn('[Emotes] Global fetch failed:', err.message);
            return res.json({ emotes: [] });
        }
    });

    router.get('/api/emotes/twitch/:channel', async (req, res) => {
        const channel = String(req.params.channel || '').trim();
        const roomId = req.query.roomId ? String(req.query.roomId).trim() : null;
        if (!channel || channel === 'null' || channel === 'undefined') {
            return res.status(400).json({ error: 'Invalid channel', emotes: [] });
        }

        try {
            const result = await fetchTwitchChannelThirdPartyEmotes(channel, roomId);
            res.setHeader('Cache-Control', 'public, max-age=180');
            return res.json(result);
        } catch (err) {
            console.warn(`[Emotes] Twitch fetch failed for ${channel}:`, err.message);
            return res.json({ roomId: roomId || null, channel, providers: {}, emotes: [] });
        }
    });

    router.get('/api/emotes/kick/:slug', async (req, res) => {
        const slug = String(req.params.slug || '').trim().toLowerCase();
        if (!slug || !/^[a-z0-9_-]{2,32}$/.test(slug)) {
            return res.status(400).json({ error: 'Invalid Kick channel', emotes: [] });
        }

        try {
            const result = await fetchKickChannelThirdPartyEmotes(slug);
            res.setHeader('Cache-Control', 'public, max-age=180');
            return res.json(result);
        } catch (err) {
            console.warn(`[Emotes] Kick fetch failed for ${slug}:`, err.message);
            return res.json({ userId: null, slug, providers: {}, emotes: [] });
        }
    });

    return router;
}

module.exports = createEmotesRouter;

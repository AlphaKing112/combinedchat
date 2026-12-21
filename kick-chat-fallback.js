const { EventEmitter } = require('events');
const crypto = require('crypto');
const WebSocket = require('ws');
const { getGotScraping, fetchKickJson, fetchKickChannelData } = require('./services/kickApi');

const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9'
};

/**
 * Kick live chat client using Kick's Centrifugo realtime WebSocket architecture
 * (negotiated via web.kick.com/api/v1/realtime) with automatic token refresh and polling fallback.
 */
class KickChatFallback extends EventEmitter {
    constructor(channelSlug, chatroomId = null, channelId = null) {
        super();
        this.channelSlug = channelSlug;
        this.chatroomId = chatroomId;
        this.channelId = channelId;
        this.ws = null;
        this.isConnected = false;
        this.manuallyDisconnected = false;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 5000;
        this.pollingInterval = null;
        this.reconnectTimeout = null;
        this.tokenRefreshTimeout = null;
        this.clientId = crypto.randomUUID();
        this.cmdId = 1;
        this.seenMessageIds = new Set();
        this.pollSeeded = false;
    }

    nextCmdId() {
        return this.cmdId++;
    }

    async connect() {
        if (this.manuallyDisconnected) return;

        try {
            console.log(`[KickChat] Connecting to ${this.channelSlug}...`);
            const success = await this.tryCentrifugoWebSocket();
            if (!success && !this.manuallyDisconnected) {
                console.log(`[KickChat] Realtime WebSocket unavailable, falling back to polling for ${this.channelSlug}`);
                await this.startPolling();
            }
        } catch (error) {
            if (this.manuallyDisconnected) return;
            console.error(`[KickChat] Connection error for ${this.channelSlug}:`, error.message);
            await this.startPolling();
        }
    }

    async fetchJsonWithFallback(url, timeoutMs = 8000) {
        return fetchKickJson(url, timeoutMs);
    }

    async getChannelInfo() {
        try {
            if (this.chatroomId && this.channelId) {
                return { chatroom_id: this.chatroomId, channel_id: this.channelId };
            }

            const data = await fetchKickChannelData(this.channelSlug);
            if (!data) return null;

            const chatroomId = this.chatroomId || data.chatroom?.id || data.chatroom_id || null;
            const channelId = this.channelId || data.id || null;
            if (chatroomId) this.chatroomId = chatroomId;
            if (channelId) this.channelId = channelId;

            if (!chatroomId) return null;

            return {
                chatroom_id: chatroomId,
                channel_id: channelId,
                followers: data.followersCount || data.followers_count,
                viewers: data.livestream?.viewer_count || 0
            };
        } catch (error) {
            console.error(`[KickChat] Error getting channel info for ${this.channelSlug}:`, error.message);
            return null;
        }
    }

    async fetchCentrifugoToken() {
        const gotScraping = await getGotScraping();
        const authRes = await gotScraping({
            url: 'https://web.kick.com/api/v1/realtime/auth/connection',
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'origin': 'https://kick.com',
                'referer': `https://kick.com/${this.channelSlug}`
            },
            body: JSON.stringify({ client_id: this.clientId }),
            responseType: 'json',
            throwHttpErrors: false,
            timeout: { request: 8000 }
        });
        return authRes.body?.data?.token || null;
    }

    async negotiateCentrifugoConnection(channelId) {
        const gotScraping = await getGotScraping();
        const commonHeaders = {
            'content-type': 'application/json',
            'origin': 'https://kick.com',
            'referer': `https://kick.com/${this.channelSlug}`
        };

        const connPromise = channelId
            ? gotScraping({
                url: `https://web.kick.com/api/v1/realtime/channels/${encodeURIComponent(channelId)}/chat/connection`,
                method: 'POST',
                headers: commonHeaders,
                body: JSON.stringify({
                    client: { id: this.clientId, type: 'web' },
                    capabilities: {
                        accepted_providers: [{ provider: 'centrifugo' }]
                    }
                }),
                responseType: 'json',
                throwHttpErrors: false,
                timeout: { request: 8000 }
            }).catch(() => null)
            : Promise.resolve(null);

        const [connRes, token] = await Promise.all([connPromise, this.fetchCentrifugoToken()]);

        const wsUrl = connRes?.body?.data?.connections?.[0]?.credentials?.url
            || 'wss://realtime.us-east-1.platform.kick.com/connection/websocket';

        return { wsUrl, token };
    }

    async tryCentrifugoWebSocket() {
        try {
            const channelInfo = await this.getChannelInfo();
            if (this.manuallyDisconnected) return false;
            if (!channelInfo?.chatroom_id) {
                console.log(`[KickChat] No chatroom_id found for ${this.channelSlug}`);
                return false;
            }

            const { wsUrl, token } = await this.negotiateCentrifugoConnection(channelInfo.channel_id);
            if (this.manuallyDisconnected) return false;
            if (!token) {
                console.log(`[KickChat] Failed to acquire Centrifugo connection token for ${this.channelSlug}`);
                return false;
            }

            this.cleanupWebSocket();

            const ws = new WebSocket(wsUrl, {
                headers: {
                    'Origin': 'https://kick.com',
                    'User-Agent': DEFAULT_HEADERS['User-Agent']
                }
            });
            this.ws = ws;

            return new Promise((resolve) => {
                let settled = false;
                const finish = (val) => {
                    if (!settled) {
                        settled = true;
                        clearTimeout(timeout);
                        resolve(val);
                    }
                };

                const timeout = setTimeout(() => {
                    console.log(`[KickChat] WebSocket handshake timeout for ${this.channelSlug}`);
                    try { ws.terminate(); } catch (e) {}
                    finish(false);
                }, 10000);

                const connectCmdId = this.nextCmdId();
                let subscribeCmdId = null;

                ws.on('open', () => {
                    if (this.manuallyDisconnected || this.ws !== ws) {
                        try { ws.close(); } catch (e) {}
                        finish(false);
                        return;
                    }
                    ws.send(JSON.stringify({
                        id: connectCmdId,
                        connect: { token, name: 'js' }
                    }));
                });

                ws.on('message', (raw) => {
                    if (this.manuallyDisconnected) return;

                    // Centrifugo frames may contain multiple newline-delimited JSON objects
                    const lines = raw.toString().split('\n').filter(Boolean);
                    for (const line of lines) {
                        let msg;
                        try {
                            msg = JSON.parse(line);
                        } catch (e) {
                            continue;
                        }

                        // Centrifugo keepalive ping {} -> must reply {}
                        if (msg && typeof msg === 'object' && Object.keys(msg).length === 0) {
                            if (ws.readyState === WebSocket.OPEN) {
                                ws.send('{}');
                            }
                            continue;
                        }

                        // Connect ACK -> subscribe to chatroom v2 + schedule token refresh
                        if (msg.id === connectCmdId && msg.connect) {
                            subscribeCmdId = this.nextCmdId();
                            ws.send(JSON.stringify({
                                id: subscribeCmdId,
                                subscribe: { channel: `chatrooms.${this.chatroomId}.v2` }
                            }));

                            const ttlSec = parseInt(msg.connect.ttl, 10);
                            if (ttlSec > 180) {
                                this.scheduleTokenRefresh((ttlSec - 120) * 1000);
                            }
                            continue;
                        }

                        // Subscribe ACK -> connection is genuinely live; only NOW reset reconnectAttempts!
                        if (subscribeCmdId && msg.id === subscribeCmdId) {
                            if (msg.error) {
                                console.error(`[KickChat] Subscribe error for ${this.channelSlug}:`, msg.error.message || msg.error);
                                finish(false);
                            } else {
                                console.log(`[KickChat] Subscribed to chatrooms.${this.chatroomId}.v2 (${this.channelSlug})`);
                                this.isConnected = true;
                                this.reconnectAttempts = 0;
                                finish(true);
                            }
                            continue;
                        }

                        // Token refresh ACK -> schedule next refresh from actual server TTL
                        if (msg.refresh && msg.refresh.ttl) {
                            const nextTtl = parseInt(msg.refresh.ttl, 10);
                            if (nextTtl > 180) {
                                this.scheduleTokenRefresh((nextTtl - 120) * 1000);
                            }
                            continue;
                        }

                        // Live publication event
                        if (msg.push?.pub?.data) {
                            this.handleKickEvent(msg.push.pub.data);
                        }
                    }
                });

                ws.on('close', (code, reason) => {
                    if (this.tokenRefreshTimeout) {
                        clearTimeout(this.tokenRefreshTimeout);
                        this.tokenRefreshTimeout = null;
                    }
                    const wasConnected = this.isConnected;
                    this.isConnected = false;
                    finish(false);

                    if (!this.manuallyDisconnected && this.ws === ws) {
                        const reasonStr = reason ? reason.toString() : '';
                        console.log(`[KickChat] WebSocket closed for ${this.channelSlug} (code ${code}${reasonStr ? ': ' + reasonStr : ''})`);
                        if (wasConnected) {
                            this.scheduleReconnect();
                        }
                    }
                });

                ws.on('error', (error) => {
                    console.error(`[KickChat] WebSocket error for ${this.channelSlug}:`, error.message);
                    this.isConnected = false;
                    finish(false);
                });
            });
        } catch (error) {
            console.error(`[KickChat] Centrifugo setup error for ${this.channelSlug}:`, error.message);
            return false;
        }
    }

    scheduleTokenRefresh(delayMs) {
        if (this.tokenRefreshTimeout) clearTimeout(this.tokenRefreshTimeout);
        this.tokenRefreshTimeout = setTimeout(async () => {
            this.tokenRefreshTimeout = null;
            if (this.manuallyDisconnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
            try {
                const newToken = await this.fetchCentrifugoToken();
                if (newToken && this.ws && this.ws.readyState === WebSocket.OPEN) {
                    this.ws.send(JSON.stringify({
                        id: this.nextCmdId(),
                        refresh: { token: newToken }
                    }));
                    // Schedule next refresh in ~40 minutes
                    this.scheduleTokenRefresh(40 * 60 * 1000);
                }
            } catch (e) {
                console.warn(`[KickChat] Token refresh failed for ${this.channelSlug}:`, e.message);
            }
        }, delayMs);
        if (typeof this.tokenRefreshTimeout.unref === 'function') this.tokenRefreshTimeout.unref();
    }

    cleanupWebSocket() {
        if (this.tokenRefreshTimeout) {
            clearTimeout(this.tokenRefreshTimeout);
            this.tokenRefreshTimeout = null;
        }
        if (this.ws) {
            const oldWs = this.ws;
            this.ws = null;
            oldWs.removeAllListeners();
            try {
                if (oldWs.readyState === WebSocket.OPEN || oldWs.readyState === WebSocket.CONNECTING) {
                    oldWs.close();
                }
            } catch (e) {}
        }
    }

    normalizeBadges(identity) {
        const legacy = Array.isArray(identity?.badges) ? identity.badges : [];
        const v2 = Array.isArray(identity?.badges_v2) ? identity.badges_v2 : [];
        if (!v2.length) return legacy;

        const merged = [...legacy];
        for (const b of v2) {
            if (b && b.image_url) {
                merged.push({
                    type: b.name || b.badge_type || 'badge',
                    name: b.name || b.badge_type || 'badge',
                    title: b.name || '',
                    icon_url: b.image_url,
                    badge_url: b.image_url
                });
            }
        }
        return merged;
    }

    extractReplyInfo(chatData) {
        const meta = chatData?.metadata;
        if (!meta || typeof meta !== 'object') return null;
        const origSender = meta.original_sender || meta.originalSender || null;
        const origMsg = meta.original_message || meta.originalMessage || null;
        const username = origSender?.username || origSender?.slug || '';
        const content = origMsg?.content || '';
        const messageId = origMsg?.id || null;
        if (!username && !content) return null;
        return { username, content, messageId };
    }

    handleKickEvent(envelope) {
        if (!envelope || !envelope.event) return;

        if (envelope.event === 'App\\Events\\ChatMessageEvent') {
            try {
                const chatData = typeof envelope.data === 'string' ? JSON.parse(envelope.data) : envelope.data;
                if (!chatData) return;
                if (chatData.id && this.rememberMessageId(chatData.id)) return;

                const badges = this.normalizeBadges(chatData.sender?.identity);
                const reply = this.extractReplyInfo(chatData);
                this.emit('ChatMessage', {
                    sender: {
                        id: chatData.sender?.id || null,
                        username: chatData.sender?.username || 'Unknown',
                        slug: chatData.sender?.slug || chatData.sender?.username || 'Unknown',
                        color: chatData.sender?.identity?.color || null,
                        badges,
                        isModerator: badges.some(b => b.type === 'moderator'),
                        isSubscriber: badges.some(b => b.type === 'subscriber'),
                        isVerified: badges.some(b => b.type === 'verified')
                    },
                    content: chatData.content || '',
                    emotes: chatData.emotes || [],
                    badges,
                    reply,
                    timestamp: Date.now(),
                    id: chatData.id
                });
            } catch (error) {
                console.log('[KickChat] Error parsing chat message:', error.message);
            }
        } else if (envelope.event === 'App\\Events\\SubscriptionEvent') {
            try {
                const subData = typeof envelope.data === 'string' ? JSON.parse(envelope.data) : envelope.data;
                this.emit('Subscription', {
                    sender: { username: subData.username || 'Viewer' },
                    subscription: { months: subData.months || 1, message: subData.message || '' }
                });
            } catch (e) {}
        } else if (envelope.event === 'App\\Events\\GiftedSubscriptionsEvent') {
            try {
                const giftData = typeof envelope.data === 'string' ? JSON.parse(envelope.data) : envelope.data;
                this.emit('GiftedSubscriptions', giftData);
            } catch (e) {}
        } else if (envelope.event === 'App\\Events\\MessageDeletedEvent') {
            try {
                const delData = typeof envelope.data === 'string' ? JSON.parse(envelope.data) : envelope.data;
                const messageId = delData?.message?.id || delData?.id;
                if (messageId) this.emit('MessageDeleted', { messageId });
            } catch (e) {}
        }
    }

    async startPolling() {
        if (this.manuallyDisconnected) return;
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
        }

        console.log(`[KickChat] Starting polling fallback for ${this.channelSlug}`);
        await this.pollChatMessages();

        if (this.manuallyDisconnected) return;
        this.pollingInterval = setInterval(() => {
            if (!this.manuallyDisconnected) {
                this.pollChatMessages();
            }
        }, 5000);
        if (typeof this.pollingInterval.unref === 'function') this.pollingInterval.unref();
    }

    rememberMessageId(id) {
        if (!id) return false;
        if (this.seenMessageIds.has(id)) return true;
        this.seenMessageIds.add(id);
        if (this.seenMessageIds.size > 500) {
            const oldest = this.seenMessageIds.values().next().value;
            this.seenMessageIds.delete(oldest);
        }
        return false;
    }

    async pollChatMessages() {
        if (this.manuallyDisconnected) return;
        try {
            const url = `https://kick.com/api/v2/channels/${encodeURIComponent(this.channelSlug)}/messages`;
            const body = await this.fetchJsonWithFallback(url, 5000);
            const messages = Array.isArray(body?.data?.messages)
                ? body.data.messages
                : (Array.isArray(body?.data) ? body.data : []);
            if (!messages.length) return;

            if (!this.pollSeeded) {
                this.pollSeeded = true;
                for (const msg of messages) {
                    if (msg.id) this.rememberMessageId(msg.id);
                }
                return;
            }

            for (const msg of messages) {
                if (this.manuallyDisconnected) return;
                if (msg.id && this.rememberMessageId(msg.id)) continue;

                const badges = this.normalizeBadges(msg.sender?.identity);
                const reply = this.extractReplyInfo(msg);
                this.emit('ChatMessage', {
                    sender: {
                        id: msg.sender?.id || null,
                        username: msg.sender?.username || 'Unknown',
                        slug: msg.sender?.slug || msg.sender?.username || 'Unknown',
                        color: msg.sender?.identity?.color || null,
                        badges,
                        isModerator: badges.some(b => b.type === 'moderator'),
                        isSubscriber: badges.some(b => b.type === 'subscriber'),
                        isVerified: badges.some(b => b.type === 'verified')
                    },
                    content: msg.content || '',
                    emotes: msg.emotes || [],
                    badges,
                    reply,
                    timestamp: Date.now(),
                    id: msg.id
                });
            }
        } catch (error) {
            // Quietly retry on next poll interval
        }
    }

    scheduleReconnect() {
        if (this.manuallyDisconnected) return;

        if (this.reconnectAttempts < this.maxReconnectAttempts) {
            this.reconnectAttempts++;
            const delay = Math.round(this.reconnectDelay * Math.pow(1.5, this.reconnectAttempts - 1));
            console.log(`[KickChat] Attempting reconnect ${this.reconnectAttempts}/${this.maxReconnectAttempts} in ${delay}ms`);

            if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = setTimeout(() => {
                this.reconnectTimeout = null;
                if (this.manuallyDisconnected) return;
                this.connect().catch(error => {
                    console.error('[KickChat] Reconnect failed:', error.message);
                });
            }, delay);
            if (typeof this.reconnectTimeout.unref === 'function') this.reconnectTimeout.unref();
        } else {
            console.warn(`[KickChat] Max WS reconnect attempts reached for ${this.channelSlug}, switching to polling`);
            this.startPolling().catch(() => {});
        }
    }

    disconnect() {
        this.manuallyDisconnected = true;
        if (this.reconnectTimeout) {
            clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = null;
        }
        this.cleanupWebSocket();
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
        }
        this.isConnected = false;
    }
}

module.exports = KickChatFallback;

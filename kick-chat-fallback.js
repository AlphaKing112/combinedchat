const { EventEmitter } = require('events');
const WebSocket = require('ws');
const axios = require('axios');

let cachedGotScraping = null;
async function getGotScraping() {
    if (!cachedGotScraping) {
        const mod = await import('got-scraping');
        cachedGotScraping = mod.gotScraping;
    }
    return cachedGotScraping;
}

const DEFAULT_HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9'
};

class KickChatFallback extends EventEmitter {
    constructor(channelSlug, chatroomId = null) {
        super();
        this.channelSlug = channelSlug;
        this.chatroomId = chatroomId;
        this.ws = null;
        this.isConnected = false;
        this.manuallyDisconnected = false;
        this.reconnectAttempts = 0;
        this.maxReconnectAttempts = 5;
        this.reconnectDelay = 5000;
        this.pingInterval = null;
        this.pollingInterval = null;
        this.reconnectTimeout = null;
        this.seenMessageIds = new Set();
        this.pollSeeded = false;
    }

    async connect() {
        if (this.manuallyDisconnected) return;

        try {
            console.log(`[KickFallback] Connecting to ${this.channelSlug}...`);

            const success = await this.tryWebSocket();
            if (!success && !this.manuallyDisconnected) {
                console.log(`[KickFallback] WebSocket failed, falling back to polling for ${this.channelSlug}`);
                await this.startPolling();
            }
        } catch (error) {
            if (this.manuallyDisconnected) return;
            console.error(`[KickFallback] Connection error for ${this.channelSlug}:`, error.message);
            await this.startPolling();
        }
    }

    async tryWebSocket() {
        try {
            const channelInfo = await this.getChannelInfo();
            if (this.manuallyDisconnected) return false;

            if (!channelInfo || !channelInfo.chatroom_id) {
                console.log(`[KickFallback] No channel info available for ${this.channelSlug}`);
                return false;
            }

            this.chatroomId = channelInfo.chatroom_id;

            // Clean up any existing socket before opening a new one
            this.cleanupWebSocket();

            const wsUrl = 'wss://ws-us2.pusher.com/app/32cbd69e4b950bf97679?protocol=7&client=js&version=7.4.0&flash=false';
            const ws = new WebSocket(wsUrl);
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
                    console.log(`[KickFallback] WebSocket connection timeout for ${this.channelSlug}`);
                    try { ws.terminate(); } catch (e) {}
                    finish(false);
                }, 10000);

                ws.on('open', () => {
                    if (this.manuallyDisconnected || this.ws !== ws) {
                        try { ws.close(); } catch (e) {}
                        finish(false);
                        return;
                    }

                    console.log(`[KickFallback] WebSocket connected for ${this.channelSlug} (chatroom ${this.chatroomId})`);
                    this.isConnected = true;
                    this.reconnectAttempts = 0;

                    // Subscribe to chatroom v2 channel (single subscription prevents duplicate messages)
                    ws.send(JSON.stringify({
                        event: 'pusher:subscribe',
                        data: {
                            auth: '',
                            channel: `chatrooms.${this.chatroomId}.v2`
                        }
                    }));

                    if (this.pingInterval) clearInterval(this.pingInterval);
                    this.pingInterval = setInterval(() => {
                        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                            this.ws.send(JSON.stringify({ event: 'pusher:ping', data: '{}' }));
                        }
                    }, 30000);

                    finish(true);
                });

                ws.on('message', (data) => {
                    if (this.manuallyDisconnected) return;
                    try {
                        const message = JSON.parse(data.toString());
                        this.handleWebSocketMessage(message);
                    } catch (error) {
                        console.log('[KickFallback] Error parsing WebSocket message:', error.message);
                    }
                });

                ws.on('close', () => {
                    if (this.pingInterval) {
                        clearInterval(this.pingInterval);
                        this.pingInterval = null;
                    }
                    this.isConnected = false;
                    finish(false);

                    if (!this.manuallyDisconnected && this.ws === ws) {
                        console.log(`[KickFallback] WebSocket closed for ${this.channelSlug}`);
                        this.scheduleReconnect();
                    }
                });

                ws.on('error', (error) => {
                    if (this.pingInterval) {
                        clearInterval(this.pingInterval);
                        this.pingInterval = null;
                    }
                    console.error(`[KickFallback] WebSocket error for ${this.channelSlug}:`, error.message);
                    this.isConnected = false;
                    finish(false);
                });
            });
        } catch (error) {
            console.error('[KickFallback] WebSocket setup error:', error.message);
            return false;
        }
    }

    cleanupWebSocket() {
        if (this.pingInterval) {
            clearInterval(this.pingInterval);
            this.pingInterval = null;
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

    async startPolling() {
        if (this.manuallyDisconnected) return;
        if (this.pollingInterval) {
            clearInterval(this.pollingInterval);
            this.pollingInterval = null;
        }

        console.log(`[KickFallback] Starting polling for ${this.channelSlug}`);
        await this.pollChatMessages();

        if (this.manuallyDisconnected) return;
        this.pollingInterval = setInterval(() => {
            if (!this.manuallyDisconnected) {
                this.pollChatMessages();
            }
        }, 5000);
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

    async fetchJsonWithFallback(url, timeoutMs = 8000) {
        try {
            const response = await axios.get(url, {
                headers: DEFAULT_HEADERS,
                timeout: timeoutMs
            });
            return response.data;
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

    async pollChatMessages() {
        if (this.manuallyDisconnected) return;
        try {
            const url = `https://kick.com/api/v1/channels/${encodeURIComponent(this.channelSlug)}/messages`;
            const body = await this.fetchJsonWithFallback(url, 5000);

            const messages = Array.isArray(body?.data) ? body.data : (Array.isArray(body?.data?.messages) ? body.data.messages : []);
            if (!messages.length) return;

            // On first poll, seed existing messages so we don't dump historical chat at once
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

                const badges = msg.sender?.identity?.badges || [];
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
                    timestamp: Date.now(),
                    id: msg.id
                });
            }
        } catch (error) {
            console.log(`[KickFallback] Polling error for ${this.channelSlug}:`, error.message);
        }
    }

    async getChannelInfo() {
        try {
            if (this.chatroomId) {
                return { chatroom_id: this.chatroomId };
            }

            const url = `https://kick.com/api/v1/channels/${encodeURIComponent(this.channelSlug)}`;
            const data = await this.fetchJsonWithFallback(url, 10000);
            const chatroomId = data?.chatroom?.id || data?.chatroom_id || data?.id || null;

            if (chatroomId) {
                return {
                    chatroom_id: chatroomId,
                    followers: data.followersCount,
                    viewers: data.livestream?.viewer_count || 0
                };
            }
            return null;
        } catch (error) {
            console.error(`[KickFallback] Error getting channel info for ${this.channelSlug}:`, error.message);
            return null;
        }
    }

    handleWebSocketMessage(message) {
        if (!message || !message.event) return;

        if (message.event === 'pusher:connection_established') {
            console.log(`[KickFallback] Connection established for ${this.channelSlug}`);
        } else if (message.event === 'pusher_internal:subscription_succeeded') {
            console.log(`[KickFallback] Subscribed to chat for ${this.channelSlug}`);
        } else if (message.event === 'App\\Events\\ChatMessageEvent') {
            try {
                const chatData = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
                if (chatData.id && this.rememberMessageId(chatData.id)) return;

                const badges = chatData.sender?.identity?.badges || [];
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
                    timestamp: Date.now(),
                    id: chatData.id
                });
            } catch (error) {
                console.log('[KickFallback] Error parsing chat message:', error.message);
            }
        } else if (message.event === 'App\\Events\\SubscriptionEvent') {
            try {
                const subData = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
                this.emit('Subscription', {
                    sender: { username: subData.username || 'Viewer' },
                    subscription: { months: subData.months || 1, message: subData.message || '' }
                });
            } catch (e) {}
        } else if (message.event === 'App\\Events\\GiftedSubscriptionsEvent') {
            try {
                const giftData = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
                this.emit('GiftedSubscriptions', giftData);
            } catch (e) {}
        } else if (message.event === 'App\\Events\\MessageDeletedEvent') {
            try {
                const delData = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
                const messageId = delData?.message?.id || delData?.id;
                if (messageId) {
                    this.emit('MessageDeleted', { messageId });
                }
            } catch (e) {}
        } else if (message.event === 'pusher:ping') {
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                this.ws.send(JSON.stringify({ event: 'pusher:pong', data: '{}' }));
            }
        }
    }

    scheduleReconnect() {
        if (this.manuallyDisconnected) return;

        if (this.reconnectAttempts < this.maxReconnectAttempts) {
            this.reconnectAttempts++;
            const delay = this.reconnectDelay * Math.pow(1.5, this.reconnectAttempts - 1);
            console.log(`[KickFallback] Attempting reconnect ${this.reconnectAttempts}/${this.maxReconnectAttempts} in ${Math.round(delay)}ms`);

            if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
            this.reconnectTimeout = setTimeout(() => {
                this.reconnectTimeout = null;
                if (this.manuallyDisconnected) return;
                this.connect().catch(error => {
                    console.error('[KickFallback] Reconnect failed:', error.message);
                });
            }, delay);
        } else {
            console.error(`[KickFallback] Max reconnect attempts reached for ${this.channelSlug}`);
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

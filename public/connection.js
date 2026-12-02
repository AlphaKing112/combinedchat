/**
 * Client-side Socket.IO connection wrapper with automatic channel re-subscription on reconnect.
 */
class TikTokIOConnection {
    constructor(backendUrl) {
        this.socket = io(backendUrl, { transports: ['websocket'] });
        this.uniqueId = null;
        this.options = null;
        this.kickChannel = null;
        this.kickChatroomId = null;
        this.twitchChannel = null;

        this.socket.on('connect', () => {
            if (this.uniqueId) {
                this.setUniqueId();
            }
            if (this.kickChannel) {
                this.socket.emit('setKickLink', this.kickChannel, this.kickChatroomId || null);
            }
            if (this.twitchChannel) {
                this.socket.emit('setTwitchChannel', this.twitchChannel);
            }
        });

        this.socket.on('streamEnd', () => {
            this.uniqueId = null;
        });

        this.socket.on('tiktokDisconnected', (errMsg) => {
            if (typeof errMsg === 'string' && errMsg.includes('LIVE has ended')) {
                this.uniqueId = null;
            }
        });
    }

    connect(uniqueId, options) {
        this.uniqueId = uniqueId;
        this.options = options || {};
        this.setUniqueId();

        return new Promise((resolve, reject) => {
            let settled = false;
            const cleanup = () => {
                clearTimeout(timer);
                this.socket.off('tiktokConnected', onConnected);
                this.socket.off('tiktokDisconnected', onDisconnected);
            };
            const onConnected = (state) => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve(state);
            };
            const onDisconnected = (reason) => {
                if (settled) return;
                settled = true;
                cleanup();
                reject(reason);
            };
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                cleanup();
                reject('Connection Timeout');
            }, 15000);

            this.socket.once('tiktokConnected', onConnected);
            this.socket.once('tiktokDisconnected', onDisconnected);
        });
    }

    setUniqueId(uniqueId, options) {
        if (uniqueId !== undefined) this.uniqueId = uniqueId;
        if (options !== undefined) this.options = options;
        if (this.uniqueId) {
            this.socket.emit('setUniqueId', this.uniqueId, this.options || {});
        }
    }

    clearUniqueId() {
        this.uniqueId = null;
        this.options = null;
    }

    setKickChannel(slug, chatroomId = null) {
        this.kickChannel = slug || null;
        this.kickChatroomId = chatroomId || null;
        if (this.kickChannel) {
            this.socket.emit('setKickLink', this.kickChannel, this.kickChatroomId);
        }
    }

    clearKickChannel() {
        this.kickChannel = null;
        this.kickChatroomId = null;
    }

    setTwitchChannel(channel) {
        this.twitchChannel = channel || null;
        if (this.twitchChannel) {
            this.socket.emit('setTwitchChannel', this.twitchChannel);
        }
    }

    clearTwitchChannel() {
        this.twitchChannel = null;
    }

    on(eventName, eventHandler) {
        this.socket.on(eventName, eventHandler);
    }
}

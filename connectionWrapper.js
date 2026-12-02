const { TikTokLiveConnection } = require('tiktok-live-connector');
const { EventEmitter } = require('events');

let globalConnectionCount = 0;

/**
 * TikTok LIVE connection wrapper with safe reconnect handling and accurate connection counting.
 */
class TikTokConnectionWrapper extends EventEmitter {
    constructor(uniqueId, options, enableLog) {
        super();

        this.uniqueId = uniqueId;
        this.enableLog = enableLog;

        // Connection State
        this.clientDisconnected = false;
        this.isConnected = false;
        this.reconnectEnabled = true;
        this.reconnectCount = 0;
        this.reconnectWaitMs = 1000;
        this.maxReconnectAttempts = 5;
        this.reconnectTimer = null;

        this.connection = new TikTokLiveConnection(uniqueId, options || {});

        this.connection.on('streamEnd', () => {
            this.log('streamEnd event received, giving up connection');
            this.reconnectEnabled = false;
        });

        this.connection.on('disconnected', () => {
            if (this.isConnected) {
                this.isConnected = false;
                globalConnectionCount = Math.max(0, globalConnectionCount - 1);
            }
            this.log('TikTok connection disconnected');
            this.scheduleReconnect('Disconnected by server');
        });

        this.connection.on('error', (err) => {
            const info = err?.info ? String(err.info) : '';
            const msg = err?.exception?.message ? String(err.exception.message) : '';
            if (info.includes('user_not_found') || msg.includes('user_not_found')) {
                this.log('User is not live or not found');
            } else {
                this.log(`Error event triggered: ${info}, ${msg || err?.message || err}`);
            }
        });
    }

    connect(isReconnect = false) {
        if (this.clientDisconnected) return;

        this.connection.connect().then((state) => {
            if (!state || typeof state !== 'object' || !('roomId' in state)) {
                const errorMsg = 'TikTok API returned an unexpected response. Please check the username or try again later.';
                this.log(errorMsg);
                if (!isReconnect) {
                    this.emit('disconnected', errorMsg);
                } else {
                    this.scheduleReconnect(errorMsg);
                }
                return;
            }

            // Client disconnected while establishing connection => drop immediately
            if (this.clientDisconnected) {
                try {
                    this.connection.disconnect();
                } catch (e) {}
                return;
            }

            this.log(`${isReconnect ? 'Reconnected' : 'Connected'} to roomId ${state.roomId}`);

            if (!this.isConnected) {
                this.isConnected = true;
                globalConnectionCount += 1;
            }

            // Reset reconnect state
            this.reconnectCount = 0;
            this.reconnectWaitMs = 1000;

            if (!isReconnect) {
                this.emit('connected', state);
            }
        }).catch((err) => {
            if (this.clientDisconnected) return;

            let cleanError = err ? String(err.message || err) : 'Unknown error';
            if (cleanError.includes('user_not_found') || cleanError.includes('Failed to retrieve room_id')) {
                cleanError = 'User is not currently live. Please try a different username.';
            }

            this.log(`${isReconnect ? 'Reconnect' : 'Connection'} failed: ${cleanError}`);

            if (isReconnect) {
                this.scheduleReconnect(cleanError);
            } else {
                this.emit('disconnected', cleanError);
            }
        });
    }

    scheduleReconnect(reason) {
        if (!this.reconnectEnabled || this.clientDisconnected) {
            return;
        }

        if (this.reconnectCount >= this.maxReconnectAttempts) {
            this.log('Give up connection, max reconnect attempts exceeded');
            this.emit('disconnected', `Connection lost. ${reason}`);
            return;
        }

        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
        }

        this.log(`Try reconnect in ${this.reconnectWaitMs}ms`);

        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (!this.reconnectEnabled || this.clientDisconnected || this.reconnectCount >= this.maxReconnectAttempts) {
                return;
            }

            this.reconnectCount += 1;
            this.reconnectWaitMs *= 2;
            this.connect(true);
        }, this.reconnectWaitMs);
    }

    disconnect() {
        this.log('Client connection disconnected');

        this.clientDisconnected = true;
        this.reconnectEnabled = false;

        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }

        if (this.isConnected) {
            this.isConnected = false;
            globalConnectionCount = Math.max(0, globalConnectionCount - 1);
        }

        try {
            if (this.connection && typeof this.connection.disconnect === 'function') {
                this.connection.disconnect();
            }
        } catch (e) {}
    }

    log(logString) {
        if (this.enableLog) {
            console.log(`WRAPPER @${this.uniqueId}: ${logString}`);
        }
    }
}

module.exports = {
    TikTokConnectionWrapper,
    getGlobalConnectionCount: () => globalConnectionCount
};

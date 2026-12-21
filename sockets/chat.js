const tmi = require('tmi.js');
const { TikTokConnectionWrapper } = require('../connectionWrapper');
const KickChatFallback = require('../kick-chat-fallback');
const { clientBlocked } = require('../limiter');
const {
    twitchHttp,
    getTwitchAuthHeaders,
    getDefaultTwitchAvatar,
    getCachedTwitchAvatar,
    fetchTwitchAvatar
} = require('../services/twitchApi');
const {
    getDefaultKickAvatar,
    getCachedKickAvatar,
    getCachedKickSubBadges,
    fetchKickChannelData,
    fetchKickChannelSubBadges,
    fetchKickAvatar
} = require('../services/kickApi');

function extractTikTokUserInfo(data) {
    const user = data?.user || data || {};
    let profilePictureUrl = '';
    if (user.avatarThumb?.urlList?.length > 0) {
        profilePictureUrl = user.avatarThumb.urlList[0];
    } else if (data?.profilePictureUrl) {
        profilePictureUrl = data.profilePictureUrl;
    }
    return {
        uniqueId: user.displayId || user.uniqueId || '',
        nickname: user.nickname || '',
        profilePictureUrl
    };
}

function attachKickSubBadgeUrls(rawBadges, channelSlug) {
    const badges = Array.isArray(rawBadges) ? rawBadges : [];
    const channelSubBadges = getCachedKickSubBadges(channelSlug);
    if (!channelSubBadges.length) return badges;

    return badges.map((b) => {
        if ((b.type === 'subscriber' || b.name === 'subscriber') && !b.icon_url && !b.url && !b.badge_url) {
            const months = b.count || b.months || 1;
            let matched = null;
            for (const cb of channelSubBadges) {
                if (cb.months <= months) matched = cb;
            }
            if (!matched) matched = channelSubBadges[0];
            if (matched?.url) {
                return { ...b, icon_url: matched.url, badge_url: matched.url };
            }
        }
        return b;
    });
}

function registerChatSockets(io, pollManager) {
    let globalOverlaySettings = {};

    // Ref-counted shared channel rooms: avoids duplicate upstream connections when dashboard + OBS overlay watch the same stream
    const tiktokRooms = new Map(); // key: uniqueIdLower -> { wrapper, sockets: Set, roomName, state }
    const kickRooms = new Map();   // key: slugLower -> { client, sockets: Set, roomName, sessionId, connected, destroyed }
    const twitchRooms = new Map(); // key: channelLower -> { client, sockets: Set, roomName, roomId, connected, destroyed }

    function leaveTikTokRoom(socket) {
        const key = socket.data.tiktokKey;
        if (!key) return;
        socket.data.tiktokKey = null;

        const room = tiktokRooms.get(key);
        if (!room) return;

        socket.leave(room.roomName);
        room.sockets.delete(socket.id);

        if (room.sockets.size === 0) {
            try { room.wrapper.disconnect(); } catch (e) {}
            tiktokRooms.delete(key);
        }
    }

    function leaveKickRoom(socket) {
        const key = socket.data.kickKey;
        if (!key) return;
        socket.data.kickKey = null;

        const room = kickRooms.get(key);
        if (!room) return;

        socket.leave(room.roomName);
        room.sockets.delete(socket.id);

        if (room.sockets.size === 0) {
            room.destroyed = true;
            if (room.client) {
                try { room.client.disconnect(); } catch (e) {}
            }
            kickRooms.delete(key);
        }
    }

    function leaveTwitchRoom(socket) {
        const key = socket.data.twitchKey;
        if (!key) return;
        socket.data.twitchKey = null;

        const room = twitchRooms.get(key);
        if (!room) return;

        socket.leave(room.roomName);
        room.sockets.delete(socket.id);

        if (room.sockets.size === 0) {
            room.destroyed = true;
            if (room.client) {
                room.client.disconnect().catch(() => {});
            }
            twitchRooms.delete(key);
        }
    }

    io.on('connection', (socket) => {
        console.info('New connection from origin', socket.handshake.headers.origin || socket.handshake.headers.referer || 'unknown');

        // Send initial poll & overlay state
        socket.emit('pollState', pollManager.getPayload());
        socket.emit('overlaySettingsUpdated', globalOverlaySettings);

        // === POLLS ===
        socket.on('getPollState', () => {
            socket.emit('pollState', pollManager.getPayload());
        });

        socket.on('updatePollFont', ({ font } = {}) => {
            pollManager.updateFont(font);
        });

        socket.on('createPoll', (pollConfig) => {
            pollManager.createPoll(pollConfig);
        });

        socket.on('endPoll', () => {
            pollManager.endPoll();
        });

        // === OVERLAY SETTINGS ===
        socket.on('updateOverlaySettings', (settings) => {
            if (settings && typeof settings === 'object') {
                globalOverlaySettings = settings;
                io.emit('overlaySettingsUpdated', settings);
            }
        });

        socket.on('refreshOverlay', () => {
            io.emit('refreshOverlay');
        });

        socket.on('testEvent', (data) => {
            socket.emit('testEvent', { message: 'Backend received your test event!', timestamp: new Date().toISOString() });
        });

        // === DISCONNECT REQUESTS ===
        socket.on('disconnectTikTok', () => {
            leaveTikTokRoom(socket);
            socket.emit('tiktokDisconnected', 'Disconnected');
        });

        socket.on('disconnectKick', () => {
            socket.data.kickReqSeq = (socket.data.kickReqSeq || 0) + 1;
            leaveKickRoom(socket);
            socket.emit('kickDisconnected', 'Disconnected');
        });

        socket.on('disconnectTwitch', () => {
            socket.data.twitchReqSeq = (socket.data.twitchReqSeq || 0) + 1;
            leaveTwitchRoom(socket);
            socket.emit('twitchDisconnected', 'Disconnected');
        });

        // === TIKTOK ===
        socket.on('setUniqueId', (uniqueId, options) => {
            if (!uniqueId || typeof uniqueId !== 'string' || !uniqueId.trim()) {
                socket.emit('tiktokDisconnected', 'Invalid TikTok username');
                return;
            }

            const cleanId = uniqueId.trim().replace(/^@/, '');
            const key = cleanId.toLowerCase();

            // Leave any prior TikTok room first
            leaveTikTokRoom(socket);

            // If room is already active, share the existing upstream connection
            const existing = tiktokRooms.get(key);
            if (existing) {
                existing.sockets.add(socket.id);
                socket.data.tiktokKey = key;
                socket.join(existing.roomName);
                if (existing.state) {
                    socket.emit('tiktokConnected', existing.state);
                }
                return;
            }

            // Rate-limit only new upstream TikTok connections (note strict === 'true' check)
            if (process.env.ENABLE_RATE_LIMIT === 'true' && clientBlocked(io, socket)) {
                socket.emit(
                    'tiktokDisconnected',
                    'You have opened too many connections or made too many connection requests. Please reduce the number of connections/requests or host your own server instance.'
                );
                return;
            }

            const safeOptions = (options && typeof options === 'object') ? { ...options } : {};
            delete safeOptions.requestOptions;
            delete safeOptions.websocketOptions;

            if (process.env.SESSIONID) {
                safeOptions.session = {
                    cookie: { value: { sessionId: process.env.SESSIONID } }
                };
            }

            console.log(`[TikTok] Connecting room @${cleanId}`);
            const roomName = `tiktok:${key}`;
            let wrapper;

            try {
                wrapper = new TikTokConnectionWrapper(cleanId, safeOptions, true);
            } catch (err) {
                let cleanError = err ? String(err.message || err) : 'Connection error';
                if (cleanError.includes('user_not_found') || cleanError.includes('Failed to retrieve room_id')) {
                    cleanError = 'User is not currently live. Please try a different username.';
                }
                socket.emit('tiktokDisconnected', cleanError);
                return;
            }

            const room = { wrapper, sockets: new Set([socket.id]), roomName, state: null };
            tiktokRooms.set(key, room);
            socket.data.tiktokKey = key;
            socket.join(roomName);

            const emitTikTok = (eventName, data) => {
                if (!data) return;
                const userInfo = extractTikTokUserInfo(data);
                const emitData = {
                    ...data,
                    ...userInfo,
                    comment: data.content || data.comment || ''
                };
                if (eventName === 'gift' && data.gift) {
                    emitData.giftId = data.gift.id || data.giftId;
                    emitData.giftName = data.gift.name || data.giftName;
                    emitData.diamondCount = data.gift.diamondCount || data.diamondCount;
                }
                io.to(roomName).emit(eventName, emitData);
            };

            // Attach ALL listeners BEFORE calling wrapper.connect()
            wrapper.on('connected', (state) => {
                room.state = state;
                console.log(`[TikTok] Connected to roomId ${state.roomId} (@${cleanId})`);
                io.to(roomName).emit('tiktokConnected', state);
            });

            wrapper.on('disconnected', (reason) => {
                console.log(`[TikTok] Disconnected @${cleanId}: ${reason}`);
                io.to(roomName).emit('tiktokDisconnected', reason);
                for (const sid of room.sockets) {
                    const s = io.sockets.sockets.get(sid);
                    if (s && s.data.tiktokKey === key) {
                        s.data.tiktokKey = null;
                        s.leave(roomName);
                    }
                }
                if (tiktokRooms.get(key) === room) {
                    tiktokRooms.delete(key);
                }
            });

            wrapper.connection.on('chat', (data) => {
                if (data) {
                    const userInfo = extractTikTokUserInfo(data);
                    pollManager.processVote(
                        'tiktok',
                        userInfo.uniqueId || userInfo.nickname,
                        data.comment || data.content || ''
                    );
                }
                emitTikTok('chat', data);
            });
            wrapper.connection.on('member', (data) => emitTikTok('member', data));
            wrapper.connection.on('gift', (data) => emitTikTok('gift', data));
            wrapper.connection.on('roomUser', (data) => io.to(roomName).emit('roomUser', data));
            wrapper.connection.on('like', (data) => {
                if (data && data.likeCount === undefined && data.count !== undefined) {
                    data.likeCount = data.count;
                }
                emitTikTok('like', data);
            });
            wrapper.connection.on('social', (data) => emitTikTok('social', data));
            wrapper.connection.on('streamEnd', () => io.to(roomName).emit('streamEnd'));
            wrapper.connection.on('questionNew', msg => io.to(roomName).emit('questionNew', msg));
            wrapper.connection.on('linkMicBattle', msg => io.to(roomName).emit('linkMicBattle', msg));
            wrapper.connection.on('linkMicArmies', msg => io.to(roomName).emit('linkMicArmies', msg));
            wrapper.connection.on('liveIntro', msg => io.to(roomName).emit('liveIntro', msg));
            wrapper.connection.on('emote', msg => io.to(roomName).emit('emote', msg));
            wrapper.connection.on('envelope', msg => io.to(roomName).emit('envelope', msg));
            wrapper.connection.on('subscribe', msg => io.to(roomName).emit('subscribe', msg));

            wrapper.connect();
        });

        // === KICK ===
        socket.on('setKickLink', async (kickLink, providedChatroomId) => {
            try {
                if (!kickLink || typeof kickLink !== 'string') return;

                let channelSlug = kickLink.trim();
                const match = channelSlug.match(/kick\.com\/([A-Za-z0-9_-]+)/i);
                if (match) channelSlug = match[1];
                channelSlug = channelSlug.toLowerCase();

                if (!channelSlug || !/^[a-z0-9_-]{2,32}$/.test(channelSlug)) {
                    socket.emit('kickDisconnected', 'Invalid Kick link');
                    return;
                }

                const reqSeq = (socket.data.kickReqSeq || 0) + 1;
                socket.data.kickReqSeq = reqSeq;

                leaveKickRoom(socket);

                // Share existing room if already connected to this channel
                const existing = kickRooms.get(channelSlug);
                if (existing && !existing.destroyed) {
                    existing.sockets.add(socket.id);
                    socket.data.kickKey = channelSlug;
                    socket.join(existing.roomName);
                    socket.emit('kickConnected', { channelSlug });
                    return;
                }

                const roomName = `kick:${channelSlug}`;
                const sessionId = Date.now();
                const room = {
                    client: null,
                    sockets: new Set([socket.id]),
                    roomName,
                    sessionId,
                    connected: false,
                    destroyed: false
                };
                kickRooms.set(channelSlug, room);
                socket.data.kickKey = channelSlug;
                socket.join(roomName);

                // Warm channel sub badges asynchronously
                fetchKickChannelSubBadges(channelSlug).catch(() => {});

                let resolvedChatroomId = providedChatroomId || null;
                let resolvedChannelId = null;
                try {
                    const channelData = await fetchKickChannelData(channelSlug);
                    if (!resolvedChatroomId) {
                        resolvedChatroomId = channelData?.chatroom?.id || channelData?.chatroom_id || null;
                    }
                    resolvedChannelId = channelData?.id || null;
                } catch (e) {
                    if (!resolvedChatroomId) {
                        console.log(`[Kick] Channel API lookup failed for ${channelSlug}:`, e.message);
                    }
                }

                // Abort if this socket switched/disconnected while awaiting Kick channel data
                if (socket.data.kickReqSeq !== reqSeq) {
                    socket.leave(roomName);
                    room.sockets.delete(socket.id);
                    if (room.sockets.size === 0) {
                        room.destroyed = true;
                        if (kickRooms.get(channelSlug) === room) kickRooms.delete(channelSlug);
                    }
                    return;
                }

                // Abort only if all sockets left or room was destroyed while awaiting API
                if (room.destroyed || room.sockets.size === 0) {
                    if (kickRooms.get(channelSlug) === room) {
                        kickRooms.delete(channelSlug);
                    }
                    return;
                }

                const client = new KickChatFallback(channelSlug, resolvedChatroomId, resolvedChannelId);
                room.client = client;

                // Attach all event listeners BEFORE connecting
                client.on('ChatMessage', (msg) => {
                    if (room.destroyed) return;

                    if (msg.sender?.username && msg.content) {
                        pollManager.processVote('kick', msg.sender.username, msg.content);
                    }

                    if (msg.sender?.username) {
                        const cachedPic = getCachedKickAvatar(msg.sender.username);
                        if (cachedPic) {
                            msg.sender.profilePic = cachedPic;
                        } else {
                            const fallbackPic = getDefaultKickAvatar(msg.sender.username);
                            msg.sender.profilePic = fallbackPic;

                            fetchKickAvatar(msg.sender.username)
                                .then((url) => {
                                    if (!room.destroyed && url && url !== fallbackPic) {
                                        io.to(roomName).emit('updateKickAvatar', { username: msg.sender.username, url });
                                    }
                                })
                                .catch(() => {});
                        }
                    }

                    const rawBadges = Array.isArray(msg.badges) ? msg.badges : (Array.isArray(msg.sender?.badges) ? msg.sender.badges : []);
                    const badges = attachKickSubBadgeUrls(rawBadges, channelSlug);

                    io.to(roomName).emit('kickChat', {
                        sender: { ...msg.sender, badges },
                        content: msg.content,
                        emotes: msg.emotes || [],
                        badges,
                        reply: msg.reply || null,
                        channelSlug,
                        sessionId,
                        timestamp: msg.timestamp || Date.now(),
                        id: msg.id,
                        messageId: msg.id
                    });
                });

                client.on('Gift', (gift) => {
                    if (room.destroyed) return;
                    io.to(roomName).emit('kickGift', {
                        sender: gift.sender,
                        gift: gift.gift,
                        channelSlug,
                        sessionId
                    });
                });

                client.on('Subscription', (sub) => {
                    if (room.destroyed) return;
                    io.to(roomName).emit('kickSubscription', {
                        sender: sub.sender,
                        subscription: sub.subscription,
                        channelSlug,
                        sessionId
                    });
                });

                client.on('GiftedSubscriptions', (gift) => {
                    if (room.destroyed) return;
                    io.to(roomName).emit('kickGiftedSubscriptions', {
                        data: gift,
                        channelSlug,
                        sessionId
                    });
                });

                client.on('Follow', (follow) => {
                    if (room.destroyed) return;
                    io.to(roomName).emit('kickFollow', {
                        sender: follow.sender,
                        channelSlug,
                        sessionId
                    });
                });

                client.on('MessageDeleted', ({ messageId }) => {
                    if (room.destroyed || !messageId) return;
                    io.to(roomName).emit('kickMessageDeleted', { username: '', messageId });
                });

                client.on('StreamStart', () => {
                    if (room.destroyed) return;
                    io.to(roomName).emit('kickStreamStart', { channelSlug, sessionId });
                });

                client.on('StreamEnd', () => {
                    if (room.destroyed) return;
                    io.to(roomName).emit('kickStreamEnd', { channelSlug, sessionId });
                });

                room.connected = true;
                io.to(roomName).emit('kickConnected', { channelSlug });

                await client.connect();
            } catch (error) {
                console.error('[Kick] Error setting up Kick connection:', error.message);
                socket.emit('kickDisconnected', `Error setting up connection: ${error.message}`);
            }
        });

        // === TWITCH ===
        socket.on('setTwitchChannel', async (channelName) => {
            if (!channelName || typeof channelName !== 'string' || !channelName.trim()) return;

            const cleanChannel = channelName.trim().replace(/^#/, '').toLowerCase();
            const reqSeq = (socket.data.twitchReqSeq || 0) + 1;
            socket.data.twitchReqSeq = reqSeq;

            leaveTwitchRoom(socket);

            // Share existing Twitch IRC client if already connected to this channel
            const existing = twitchRooms.get(cleanChannel);
            if (existing && !existing.destroyed) {
                existing.sockets.add(socket.id);
                socket.data.twitchKey = cleanChannel;
                socket.join(existing.roomName);
                if (existing.connected) {
                    socket.emit('twitchConnected', { channelName: cleanChannel, roomId: existing.roomId });
                }
                return;
            }

            console.log(`[Twitch] Connecting room #${cleanChannel}`);
            const roomName = `twitch:${cleanChannel}`;
            const client = new tmi.Client({ channels: [cleanChannel] });
            const room = {
                client,
                sockets: new Set([socket.id]),
                roomName,
                roomId: null,
                connected: false,
                destroyed: false
            };

            twitchRooms.set(cleanChannel, room);
            socket.data.twitchKey = cleanChannel;
            socket.join(roomName);

            client.on('message', (channel, tags, message, self) => {
                if (self || room.destroyed) return;

                const username = tags.username || tags['display-name'] || 'unknown';
                pollManager.processVote('twitch', username, message);

                // Non-blocking avatar delivery: emit immediately, update asynchronously if uncached
                const cachedPic = getCachedTwitchAvatar(username);
                const initialPic = cachedPic || getDefaultTwitchAvatar(username);

                io.to(roomName).emit('twitchChat', {
                    channel,
                    tags,
                    message,
                    timestamp: Date.now(),
                    profilePic: initialPic,
                    username
                });

                if (!cachedPic) {
                    fetchTwitchAvatar(username)
                        .then((url) => {
                            if (!room.destroyed && url && url !== initialPic) {
                                io.to(roomName).emit('updateTwitchAvatar', { username: username.toLowerCase(), url });
                            }
                        })
                        .catch(() => {});
                }
            });

            client.on('disconnected', (reason) => {
                if (room.destroyed) return;
                console.log(`[Twitch] Disconnected from #${cleanChannel}: ${reason}`);
                io.to(roomName).emit('twitchDisconnected', reason);
                room.destroyed = true;
                if (twitchRooms.get(cleanChannel) === room) {
                    twitchRooms.delete(cleanChannel);
                }
            });

            client.on('timeout', (_channel, username, _reason, duration) => {
                if (!room.destroyed) io.to(roomName).emit('twitchTimeout', { username, duration });
            });

            client.on('ban', (_channel, username) => {
                if (!room.destroyed) io.to(roomName).emit('twitchBan', { username });
            });

            client.on('messagedeleted', (_channel, username, _deletedMessage, userstate) => {
                if (!room.destroyed) {
                    io.to(roomName).emit('twitchMessageDeleted', { username, messageId: userstate?.['target-msg-id'] });
                }
            });

            client.on('clearchat', () => {
                if (!room.destroyed) io.to(roomName).emit('twitchClearChat');
            });

            try {
                await client.connect();
                if (socket.data.twitchReqSeq !== reqSeq) {
                    socket.leave(roomName);
                    room.sockets.delete(socket.id);
                    if (room.sockets.size === 0) {
                        room.destroyed = true;
                        if (twitchRooms.get(cleanChannel) === room) twitchRooms.delete(cleanChannel);
                        client.disconnect().catch(() => {});
                    }
                    return;
                }
                if (room.destroyed || room.sockets.size === 0) {
                    client.disconnect().catch(() => {});
                    return;
                }

                let roomId = null;
                try {
                    const headers = await getTwitchAuthHeaders();
                    if (headers) {
                        const userRes = await twitchHttp.get(
                            `https://api.twitch.tv/helix/users?login=${encodeURIComponent(cleanChannel)}`,
                            { headers, timeout: 5000 }
                        );
                        roomId = userRes.data?.data?.[0]?.id || null;
                    }
                } catch (err) {
                    console.warn(`[Twitch] Failed to fetch roomId for ${cleanChannel}:`, err.message);
                }

                if (socket.data.twitchReqSeq !== reqSeq) {
                    socket.leave(roomName);
                    room.sockets.delete(socket.id);
                    if (room.sockets.size === 0) {
                        room.destroyed = true;
                        if (twitchRooms.get(cleanChannel) === room) twitchRooms.delete(cleanChannel);
                        client.disconnect().catch(() => {});
                    }
                    return;
                }
                if (room.destroyed) return;
                room.roomId = roomId;
                room.connected = true;
                io.to(roomName).emit('twitchConnected', { channelName: cleanChannel, roomId });
            } catch (err) {
                console.error(`[Twitch] Connection error for ${cleanChannel}:`, err.message || err);
                if (!room.destroyed) {
                    io.to(roomName).emit('twitchDisconnected', 'Error connecting to Twitch channel.');
                    room.destroyed = true;
                    if (twitchRooms.get(cleanChannel) === room) {
                        twitchRooms.delete(cleanChannel);
                    }
                }
            }
        });

        socket.on('disconnect', () => {
            leaveTikTokRoom(socket);
            leaveKickRoom(socket);
            leaveTwitchRoom(socket);
        });
    });

    return function cleanupAllRooms() {
        for (const room of tiktokRooms.values()) {
            try { room.wrapper.disconnect(); } catch (e) {}
        }
        tiktokRooms.clear();

        for (const room of kickRooms.values()) {
            room.destroyed = true;
            try { room.client?.disconnect(); } catch (e) {}
        }
        kickRooms.clear();

        for (const room of twitchRooms.values()) {
            room.destroyed = true;
            room.client?.disconnect().catch(() => {});
        }
        twitchRooms.clear();
    };
}

module.exports = registerChatSockets;

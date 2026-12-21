/* ==========================================================================
   Auth Status, Context Menus, Moderation, Pins, Chat Send, Clips & Actions
   ========================================================================== */

const twitchUserInfoCache = new ClientTtlCache(300, 5 * 60 * 1000);
const kickUserInfoCache = new ClientTtlCache(300, 5 * 60 * 1000);

let currentTwitchContextMenuData = null;
let currentKickContextMenuData = null;
let replyParentMessageId = null;
let emotesLoaded = false;
let currentPinnedMessageId = null;
let locallyHiddenPinnedMessageId = null;
let twitchPinnedInterval = null;
let currentStreamPlatform = 'twitch';
let gameSearchTimeout = null;
let raidSearchTimeout = null;

// --- Viewport-safe context menu positioning ---
function positionMenuWithinViewport($menu, pageX, pageY) {
    $menu.css({ top: '-9999px', left: '-9999px', display: 'block' });
    const menuW = $menu.outerWidth() || 200;
    const menuH = $menu.outerHeight() || 250;
    const maxLeft = window.scrollX + window.innerWidth - menuW - 8;
    const maxTop = window.scrollY + window.innerHeight - menuH - 8;
    const left = Math.max(8, Math.min(pageX, maxLeft));
    const top = Math.max(8, Math.min(pageY, maxTop));
    $menu.css({ top: `${top}px`, left: `${left}px` });
}

// ==========================================================================
// 1. OAUTH POPUPS & STATUS CHECKS (Moved out of index.html inline script)
// ==========================================================================
function setTwitchAuthUI(authorized, displayName = '') {
    if (authorized) {
        $('#twitchUsername').text(displayName);
        $('#twitchUserInfo, #twitchUnauthButton').show();
        $('#twitchAuthButton').hide();
        $('#twitchAdTracker').css({ background: 'rgba(145, 70, 255, 0.25)', color: '#a970ff' }).show();
        $('#twitchAdStatus').html('Ads: <span style="color:#53fc18; font-weight:bold;">Authorized ✓</span>');
    } else {
        window.authorizedTwitchUser = null;
        $('#twitchUsername').text('');
        $('#twitchUserInfo, #twitchUnauthButton').hide();
        $('#twitchAuthButton').show();
        $('#twitchAdTracker').css({ background: 'rgba(255, 170, 0, 0.2)', color: '#ffaa00' }).show();
        $('#twitchAdStatus').html('Ads: <a href="#" onclick="authorizeTwitch(); return false;" style="color:#ffaa00; font-weight: bold; text-decoration:underline;">Authorize Twitch</a>');
    }
}

window.checkTwitchAuthStatus = function () {
    if (isObsOverlayPage()) return;
    const savedTwitchToken = localStorage.getItem('saved_twitch_token');

    fetch('/api/twitch/auth/status')
        .then(res => res.json())
        .then(data => {
            if (data.authorized) {
                window.authorizedTwitchUser = data.username;
                setTwitchAuthUI(true, data.displayName || data.username);
                if (!window.currentTwitchRoomId && window.currentTwitchChannelName) {
                    window.connection.setTwitchChannel(window.currentTwitchChannelName);
                }
                if (window.currentTwitchRoomId && typeof window.startAdTracker === 'function') {
                    window.startAdTracker();
                }
            } else if (savedTwitchToken) {
                fetch('/api/twitch/auth', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token: savedTwitchToken, restore: true })
                })
                    .then(r => r.json())
                    .then(rData => {
                        if (!rData.success) {
                            localStorage.removeItem('saved_twitch_token');
                            setTwitchAuthUI(false);
                            return;
                        }
                        return fetch('/api/twitch/auth/status')
                            .then(sRes => sRes.json())
                            .then(sData => {
                                if (sData.authorized) {
                                    window.authorizedTwitchUser = sData.username;
                                    setTwitchAuthUI(true, sData.displayName || sData.username);
                                } else {
                                    localStorage.removeItem('saved_twitch_token');
                                    setTwitchAuthUI(false);
                                }
                            });
                    })
                    .catch(() => {});
            } else {
                setTwitchAuthUI(false);
            }
        })
        .catch(() => {});
};

function setKickAuthUI(authorized, displayName = '') {
    if (authorized) {
        $('#kickUsername').text(displayName);
        $('#kickUserInfo, #kickUnauthButton').show();
        $('#kickAuthButton').hide();
    } else {
        window.authorizedKickUser = null;
        $('#kickUsername').text('');
        $('#kickUserInfo, #kickUnauthButton').hide();
        $('#kickAuthButton').show();
    }
}

window.checkKickAuthStatus = function () {
    if (isObsOverlayPage()) return;
    const savedKickToken = localStorage.getItem('saved_kick_token');
    const savedKickUsername = localStorage.getItem('saved_kick_username');

    fetch('/api/kick/auth/status')
        .then(res => res.json())
        .then(data => {
            if (data.authorized) {
                window.authorizedKickUser = data.username;
                setKickAuthUI(true, data.displayName || data.username);
            } else if (savedKickToken) {
                fetch('/api/kick/auth/restore', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ token: savedKickToken, username: savedKickUsername })
                })
                    .then(r => r.json())
                    .then(rData => {
                        if (!rData.success) {
                            localStorage.removeItem('saved_kick_token');
                            localStorage.removeItem('saved_kick_username');
                            setKickAuthUI(false);
                            return;
                        }
                        return fetch('/api/kick/auth/status')
                            .then(sRes => sRes.json())
                            .then(sData => {
                                if (sData.authorized) {
                                    window.authorizedKickUser = sData.username;
                                    setKickAuthUI(true, sData.displayName || sData.username);
                                } else {
                                    setKickAuthUI(false);
                                }
                            });
                    })
                    .catch(() => {});
            } else {
                setKickAuthUI(false);
            }
        })
        .catch(() => {});
};

function openCenteredPopup(url, title) {
    const width = 500;
    const height = 700;
    const left = Math.max(0, (screen.width - width) / 2);
    const top = Math.max(0, (screen.height - height) / 2);
    window.open(url, title, `width=${width},height=${height},top=${top},left=${left}`);
}

window.authorizeKick = function () {
    fetch('/api/kick/auth/url')
        .then(res => res.json())
        .then(data => {
            if (data.url) openCenteredPopup(data.url, 'Kick Auth');
            else showNotification('Error getting Kick authorization URL: ' + (data.error || 'Unknown error'), 'error');
        })
        .catch(() => showNotification('Network error connecting to backend.', 'error'));
};

window.unauthorizeKick = function () {
    if (!confirm('Are you sure you want to log out of Kick? You will lose channel management capabilities until you re-authorize.')) return;
    try {
        localStorage.removeItem('saved_kick_token');
        localStorage.removeItem('saved_kick_username');
    } catch (e) {}
    fetch('/api/kick/auth/logout', { method: 'POST' }).then(() => window.location.reload());
};

window.authorizeTwitch = function () {
    fetch('/api/twitch/auth/url')
        .then(res => res.json())
        .then(data => {
            if (data.url) openCenteredPopup(data.url, 'Twitch Auth');
            else showNotification('Error getting Twitch authorization URL: ' + (data.error || 'Unknown error'), 'error');
        })
        .catch(() => showNotification('Network error connecting to backend.', 'error'));
};

window.unauthorizeTwitch = function () {
    if (!confirm('Are you sure you want to log out of Twitch? You will lose moderation and follow capabilities until you re-authorize.')) return;
    try { localStorage.removeItem('saved_twitch_token'); } catch (e) {}
    fetch('/api/twitch/auth/logout', { method: 'POST' }).then(() => window.location.reload());
};

// ==========================================================================
// 2. TWITCH & KICK VIEWER PROFILE CARDS AND MODERATION
// ==========================================================================
function formatShortDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatAgeDuration(iso) {
    if (!iso) return '';
    const diffMs = Date.now() - new Date(iso).getTime();
    if (Number.isNaN(diffMs) || diffMs < 0) return '';
    const days = Math.floor(diffMs / 86400000);
    if (days < 1) return 'Today';
    if (days < 30) return `${days}d`;
    const months = Math.floor(days / 30.4375);
    if (months < 12) return `${months}mo`;
    const years = Math.floor(months / 12);
    const remMo = months % 12;
    return remMo > 0 ? `${years}y ${remMo}m` : `${years}y`;
}

function formatCompactNumber(num) {
    if (typeof num !== 'number' || Number.isNaN(num)) return '';
    if (num >= 1000000) return `${(num / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
    if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}K`;
    return String(num);
}

function formatMsgAge(ts) {
    const secs = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (secs < 45) return 'now';
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m`;
    return `${Math.floor(mins / 60)}h`;
}

function renderRoleBadgesHtml(roles, extraFlags = {}) {
    const all = Array.isArray(roles) ? [...roles] : [];
    if (extraFlags.isVip && !all.includes('VIP')) all.push('VIP');
    if (extraFlags.isLive && !all.includes('LIVE')) all.unshift('LIVE');
    if (extraFlags.banned && !all.includes('Suspended')) all.push('Suspended');
    return all.map((r) => {
        const cls = r === 'LIVE' ? 'vc-role-live'
            : r === 'Partner' ? 'vc-role-partner'
            : (r === 'Mod' || r === 'Owner') ? 'vc-role-mod'
            : r === 'VIP' ? 'vc-role-vip'
            : r === 'Suspended' ? 'vc-role-danger'
            : 'vc-role-default';
        return `<span class="vc-role-pill ${cls}">${escapeHtml(r)}</span>`;
    }).join('');
}

function renderRecentUserMessages($wrap, $list, platform, login) {
    const msgs = typeof window.getUserRecentMessages === 'function'
        ? window.getUserRecentMessages(platform, login)
        : [];
    if (!msgs.length) {
        $wrap.hide();
        $list.empty();
        return;
    }
    const html = msgs.slice(-4).reverse().map((m) => (
        `<div class="vc-recent-item">` +
            `<span class="vc-recent-text">${escapeHtml(m.text)}</span>` +
            `<span class="vc-recent-time">${formatMsgAge(m.timestamp)}</span>` +
        `</div>`
    )).join('');
    $list.html(html);
    $wrap.show();
}

window.closeViewerCards = function () {
    $('#twitchContextMenu, #kickContextMenu').hide();
};

window.mentionCurrentTwitchUser = function () {
    if (!currentTwitchContextMenuData) return;
    const handle = currentTwitchContextMenuData.login || currentTwitchContextMenuData.username;
    $('#twitchContextMenu').hide();
    $('#chatInputContainer').css('display', 'flex');
    window.insertEmote('@' + handle);
};

window.copyCurrentTwitchUser = function () {
    if (!currentTwitchContextMenuData) return;
    const name = currentTwitchContextMenuData.username || currentTwitchContextMenuData.login || '';
    if (!name) return;
    navigator.clipboard.writeText(name)
        .then(() => showNotification(`Copied "${name}"`, 'success'))
        .catch(() => {});
    $('#twitchContextMenu').hide();
};

window.copyCurrentKickUser = function () {
    if (!currentKickContextMenuData) return;
    const name = currentKickContextMenuData.username || '';
    if (!name) return;
    navigator.clipboard.writeText(name)
        .then(() => showNotification(`Copied "${name}"`, 'success'))
        .catch(() => {});
    $('#kickContextMenu').hide();
};

function sanitizeBannerCssUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (/^https?:\/\/[^\s"'()<>\\]+$/i.test(trimmed)) return trimmed;
    return '';
}

window.showTwitchContextMenu = function (
    event,
    userId,
    roomId,
    messageId,
    username,
    isVip = false,
    subMonths = '',
    profilePic = '',
    userLogin = '',
    userColor = ''
) {
    event.preventDefault();
    event.stopPropagation();

    const cleanLogin = (userLogin || username || '').trim().replace(/^@/, '').toLowerCase();
    currentTwitchContextMenuData = { userId, roomId, messageId, username, login: cleanLogin };
    $('#kickContextMenu').hide();

    const menu = $('#twitchContextMenu');
    const defaultAvatar = 'https://static-cdn.jtvnw.net/user-default-pictures-uv/dbdc9198-def8-11e9-8681-784f43822e80-profile_image-300x300.png';
    const nameColor = userColor ? ensureReadableColor(userColor, '#ffffff') : '#ffffff';

    $('#twitchCardBanner').css('background-image', '');
    $('#contextMenuAvatar').attr('src', profilePic || defaultAvatar);
    $('#contextMenuUsername').text(username).css('color', nameColor);
    $('#contextMenuHandle').text(cleanLogin ? `@${cleanLogin}` : '');
    $('#contextMenuRoles').html(renderRoleBadgesHtml([], { isVip }));
    $('#contextMenuChannelLink').attr('href', `https://twitch.tv/${encodeURIComponent(cleanLogin || username)}`);
    $('#contextMenuBio').hide().text('');
    $('#contextMenuFollowDate').text('⏳ Loading profile…').removeClass('vc-chip-follow');
    $('#contextMenuCreatedAt, #contextMenuFollowers').hide().text('');

    if (subMonths) {
        $('#contextMenuSubStatus').text(`⭐ Subbed ${subMonths}mo`).show();
    } else {
        $('#contextMenuSubStatus').hide();
    }

    renderRecentUserMessages($('#contextMenuRecentWrap'), $('#contextMenuRecentList'), 'twitch', cleanLogin || username);

    const clickX = event.pageX;
    const clickY = event.pageY;

    const applyUserInfo = (data) => {
        if (!data || typeof data !== 'object') return;
        const resolvedLogin = data.login || cleanLogin;
        if (resolvedLogin) {
            currentTwitchContextMenuData.login = resolvedLogin;
            $('#contextMenuHandle').text(`@${resolvedLogin}`);
            $('#contextMenuChannelLink').attr('href', `https://twitch.tv/${encodeURIComponent(resolvedLogin)}`);
        }
        if (data.profilePic && (!profilePic || profilePic.includes('ui-avatars.com') || profilePic.includes('user-default-pictures'))) {
            $('#contextMenuAvatar').attr('src', data.profilePic);
        }
        if (!userColor && data.chatColor) {
            $('#contextMenuUsername').css('color', ensureReadableColor(data.chatColor, '#ffffff'));
        }
        const safeBanner = sanitizeBannerCssUrl(data.banner);
        if (safeBanner) {
            $('#twitchCardBanner').css('background-image', `url("${safeBanner}")`);
        }
        $('#contextMenuRoles').html(renderRoleBadgesHtml(data.roles || [], { isVip, banned: data.banned }));

        if (data.bio && data.bio.trim()) {
            $('#contextMenuBio').text(data.bio.trim()).show();
        } else {
            $('#contextMenuBio').hide();
        }

        if (data.followDate) {
            const age = formatAgeDuration(data.followDate);
            const dt = formatShortDate(data.followDate);
            $('#contextMenuFollowDate')
                .text(`❤️ Following ${age ? age + ' · ' : ''}${dt}`)
                .addClass('vc-chip-follow');
        } else if (data.followHidden) {
            $('#contextMenuFollowDate').text('🔒 Follow status private').removeClass('vc-chip-follow');
        } else {
            $('#contextMenuFollowDate').text('🤍 Not Following').removeClass('vc-chip-follow');
        }

        if (data.subInfo && (data.subInfo.months > 0 || subMonths)) {
            const totalMo = Math.max(Number(data.subInfo.months) || 0, parseInt(subMonths, 10) || 0);
            const extras = [];
            if (data.subInfo.streak > 1) extras.push(`${data.subInfo.streak}mo streak`);
            if (data.subInfo.type === 'prime') extras.push('Prime');
            else if (data.subInfo.type === 'gift') extras.push('Gifted');
            else if (data.subInfo.tier && data.subInfo.tier !== '1000') extras.push(`T${String(data.subInfo.tier)[0]}`);
            $('#contextMenuSubStatus')
                .text(`⭐ Subbed ${totalMo}mo${extras.length ? ' · ' + extras.join(' · ') : ''}`)
                .show();
        } else if (subMonths) {
            $('#contextMenuSubStatus').text(`⭐ Subbed ${subMonths}mo`).show();
        }

        if (data.createdAt) {
            const acctAge = formatAgeDuration(data.createdAt);
            const joined = formatShortDate(data.createdAt);
            $('#contextMenuCreatedAt').text(`🎂 Joined ${joined}${acctAge ? ' (' + acctAge + ')' : ''}`).show();
        }
        if (typeof data.followers === 'number' && data.followers > 0) {
            $('#contextMenuFollowers').text(`👥 ${formatCompactNumber(data.followers)} followers`).show();
        }

        if (menu.is(':visible')) {
            positionMenuWithinViewport(menu, clickX, clickY);
        }
    };

    const cacheKey = `${roomId || window.currentTwitchChannelName}_${userId || cleanLogin}`;
    const cached = twitchUserInfoCache.get(cacheKey);
    if (cached) {
        applyUserInfo(cached);
    } else {
        const qs = new URLSearchParams({
            broadcasterId: roomId || '',
            userId: userId || '',
            broadcasterLogin: window.currentTwitchChannelName || '',
            userLogin: cleanLogin || username || ''
        });
        fetch(`/api/twitch/userinfo?${qs.toString()}`)
            .then(res => res.json())
            .then(data => {
                twitchUserInfoCache.set(cacheKey, data);
                if (currentTwitchContextMenuData && currentTwitchContextMenuData.login === cleanLogin) {
                    applyUserInfo(data);
                }
            })
            .catch(() => $('#contextMenuFollowDate').text('🔒 Follow status unavailable'));
    }

    $('#vipContextMenuItem')
        .text(isVip ? '✕ Un-VIP' : '💎 VIP')
        .attr('onclick', isVip ? "moderateTwitch('unvip')" : "moderateTwitch('vip')");

    const isOwner = window.authorizedTwitchUser &&
        typeof window.currentTwitchChannelName === 'string' &&
        window.authorizedTwitchUser.toLowerCase() === window.currentTwitchChannelName.toLowerCase();
    $('.mod-only-item').toggle(!!isOwner);

    positionMenuWithinViewport(menu, clickX, clickY);
};

window.moderateTwitch = function (action, duration = null) {
    if (!currentTwitchContextMenuData) return;
    const { userId, roomId, messageId, username } = currentTwitchContextMenuData;

    let finalDuration = duration;
    if (duration === 'custom') {
        const val = parseInt($('#customTimeoutDuration').val(), 10);
        const unit = parseInt($('#customTimeoutUnit').val(), 10);
        if (Number.isNaN(val) || val <= 0) {
            showNotification('Please enter a valid timeout duration.', 'error');
            return;
        }
        finalDuration = val * unit;
    }

    let reason = '';
    if (action === 'ban' || action === 'timeout') {
        reason = prompt(`Enter reason for ${action}ing ${username} (optional):`);
        if (reason === null) return;
        reason = reason.trim();
    }

    $('#twitchContextMenu').hide();
    $('#customTimeoutDuration').val('');

    fetch('/api/twitch/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action,
            targetUserId: userId,
            broadcasterId: roomId,
            messageId,
            duration: finalDuration,
            reason
        })
    })
        .then(res => res.json())
        .then(data => {
            if (data.error) {
                if (data.needsReauth || String(data.error).includes('Missing scope')) {
                    showNotification('🔑 Twitch Re-authorization Required! Logout and re-authorize Twitch to update permissions.', 'warning');
                } else {
                    showNotification('Moderation Error: ' + (data.message || data.error), 'error');
                }
            } else {
                showNotification('Moderation action successful: ' + action, 'success');
                if (action === 'delete' && messageId) {
                    const el = document.getElementById(`twitch-msg-${messageId}`);
                    if (el) $(el).find('span').css({ 'text-decoration': 'line-through', opacity: '0.5' });
                } else if (action === 'timeout' || action === 'ban') {
                    $(`.twitch-user-${CSS.escape(userId)} span`).css({ 'text-decoration': 'line-through', opacity: '0.5' });
                }
            }
        })
        .catch(err => showNotification('Failed to moderate: ' + err.message, 'error'));
};

window.showKickContextMenu = function (event, userId, messageId, username, profilePic, userColor = '') {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }

    currentKickContextMenuData = { userId, messageId, username };
    $('#twitchContextMenu').hide();

    let menu = $('#kickContextMenu');
    if (menu.length === 0) {
        menu = $(`
            <div id="kickContextMenu" class="viewer-card viewer-card-kick" style="display: none;">
                <div class="vc-banner" id="kickCardBanner">
                    <div class="vc-banner-overlay"></div>
                    <div class="vc-banner-top">
                        <span class="vc-platform-tag vc-platform-kick">Kick</span>
                        <div class="vc-banner-btns">
                            <a id="kickCardChannelLink" href="https://kick.com" target="_blank" rel="noopener noreferrer" class="vc-banner-link" title="Open Kick Channel">Channel ↗</a>
                            <button type="button" class="vc-close-btn" onclick="closeViewerCards()" title="Close">✕</button>
                        </div>
                    </div>
                </div>
                <div class="vc-body">
                    <div class="vc-identity">
                        <div class="vc-avatar-wrap">
                            <img id="kickContextMenuAvatar" class="vc-avatar vc-avatar-kick" src="" alt="Avatar">
                        </div>
                        <div class="vc-name-col">
                            <div class="vc-display-row">
                                <span id="kickContextMenuUsername" class="vc-display-name">Username</span>
                                <span id="kickContextMenuRoles" class="vc-roles"></span>
                            </div>
                            <div id="kickContextMenuHandle" class="vc-handle">@username</div>
                        </div>
                    </div>
                    <div id="kickContextMenuBio" class="vc-bio" style="display: none;"></div>
                    <div class="vc-meta-chips">
                        <span id="kickContextMenuFollowDate" class="vc-chip">⏳ Loading profile…</span>
                        <span id="kickContextMenuSubStatus" class="vc-chip vc-chip-sub" style="display: none;"></span>
                        <span id="kickContextMenuCreatedAt" class="vc-chip" style="display: none;"></span>
                        <span id="kickContextMenuFollowers" class="vc-chip" style="display: none;"></span>
                    </div>
                    <div id="kickContextMenuRecentWrap" class="vc-recent-wrap" style="display: none;">
                        <div class="vc-section-label">Recent in Chat</div>
                        <div id="kickContextMenuRecentList" class="vc-recent-list custom-scrollbar"></div>
                    </div>
                    <div class="vc-quick-actions">
                        <button type="button" class="vc-action-btn" onclick="copyCurrentKickUser()">📋 Copy Name</button>
                        <a id="kickCardQuickProfile" href="https://kick.com" target="_blank" rel="noopener noreferrer" class="vc-action-btn vc-action-kick">↗ Open Kick</a>
                    </div>
                    <div class="vc-mod-section mod-only-kick">
                        <div class="vc-section-label">Moderation</div>
                        <div class="vc-timeout-row">
                            <button type="button" class="vc-mod-chip vc-warn" onclick="moderateKick('timeout', 60)">⏱ 1m</button>
                            <button type="button" class="vc-mod-chip vc-warn" onclick="moderateKick('timeout', 600)">⏱ 10m</button>
                            <button type="button" class="vc-mod-chip vc-warn" onclick="moderateKick('timeout', 3600)">⏱ 1h</button>
                        </div>
                        <div class="vc-mod-grid vc-mod-grid-2">
                            <button type="button" class="vc-mod-chip vc-warn" onclick="moderateKick('delete')">🗑 Delete</button>
                            <button type="button" class="vc-mod-chip vc-danger" onclick="moderateKick('ban')">🔨 Ban User</button>
                        </div>
                    </div>
                </div>
            </div>
        `).appendTo('body');
    }

    const slug = String(username || '').toLowerCase();
    const kickUrl = `https://kick.com/${encodeURIComponent(slug)}`;
    const nameColor = userColor ? ensureReadableColor(userColor, '#53FC18') : '#53FC18';

    $('#kickCardBanner').css('background-image', '');
    $('#kickContextMenuAvatar').attr('src', profilePic || INLINE_KICK_FALLBACK_SVG);
    $('#kickContextMenuUsername').text(username).css('color', nameColor);
    $('#kickContextMenuHandle').text(`@${slug}`);
    $('#kickContextMenuRoles').empty();
    $('#kickCardChannelLink, #kickCardQuickProfile').attr('href', kickUrl);
    $('#kickContextMenuBio').hide().text('');
    $('#kickContextMenuFollowDate').text('⏳ Loading profile…').removeClass('vc-chip-follow');
    $('#kickContextMenuSubStatus, #kickContextMenuCreatedAt, #kickContextMenuFollowers').hide().text('');

    const isKickModOwner = window.authorizedKickUser &&
        typeof window.currentKickChannel === 'string' &&
        window.authorizedKickUser.toLowerCase() === window.currentKickChannel.toLowerCase();
    menu.find('.mod-only-kick').toggle(!!isKickModOwner);

    renderRecentUserMessages($('#kickContextMenuRecentWrap'), $('#kickContextMenuRecentList'), 'kick', username);

    const clickX = event ? event.pageX : 100;
    const clickY = event ? event.pageY : 100;
    positionMenuWithinViewport(menu, clickX, clickY);

    const cacheKey = `${window.currentKickChannel}_${slug}`;
    const applyKickUserInfo = (data) => {
        if (!data || typeof data !== 'object') return;
        if (data.profilePic && (!profilePic || profilePic.includes('default-avatar') || profilePic.startsWith('data:'))) {
            $('#kickContextMenuAvatar').attr('src', data.profilePic);
        }
        const safeBanner = sanitizeBannerCssUrl(data.banner);
        if (safeBanner) {
            $('#kickCardBanner').css('background-image', `url("${safeBanner}")`);
        }
        if (data.slug) {
            const u = `https://kick.com/${encodeURIComponent(data.slug)}`;
            $('#kickCardChannelLink, #kickCardQuickProfile').attr('href', u);
        }
        $('#kickContextMenuRoles').html(renderRoleBadgesHtml(data.roles || [], { isLive: data.isLive, banned: data.isBanned }));

        if (data.bio && data.bio.trim()) {
            $('#kickContextMenuBio').text(data.bio.trim()).show();
        } else {
            $('#kickContextMenuBio').hide();
        }

        if (data.followingSince) {
            const age = formatAgeDuration(data.followingSince);
            const dt = formatShortDate(data.followingSince);
            $('#kickContextMenuFollowDate')
                .text(`❤️ Following ${age ? age + ' · ' : ''}${dt}`)
                .addClass('vc-chip-follow');
        } else if (data.followUnavailable) {
            $('#kickContextMenuFollowDate').text('🔒 Follow status unavailable').removeClass('vc-chip-follow');
        } else {
            $('#kickContextMenuFollowDate').text('🤍 Not Following').removeClass('vc-chip-follow');
        }

        if (data.subscribedFor > 0) {
            $('#kickContextMenuSubStatus').text(`⭐ Subbed ${data.subscribedFor}mo`).show();
        } else {
            $('#kickContextMenuSubStatus').hide();
        }

        if (data.createdAt) {
            const acctAge = formatAgeDuration(data.createdAt);
            const joined = formatShortDate(data.createdAt);
            $('#kickContextMenuCreatedAt').text(`🎂 Joined ${joined}${acctAge ? ' (' + acctAge + ')' : ''}`).show();
        }
        if (typeof data.followers === 'number' && data.followers > 0) {
            $('#kickContextMenuFollowers').text(`👥 ${formatCompactNumber(data.followers)} followers`).show();
        }

        if (menu.is(':visible')) {
            positionMenuWithinViewport(menu, clickX, clickY);
        }
    };

    const cached = kickUserInfoCache.get(cacheKey);
    if (cached) {
        applyKickUserInfo(cached);
    } else if (window.currentKickChannel) {
        fetch(`/api/kick/userinfo?channel=${encodeURIComponent(window.currentKickChannel)}&username=${encodeURIComponent(username)}`)
            .then(res => res.json())
            .then(data => {
                kickUserInfoCache.set(cacheKey, data);
                if (currentKickContextMenuData && currentKickContextMenuData.username === username) {
                    applyKickUserInfo(data);
                }
            })
            .catch(() => $('#kickContextMenuFollowDate').text('🔒 Follow status unavailable'));
    }
};

window.moderateKick = function (action, duration = null) {
    if (!currentKickContextMenuData) return;
    const { userId, messageId, username } = currentKickContextMenuData;

    if (!window.authorizedKickUser) {
        showNotification('Kick Moderation Failed: You must authorize Kick first!', 'error');
        return;
    }

    const currentChan = window.currentKickChannel || '';
    if (currentChan && window.authorizedKickUser.toLowerCase() !== currentChan.toLowerCase()) {
        showNotification(`Kick Moderation Failed: Authorized as '${window.authorizedKickUser}', connected to '${currentChan}'.`, 'error');
        return;
    }

    let reason = '';
    if (action === 'ban' || action === 'timeout') {
        reason = prompt(`Enter reason for Kick ${action}ing ${username} (optional):`);
        if (reason === null) return;
        reason = reason.trim();
    }

    $('#kickContextMenu').hide();

    fetch('/api/kick/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            action,
            targetUserId: userId,
            username,
            messageId,
            duration,
            reason,
            channel: currentChan
        })
    })
        .then(async res => {
            const data = await res.json();
            if (!res.ok || data.error) {
                showNotification('Kick Moderation Failed: ' + (data.message || data.error || 'Missing permissions.'), 'error');
            } else {
                showNotification('Kick moderation successful: ' + action, 'success');
                if (action === 'delete' && messageId) {
                    const el = document.getElementById(`kick-msg-${messageId}`);
                    if (el) $(el).find('span').css({ 'text-decoration': 'line-through', opacity: '0.5' });
                } else if (action === 'timeout' || action === 'ban') {
                    const cls = username.toLowerCase().replace(/[^a-z0-9_-]/g, '');
                    $(`.kick-user-${cls} span`).css({ 'text-decoration': 'line-through', opacity: '0.5' });
                }
            }
        })
        .catch(err => showNotification('Kick Moderation Failed: ' + err.message, 'error'));
};

// ==========================================================================
// 3. TWITCH PINNED MESSAGES
// ==========================================================================
window.stopPinnedMessagePolling = function () {
    if (twitchPinnedInterval) {
        clearInterval(twitchPinnedInterval);
        twitchPinnedInterval = null;
    }
    currentPinnedMessageId = null;
    locallyHiddenPinnedMessageId = null;
    $('#showPinnedBtn, #pinnedMessageContainer').hide();
    $('#pinnedMessageContent').empty();
};

function renderNativePinnedMessage(pin) {
    const text = escapeHtml(pin.message?.text || '');
    const pinner = escapeHtml(pin.pinned_by?.user_name || 'Moderator');

    const html = `
        <div style="font-size: 13px; margin-bottom: 2px;">
            <svg width="14" height="14" viewBox="0 0 24 24" style="fill: #e3e5eb; vertical-align: middle; margin-right: 2px;">
                <path fill-rule="evenodd" d="M18 4V2H6v2h2v5a3 3 0 0 0-3 3v4h14v-4a3 3 0 0 0-3-3V4h2Zm-1 10H7v-2a1 1 0 0 1 1-1h2V4h4v7h2a1 1 0 0 1 1 1v2Z" clip-rule="evenodd"></path><path d="M13 18h-2v4h2v-4Z"></path>
            </svg>
            <span style="color: #aaa;">Pinned by </span>
            <img src="https://static-cdn.jtvnw.net/badges/v1/3267646d-33f0-4b17-b3df-f923a41db1d0/3" style="height:14px;vertical-align:middle;margin:0 2px;" onerror="this.style.display='none'">
            <span style="color: #e3e5eb;">${pinner}</span>
        </div>
        <div style="font-size: 14px; font-weight: bold; margin: 4px 0;">${text}</div>
    `;

    $('#pinnedMessageContent').css('opacity', '1').html(html);
    if (!$('#pinnedMessageContainer').is(':visible')) {
        $('#pinnedMessageContainer').css('flex-shrink', '0').slideDown(200);
    }
}

function checkTwitchPinnedMessage(roomId) {
    if (document.hidden || !roomId || roomId === 'null' || roomId === 'undefined') return;

    fetch(`/api/twitch/pins/${encodeURIComponent(roomId)}`)
        .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then(data => {
            if (data.unauthenticated) {
                if (twitchPinnedInterval) {
                    clearInterval(twitchPinnedInterval);
                    twitchPinnedInterval = null;
                }
                return;
            }
            if (data?.data?.length > 0) {
                const pin = data.data[0];
                if (pin.message_id !== currentPinnedMessageId) {
                    currentPinnedMessageId = pin.message_id;
                    locallyHiddenPinnedMessageId = null;
                    $('#showPinnedBtn').hide();
                    renderNativePinnedMessage(pin);
                } else if (locallyHiddenPinnedMessageId === currentPinnedMessageId) {
                    $('#showPinnedBtn').show();
                }
            } else if (currentPinnedMessageId !== null) {
                currentPinnedMessageId = null;
                window.hidePinnedMessage(true);
            }
        })
        .catch(() => {});
}

window.startPinnedMessagePolling = function (roomId) {
    if (isObsOverlayPage() || !roomId) return;
    if (twitchPinnedInterval) clearInterval(twitchPinnedInterval);
    checkTwitchPinnedMessage(roomId);
    twitchPinnedInterval = setInterval(() => checkTwitchPinnedMessage(roomId), 10000);
};

window.pinCurrentMessage = function () {
    if (!currentTwitchContextMenuData) return;
    const { roomId, messageId } = currentTwitchContextMenuData;
    $('#twitchContextMenu').hide();

    fetch('/api/twitch/pins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ broadcasterId: roomId, messageId, action: 'pin' })
    })
        .then(res => res.json())
        .then(data => {
            if (data.error) showNotification('Failed to pin: ' + (data.message || data.error), 'error');
            else showNotification('Message pinned successfully!', 'success');
        })
        .catch(err => showNotification('Error pinning: ' + err.message, 'error'));
};

window.unpinMessage = function () {
    if (!window.currentTwitchRoomId || !currentPinnedMessageId) return;
    fetch('/api/twitch/pins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ broadcasterId: window.currentTwitchRoomId, messageId: currentPinnedMessageId, action: 'unpin' })
    })
        .then(res => res.json())
        .then(data => {
            if (data.error) showNotification('Failed to unpin: ' + (data.message || data.error), 'error');
            else window.hidePinnedMessage(true);
        })
        .catch(err => showNotification('Error unpinning: ' + err.message, 'error'));
};

window.hidePinnedMessage = function (fullyUnpinned = false) {
    if (!fullyUnpinned) {
        locallyHiddenPinnedMessageId = currentPinnedMessageId;
        $('#showPinnedBtn').fadeIn(200);
    } else {
        locallyHiddenPinnedMessageId = null;
        $('#showPinnedBtn').fadeOut(200);
    }
    $('#pinnedMessageContent').css('opacity', '0');
    setTimeout(() => {
        $('#pinnedMessageContainer').slideUp(300, function () {
            if (fullyUnpinned) $('#pinnedMessageContent').empty();
        });
    }, 150);
};

window.showPinnedMessage = function () {
    locallyHiddenPinnedMessageId = null;
    $('#showPinnedBtn').fadeOut(200);
    $('#pinnedMessageContainer').css('flex-shrink', '0').slideDown(300, function () {
        $('#pinnedMessageContent').css('opacity', '1');
    });
};

// ==========================================================================
// 4. CLIPS, CHAT SEND, REPLY & EMOTE PICKER
// ==========================================================================
window.createTwitchClip = function () {
    if (!window.currentTwitchChannelName) {
        showNotification('Twitch channel name not available. Make sure you are connected to Twitch.', 'error');
        return;
    }

    $('#twitchClipButton').prop('disabled', true).val('Clipping... ⏳');
    const clipWindow = window.open('', '_blank');
    if (clipWindow) {
        clipWindow.document.write('<body style="background:#1a1a1a;color:white;display:flex;flex-direction:column;justify-content:center;align-items:center;height:100vh;font-family:sans-serif;"><h2 id="clip-status">Creating your clip with Twitch...</h2><div id="clip-link"></div></body>');
    }

    fetch('/api/twitch/clip/' + encodeURIComponent(window.currentTwitchChannelName), { method: 'POST' })
        .then(res => res.json())
        .then(data => {
            $('#twitchClipButton').prop('disabled', false).val('Clip Stream 🎬');
            if (!clipWindow) return;
            if (data.error || data.message) {
                clipWindow.document.getElementById('clip-status').innerText = 'Failed to create clip: ' + (data.message || data.error);
                clipWindow.document.getElementById('clip-status').style.color = '#ff5555';
            } else if (data.edit_url) {
                clipWindow.document.getElementById('clip-status').innerText = 'Clip Created Successfully!';
                clipWindow.document.getElementById('clip-status').style.color = '#55ff55';
                const linkEl = clipWindow.document.createElement('a');
                linkEl.href = data.edit_url;
                linkEl.textContent = 'Click here to edit your clip 🎬';
                linkEl.style.cssText = 'color:#bf94ff;font-size:24px;text-decoration:none;border:2px solid #bf94ff;padding:12px 24px;border-radius:8px;font-weight:bold;display:inline-block;margin-top:16px;';
                clipWindow.document.getElementById('clip-link').appendChild(linkEl);
            }
        })
        .catch(err => {
            $('#twitchClipButton').prop('disabled', false).val('Clip Stream 🎬');
            if (clipWindow) clipWindow.close();
            showNotification('Error creating clip: ' + err.message, 'error');
        });
};

window.prepareReply = function () {
    if (!currentTwitchContextMenuData) return;
    replyParentMessageId = currentTwitchContextMenuData.messageId;
    $('#replyUsername').text('@' + currentTwitchContextMenuData.username);
    $('#replyIndicator').show();
    $('#twitchContextMenu').hide();
    $('#chatInputContainer').css('display', 'flex');
    $('#chatInput').focus();
};

window.cancelReply = function () {
    replyParentMessageId = null;
    $('#replyIndicator').hide();
    $('#chatInput').focus();
};

window.handleChatInputKeyPress = function (e) {
    if (e.key === 'Enter') window.sendTwitchChat();
};

window.sendTwitchChat = function () {
    const input = $('#chatInput');
    const msg = (input.val() || '').trim();
    if (!msg) return;

    input.prop('disabled', true);
    $('#sendChatBtn').prop('disabled', true);

    if (msg.toLowerCase() === '/clear') {
        fetch('/api/twitch/moderate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'clear', broadcasterId: window.currentTwitchRoomId })
        })
            .then(res => res.json())
            .then(data => {
                input.val('');
                if (data.error) showNotification(`Error: ${data.message || data.error}`, 'error');
                else showNotification('Chat cleared', 'success');
            })
            .catch(err => showNotification(`Failed: ${err.message}`, 'error'))
            .finally(() => {
                input.prop('disabled', false).focus();
                $('#sendChatBtn').prop('disabled', false);
            });
        return;
    }

    fetch('/api/twitch/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            broadcasterId: (currentTwitchContextMenuData && replyParentMessageId)
                ? currentTwitchContextMenuData.roomId
                : window.currentTwitchRoomId,
            message: msg,
            replyMessageId: replyParentMessageId
        })
    })
        .then(res => res.json())
        .then(data => {
            if (data.error) {
                showNotification('Chat Error: ' + (data.message || data.error), 'error');
            } else {
                input.val('');
                window.cancelReply();
            }
        })
        .catch(err => showNotification('Failed to send chat: ' + err.message, 'error'))
        .finally(() => {
            input.prop('disabled', false).focus();
            $('#sendChatBtn').prop('disabled', false);
        });
};

let cachedTwitchChannelEmotes = [];
let cachedTwitchGlobalEmotes = [];
let activeEmotePickerTab = 'all';

window.setEmotePickerTab = function (provider) {
    activeEmotePickerTab = provider || 'all';
    $('.emote-tab-btn').removeClass('active');
    $(`.emote-tab-btn[data-provider="${CSS.escape(activeEmotePickerTab)}"]`).addClass('active');
    window.renderFilteredEmotePicker();
};

function renderNormalizedEmoteGrid(containerSelector, emotesArray, maxItems = 180) {
    const container = $(containerSelector);
    if (!container.length) return;
    container.empty();
    if (!emotesArray || emotesArray.length === 0) {
        container.html('<div style="color: #888; font-size: 11px;">No matching emotes.</div>');
        return;
    }
    const frag = document.createDocumentFragment();
    const slice = emotesArray.slice(0, maxItems);
    for (const emote of slice) {
        const img = document.createElement('img');
        img.className = 'emote-img';
        img.src = emote.url;
        img.title = emote.provider ? `${emote.name} (${emote.provider.toUpperCase()})` : emote.name;
        img.alt = emote.name;
        img.loading = 'lazy';
        img.decoding = 'async';
        img.onerror = function () { this.style.display = 'none'; };
        img.addEventListener('click', () => window.insertEmote(emote.name));
        frag.appendChild(img);
    }
    container[0].appendChild(frag);
    if (emotesArray.length > maxItems) {
        const note = document.createElement('div');
        note.style.cssText = 'width:100%;color:#888;font-size:11px;margin-top:4px;';
        note.textContent = `Showing ${maxItems} of ${emotesArray.length} — type above to search all`;
        container[0].appendChild(note);
    }
}

window.renderEnabledEmoteProvidersBar = function () {
    const bar = $('#enabledEmoteProvidersBar');
    if (!bar.length || typeof window.getEmoteProviderLinks !== 'function') return;

    const { enabledBarItems } = window.getEmoteProviderLinks();
    if (!enabledBarItems || enabledBarItems.length === 0) {
        bar.hide().empty();
        return;
    }

    const html = enabledBarItems.map((item) => {
        const safeUrl = sanitizeUrl(item.url);
        if (!safeUrl) return '';
        const providerCls = `ep-pill-${escapeHtml(item.provider)}`;
        const dotHtml = item.showPlatformDot
            ? `<span class="ep-platform-dot ep-dot-${escapeHtml(item.platform)}" title="${escapeHtml(item.platform)}"></span>`
            : '';
        const chanLabel = item.channel ? `${item.channel}'s ` : '';
        const title = `Open ${chanLabel}${item.label} emotes (${item.count} enabled)`;
        return (
            `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" ` +
                `class="emote-provider-pill ${providerCls}" title="${escapeHtml(title)}">` +
                `${dotHtml}<span class="ep-name">${escapeHtml(item.label)}</span>` +
                `<span class="ep-count">${item.count}</span>` +
                `<span class="ep-arrow">↗</span>` +
            `</a>`
        );
    }).join('');

    bar.html(html).css('display', 'inline-flex');
};

function renderEmotePickerProviderLinks() {
    const wrap = $('#emotePickerProviderLinks');
    if (!wrap.length) return;

    const info = typeof window.getEmoteProviderLinks === 'function'
        ? window.getEmoteProviderLinks()
        : { enabledBarItems: [], pickerLinks: {} };
    const links = info.pickerLinks || {};

    if (activeEmotePickerTab === 'twitch') {
        const chan = String(window.currentTwitchChannelName || '').trim().replace(/^#/, '');
        if (!chan) {
            wrap.hide().empty();
            return;
        }
        const url = sanitizeUrl(`https://www.twitch.tv/${encodeURIComponent(chan)}`);
        wrap.html(
            `<a href="${url}" target="_blank" rel="noopener noreferrer" class="emote-provider-pill ep-pill-twitch ep-pill-wide">` +
                `<span>Open ${escapeHtml(chan)} on Twitch</span><span class="ep-arrow">↗</span>` +
            `</a>`
        ).css('display', 'flex');
        return;
    }

    if (activeEmotePickerTab === '7tv' || activeEmotePickerTab === 'bttv' || activeEmotePickerTab === 'ffz') {
        const meta = links[activeEmotePickerTab];
        if (!meta || !meta.url) {
            wrap.hide().empty();
            return;
        }
        const safeUrl = sanitizeUrl(meta.url);
        const text = meta.enabled
            ? `All ${meta.channel ? meta.channel + "'s " : ''}${meta.label} Emotes (${meta.channelCount})`
            : `Browse Global ${meta.label} Emotes`;
        wrap.html(
            `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" class="emote-provider-pill ep-pill-${escapeHtml(meta.provider)} ep-pill-wide">` +
                `<span>${escapeHtml(text)}</span><span class="ep-arrow">↗</span>` +
            `</a>`
        ).css('display', 'flex');
        return;
    }

    // 'all' tab: show enabled channel provider pills, or fallback browse links if none enabled yet
    const ordered = ['7tv', 'bttv', 'ffz'].map(k => links[k]).filter(Boolean);
    const enabledOnes = ordered.filter(m => m.enabled);
    const listToShow = enabledOnes.length > 0 ? enabledOnes : ordered;

    const pills = listToShow.map((m) => {
        const safeUrl = sanitizeUrl(m.url);
        if (!safeUrl) return '';
        const countBadge = m.enabled ? `<span class="ep-count">${m.channelCount}</span>` : '';
        const title = m.enabled
            ? `Open ${m.channel ? m.channel + "'s " : ''}${m.label} enabled emotes (${m.channelCount})`
            : `Browse Global ${m.label} emotes`;
        return (
            `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" ` +
                `class="emote-provider-pill ep-pill-${escapeHtml(m.provider)}" title="${escapeHtml(title)}">` +
                `<span class="ep-name">${escapeHtml(m.label)}</span>${countBadge}<span class="ep-arrow">↗</span>` +
            `</a>`
        );
    }).join('');

    const label = enabledOnes.length > 0 ? 'Enabled:' : 'Browse:';
    wrap.html(`<span class="ep-links-label">${label}</span>${pills}`).css('display', 'flex');
}

window.renderFilteredEmotePicker = function () {
    const query = ($('#emoteSearchInput').val() || '').trim().toLowerCase();
    const matchesQuery = (em) => !query || String(em.name || '').toLowerCase().includes(query);
    const showTwitch = activeEmotePickerTab === 'all' || activeEmotePickerTab === 'twitch';
    const showThirdParty = activeEmotePickerTab !== 'twitch';

    $('#twitchEmotesSection').toggle(showTwitch);
    $('#thirdPartyEmotesSection').toggle(showThirdParty);
    renderEmotePickerProviderLinks();

    if (showTwitch) {
        renderNormalizedEmoteGrid('#channelEmotesGrid', cachedTwitchChannelEmotes.filter(matchesQuery), 120);
        renderNormalizedEmoteGrid('#globalEmotesGrid', cachedTwitchGlobalEmotes.filter(matchesQuery), 120);
    }

    if (showThirdParty) {
        const allThirdParty = typeof window.getThirdPartyEmotesForPicker === 'function'
            ? window.getThirdPartyEmotesForPicker()
            : [];
        const filtered = allThirdParty.filter((em) => {
            if (activeEmotePickerTab !== 'all' && em.provider !== activeEmotePickerTab) return false;
            return matchesQuery(em);
        });
        const label = activeEmotePickerTab === 'all' ? '7TV / BTTV / FFZ' : activeEmotePickerTab.toUpperCase();
        $('#thirdPartyEmotesHeading').text(`${label} (${filtered.length})`);
        renderNormalizedEmoteGrid('#thirdPartyEmotesGrid', filtered, 180);
    }
};

window.refreshThirdPartyEmotePicker = function () {
    if ($('#emotePicker').is(':visible')) {
        window.renderFilteredEmotePicker();
    }
};

window.toggleEmotePicker = function () {
    const picker = $('#emotePicker');
    if (picker.is(':visible')) {
        picker.hide();
    } else {
        picker.show();
        if (!emotesLoaded && window.currentTwitchRoomId && window.currentTwitchRoomId !== 'null') {
            window.loadEmotes(window.currentTwitchRoomId);
        }
        window.renderFilteredEmotePicker();
        $('#emoteSearchInput').focus();
    }
};

window.loadEmotes = function (broadcasterId) {
    if (!broadcasterId || broadcasterId === 'null' || broadcasterId === 'undefined') {
        cachedTwitchChannelEmotes = [];
        cachedTwitchGlobalEmotes = [];
        $('#channelEmotesGrid, #globalEmotesGrid').html('<div style="color: #aaa; font-size: 12px;">No channel connected.</div>');
        return;
    }
    $('#channelEmotesGrid, #globalEmotesGrid').html('<div style="color: #aaa; font-size: 12px;">Loading...</div>');

    fetch(`/api/twitch/emotes/${encodeURIComponent(broadcasterId)}`)
        .then(res => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
        .then(data => {
            if (data.error && !data.channelEmotes && !data.globalEmotes) throw new Error(data.error);
            const mapTwitch = (arr) => (Array.isArray(arr) ? arr : []).map((e) => ({
                name: e.name,
                url: `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(e.id)}/default/dark/2.0`,
                provider: 'twitch'
            }));
            cachedTwitchChannelEmotes = mapTwitch(data.channelEmotes);
            cachedTwitchGlobalEmotes = mapTwitch(data.globalEmotes);
            emotesLoaded = true;
            window.renderFilteredEmotePicker();
        })
        .catch(err => {
            cachedTwitchChannelEmotes = [];
            cachedTwitchGlobalEmotes = [];
            $('#channelEmotesGrid').empty().append($('<div style="color:#ff5555;font-size:12px;">').text(`Failed to load emotes: ${err.message}`));
            $('#globalEmotesGrid').empty();
        });
};

window.insertEmote = function (emoteName) {
    const input = $('#chatInput');
    const currentVal = input.val() || '';
    const cursorPos = input.prop('selectionStart') || currentVal.length;
    const before = currentVal.substring(0, cursorPos);
    const after = currentVal.substring(cursorPos);
    const spaceBefore = (before.length === 0 || before.endsWith(' ')) ? '' : ' ';
    const spaceAfter = (after.length === 0 || after.startsWith(' ')) ? '' : ' ';

    input.val(before + spaceBefore + emoteName + spaceAfter + after);
    const newPos = cursorPos + spaceBefore.length + emoteName.length + spaceAfter.length;
    input.focus();
    input[0].setSelectionRange(newPos, newPos);
};

// ==========================================================================
// 5. BANNED USERS & CHANNEL ACTIONS / RAID MODALS
// ==========================================================================
window.closeBannedUsersModal = function () {
    $('#bannedUsersModal, #bannedUsersBackdrop').hide();
};

window.showBannedUsersModal = function () {
    const modal = $('#bannedUsersModal');
    if (modal.is(':visible')) {
        window.closeBannedUsersModal();
        return;
    }
    if (!window.currentTwitchRoomId) {
        showNotification('Not connected to Twitch', 'error');
        return;
    }

    modal.show();
    $('#bannedUsersBackdrop').show();
    const list = $('#bannedUsersList');
    list.html('<div style="text-align: center; color: #aaa;">Loading...</div>');

    fetch(`/api/twitch/banned?broadcasterId=${encodeURIComponent(window.currentTwitchRoomId)}`)
        .then(res => res.json())
        .then(data => {
            if (data.error) throw new Error(data.message || data.error);
            list.empty();

            if (!data.data || data.data.length === 0) {
                list.html('<div style="text-align: center; color: #aaa;">No banned or timed-out users.</div>');
                return;
            }

            data.data.forEach((user) => {
                const isTimeout = Boolean(user.expires_at);
                const dateStr = isTimeout ? escapeHtml(new Date(user.expires_at).toLocaleString()) : 'Permanent';
                const typeLabel = isTimeout
                    ? `<span style="color: #ffaa00; font-size: 11px;">Timeout until ${dateStr}</span>`
                    : '<span style="color: #ff5555; font-size: 11px;">Banned</span>';
                const unbanBtnText = isTimeout ? 'Untimeout' : 'Unban';
                const safeName = escapeHtml(user.user_name);
                const safeReason = user.reason
                    ? `<span style="color: #aaa; font-size: 11px; margin-top: 4px; overflow-wrap: break-word;">Reason: ${escapeHtml(user.reason)}</span>`
                    : '';

                const item = $(`
                    <div style="display: flex; justify-content: space-between; align-items: center; background: #2a2a2a; padding: 8px 10px; border-radius: 4px; margin-bottom: 6px;">
                        <div style="display: flex; flex-direction: column; max-width: 70%;">
                            <strong style="color: #9146FF; font-size: 14px;">${safeName}</strong>
                            ${typeLabel}
                            ${safeReason}
                        </div>
                        <button class="unban-btn" style="background: transparent; color: #ff5555; border: 1px solid #ff5555; padding: 4px 8px; border-radius: 4px; cursor: pointer; font-size: 12px; transition: background 0.2s;">${unbanBtnText}</button>
                    </div>
                `);

                item.find('.unban-btn')
                    .hover(
                        function () { $(this).css({ background: '#ff5555', color: '#fff' }); },
                        function () { $(this).css({ background: 'transparent', color: '#ff5555' }); }
                    )
                    .on('click', function () {
                        if (!confirm(`Are you sure you want to ${unbanBtnText.toLowerCase()} ${user.user_name}?`)) return;
                        const btn = $(this).prop('disabled', true).text('...');
                        fetch('/api/twitch/moderate', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ action: 'unban', targetUserId: user.user_id, broadcasterId: window.currentTwitchRoomId })
                        })
                            .then(res => res.json())
                            .then(resData => {
                                if (resData.error) throw new Error(resData.message || resData.error);
                                showNotification(`${unbanBtnText} successful for ${user.user_name}`, 'success');
                                item.fadeOut(300, function () {
                                    $(this).remove();
                                    if ($('#bannedUsersList').children().length === 0) {
                                        $('#bannedUsersList').html('<div style="text-align: center; color: #aaa;">No banned or timed-out users.</div>');
                                    }
                                });
                            })
                            .catch(err => {
                                btn.prop('disabled', false).text(unbanBtnText);
                                showNotification(`Failed to ${unbanBtnText.toLowerCase()} ${user.user_name}: ${err.message}`, 'error');
                            });
                    });

                list.append(item);
            });
        })
        .catch(err => {
            $('#bannedUsersList').empty().append($('<div style="color:#ff5555;text-align:center;">').text(`Error: ${err.message}`));
        });
};

window.showChannelActionsModal = function () {
    if (!$('#channelActionsModal').is(':visible')) {
        $('#channelActionsModal, #channelActionsBackdrop').show();
        window.switchChannelActionTab('info');
        fetchCurrentStreamInfo();
    } else {
        $('#channelActionsModal, #channelActionsBackdrop').hide();
    }
};

window.switchChannelActionTab = function (tab) {
    if (tab === 'info') {
        $('#sectionStreamInfo').show();
        $('#sectionRaid').hide();
        $('#tabStreamInfo').css({ background: '#9146FF', color: 'white', border: 'none' });
        $('#tabRaid').css({ background: 'transparent', color: '#aaa', border: '1px solid #444' });
    } else {
        $('#sectionStreamInfo').hide();
        $('#sectionRaid').show();
        $('#tabRaid').css({ background: '#9146FF', color: 'white', border: 'none' });
        $('#tabStreamInfo').css({ background: 'transparent', color: '#aaa', border: '1px solid #444' });
    }
};

window.selectStreamPlatform = function (platform) {
    currentStreamPlatform = platform;
    if (platform === 'twitch') {
        $('#streamPlatformTwitchBtn').css({ background: '#9146FF', color: 'white', border: 'none' });
        $('#streamPlatformKickBtn').css({ background: '#1c1e29', color: '#53fc18', border: '1px solid #53fc18' });
    } else {
        $('#streamPlatformKickBtn').css({ background: '#53fc18', color: 'black', border: 'none' });
        $('#streamPlatformTwitchBtn').css({ background: '#1c1e29', color: '#9146FF', border: '1px solid #9146FF' });
    }
    $('#categoryContainer').show();
    fetchCurrentStreamInfo();
};

function fetchCurrentStreamInfo() {
    const enableInputs = () => {
        $('#streamTitleInput, #streamGameInput, #saveStreamInfoBtn').prop('disabled', false).css('opacity', '1');
    };

    if (currentStreamPlatform === 'kick') {
        const kickChannel = ($('#kickLinkInput').val() || '').trim() || window.currentKickChannel || window.authorizedKickUser || '';
        if (!kickChannel) {
            $('#streamTitleInput').val('').attr('placeholder', 'Enter Kick stream title...');
            $('#streamGameInput').val('').attr('placeholder', 'Search category or game...');
            enableInputs();
            return;
        }
        fetch('/api/kick/channel?channel=' + encodeURIComponent(kickChannel))
            .then(res => res.json())
            .then(data => {
                $('#streamTitleInput').val(data.title || '').attr('placeholder', 'Enter Kick stream title...');
                $('#streamGameInput').val(data.category_name || '').attr('placeholder', 'Search category or game...');
                $('#streamGameIdInput').val(data.category_id || '');
                enableInputs();
            })
            .catch(() => {
                $('#streamTitleInput').val('').attr('placeholder', 'Enter Kick stream title...');
                $('#streamGameInput').val('').attr('placeholder', 'Search category or game...');
                enableInputs();
            });
        return;
    }

    if (!window.currentTwitchRoomId) {
        $('#streamTitleInput').attr('placeholder', 'Not connected to Twitch');
        enableInputs();
        return;
    }

    fetch('/api/twitch/channel?broadcasterId=' + encodeURIComponent(window.currentTwitchRoomId))
        .then(res => res.json())
        .then(data => {
            if (data.error) throw new Error(data.message || data.error);
            $('#streamTitleInput').val(data.title || '');
            $('#streamGameInput').val(data.game_name || '');
            $('#streamGameIdInput').val(data.game_id || '');
            enableInputs();
        })
        .catch(() => {
            $('#streamTitleInput').attr('placeholder', 'Failed to load title');
            enableInputs();
        });
}

window.saveStreamInfo = function () {
    const title = ($('#streamTitleInput').val() || '').trim();
    const gameNameInput = ($('#streamGameInput').val() || '').trim();
    let gameId = $('#streamGameIdInput').val();

    const saveBtn = $('#saveStreamInfoBtn');
    const oldBtnText = saveBtn.text();
    saveBtn.text('Saving...').prop('disabled', true);

    if (currentStreamPlatform === 'kick') {
        const submitSaveKick = (finalCategoryId) => {
            fetch('/api/kick/channel', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title, category_id: finalCategoryId, category_name: gameNameInput })
            })
                .then(res => res.json())
                .then(data => {
                    if (data.error) throw new Error(data.message || data.error);
                    showNotification('Kick Stream Info updated successfully!', 'success');
                    $('#channelActionsModal, #channelActionsBackdrop').hide();
                })
                .catch(err => showNotification('Failed to update Kick info: ' + err.message, 'error'))
                .finally(() => saveBtn.text(oldBtnText).prop('disabled', false));
        };

        if (gameNameInput && !gameId) {
            fetch('/api/kick/categories/search?q=' + encodeURIComponent(gameNameInput))
                .then(res => res.json())
                .then(data => submitSaveKick(data.data?.[0]?.id || ''))
                .catch(() => submitSaveKick(''));
        } else {
            submitSaveKick(gameId);
        }
        return;
    }

    if (!window.currentTwitchRoomId) {
        showNotification('Not connected to Twitch!', 'error');
        saveBtn.text(oldBtnText).prop('disabled', false);
        return;
    }

    const submitSaveTwitch = (finalGameId) => {
        fetch('/api/twitch/channel', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ broadcasterId: window.currentTwitchRoomId, title, game_id: finalGameId })
        })
            .then(res => res.json())
            .then(data => {
                if (data.error) throw new Error(data.message || data.error);
                showNotification('Stream info updated successfully!', 'success');
                $('#channelActionsModal, #channelActionsBackdrop').hide();
            })
            .catch(err => showNotification('Failed: ' + err.message, 'error'))
            .finally(() => saveBtn.text(oldBtnText).prop('disabled', false));
    };

    if (gameNameInput && !gameId) {
        fetch('/api/twitch/search-categories?query=' + encodeURIComponent(gameNameInput))
            .then(res => res.json())
            .then(data => submitSaveTwitch(data.data?.[0]?.id || ''))
            .catch(() => submitSaveTwitch(''));
    } else {
        if (!gameNameInput) gameId = '';
        submitSaveTwitch(gameId);
    }
};

window.startRaid = function () {
    if (!window.currentTwitchRoomId) return;
    const targetUsername = ($('#raidChannelInput').val() || '').trim();
    if (!targetUsername) return;

    fetch('/api/twitch/raid', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ broadcasterId: window.currentTwitchRoomId, targetUsername })
    })
        .then(res => res.json())
        .then(data => {
            if (data.error) throw new Error(data.message || data.error);
            showNotification('Raid started!', 'success');
            $('#raidChannelInput').val('');
        })
        .catch(err => showNotification('Raid failed: ' + err.message, 'error'));
};

window.cancelRaid = function () {
    if (!window.currentTwitchRoomId) return;
    fetch('/api/twitch/raid', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ broadcasterId: window.currentTwitchRoomId })
    })
        .then(res => res.json())
        .then(data => {
            if (data.error) throw new Error(data.message || data.error);
            showNotification('Raid cancelled!', 'success');
        })
        .catch(err => showNotification('Cancel failed: ' + err.message, 'error'));
};

// ==========================================================================
// 6. GLOBAL CLICK-OUTSIDE & SEARCH INPUT DELEGATION
// ==========================================================================
function initModerationListeners() {
    $(document).off('click._modDismiss keydown._modDismiss');
    $(document).on('click._modDismiss', (e) => {
        const target = $(e.target);
        if (!target.closest('#twitchContextMenu').length) $('#twitchContextMenu').hide();
        if (!target.closest('#kickContextMenu').length) $('#kickContextMenu').hide();
        if (!target.closest('#emotePicker, #toggleEmotePickerBtn').length) $('#emotePicker').hide();
        if (!target.closest('#streamGameInput, #gameSearchResults').length) $('#gameSearchResults').hide();
        if (!target.closest('#raidChannelInput, #raidSearchResults').length) $('#raidSearchResults').hide();
    });
    $(document).on('keydown._modDismiss', (e) => {
        if (e.key === 'Escape') {
            $('#twitchContextMenu, #kickContextMenu, #emotePicker, #gameSearchResults, #raidSearchResults').hide();
        }
    });

    $(document).on('input', '#streamGameInput', function () {
        $('#streamGameIdInput').val('');
        clearTimeout(gameSearchTimeout);
        const query = ($(this).val() || '').trim();
        if (!query) {
            $('#gameSearchResults').hide().empty();
            return;
        }

        gameSearchTimeout = setTimeout(() => {
            const searchUrl = currentStreamPlatform === 'kick'
                ? '/api/kick/categories/search?q=' + encodeURIComponent(query)
                : '/api/twitch/search-categories?query=' + encodeURIComponent(query);

            fetch(searchUrl)
                .then(res => res.json())
                .then(data => {
                    if (data.error) return;
                    const resultsBox = $('#gameSearchResults').empty();
                    if (data.data?.length) {
                        const imgStyle = currentStreamPlatform === 'kick'
                            ? 'width:28px;height:28px;object-fit:cover;border-radius:4px;vertical-align:middle;margin-right:8px;'
                            : 'width:24px;height:32px;vertical-align:middle;margin-right:8px;';

                        data.data.forEach((game) => {
                            const div = $('<div class="game-search-item"></div>');
                            div.html(`<img src="${sanitizeUrl(game.box_art_url)}" style="${imgStyle}"><span>${escapeHtml(game.name)}</span>`);
                            div.on('click', () => {
                                $('#streamGameInput').val(game.name);
                                $('#streamGameIdInput').val(game.id);
                                resultsBox.hide();
                            });
                            resultsBox.append(div);
                        });
                        resultsBox.show();
                    } else {
                        resultsBox.hide();
                    }
                })
                .catch(() => {});
        }, 400);
    });

    $(document).on('input', '#raidChannelInput', function () {
        clearTimeout(raidSearchTimeout);
        const query = ($(this).val() || '').trim();
        if (!query) {
            $('#raidSearchResults').hide().empty();
            return;
        }

        raidSearchTimeout = setTimeout(() => {
            fetch('/api/twitch/search-channels?query=' + encodeURIComponent(query))
                .then(res => res.json())
                .then(data => {
                    if (data.error) return;
                    const resultsBox = $('#raidSearchResults').empty();
                    if (data.data?.length) {
                        data.data.forEach((channel) => {
                            const div = $('<div class="game-search-item" style="display:flex;align-items:center;justify-content:space-between;"></div>');
                            div.html(`
                                <div style="display:flex;align-items:center;">
                                    <img src="${sanitizeUrl(channel.thumbnail_url)}" style="width:24px;height:24px;border-radius:50%;vertical-align:middle;margin-right:8px;">
                                    <span>${escapeHtml(channel.display_name)}</span>
                                </div>
                                <span style="color:#ff5555;font-size:0.9em;">🔴 ${(channel.viewer_count || 0).toLocaleString()}</span>
                            `);
                            div.on('click', () => {
                                $('#raidChannelInput').val(channel.display_name);
                                resultsBox.hide();
                            });
                            resultsBox.append(div);
                        });
                        resultsBox.show();
                    } else {
                        resultsBox.hide();
                    }
                })
                .catch(() => {});
        }, 400);
    });
}
window.initModerationListeners = initModerationListeners;

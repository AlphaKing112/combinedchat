/* ==========================================================================
   Tab Navigation, Smart Split-View Browser & Unified Dock Resizing
   ========================================================================== */

let customTabs = [];
let activeTabId = 'main';
const externalTabWindows = {};
const tabHistoryStacks = {}; // tabId -> { urls: string[], index: number }

function loadSavedCustomTabs() {
    try {
        const saved = localStorage.getItem('combinedchat_custom_tabs');
        if (saved) {
            const all = JSON.parse(saved);
            customTabs = Array.isArray(all)
                ? all.filter(tab => tab && typeof tab.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(tab.id) && tab.url)
                : [];
        }
    } catch (e) {
        customTabs = [];
    }
}

function saveCustomTabsToStorage() {
    try {
        localStorage.setItem('combinedchat_custom_tabs', JSON.stringify(customTabs));
    } catch (e) {}
}

function getTabPlatform(url) {
    if (!url) return { icon: '🌐', name: 'Web' };
    const u = url.toLowerCase();
    if (u.includes('youtube.com') || u.includes('youtu.be')) return { icon: '🔴', name: 'YouTube' };
    if (u.includes('twitch.tv')) return { icon: '💜', name: 'Twitch' };
    if (u.includes('kick.com')) return { icon: '💚', name: 'Kick' };
    if (u.includes('streamelements.com')) return { icon: '⚡', name: 'StreamElements' };
    if (u.includes('spotify.com')) return { icon: '🟢', name: 'Spotify' };
    if (u.includes('discord.com')) return { icon: '💬', name: 'Discord' };
    if (u.includes('tiktok.com')) return { icon: '🎵', name: 'TikTok' };
    if (u.includes('reddit.com')) return { icon: '🟠', name: 'Reddit' };
    if (u.includes('github.com')) return { icon: '🐙', name: 'GitHub' };
    if (u.includes('x.com') || u.includes('twitter.com')) return { icon: '✖️', name: 'X' };
    return { icon: '🌐', name: 'Web' };
}

function deriveTabTitle(url) {
    const platform = getTabPlatform(url);
    if (platform.name !== 'Web') return platform.name;
    try {
        return new URL(url).hostname.replace(/^www\./i, '');
    } catch (e) {
        return 'Website';
    }
}

function isStreamElementsTabUrl(url) {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === 'streamelements.com' || host.endsWith('.streamelements.com');
    } catch (e) {
        return false;
    }
}

window.openAddPageModal = function () {
    $('#newTabUrl').val('');
    $('#addPageModalOverlay').css('display', 'flex');
    setTimeout(() => $('#newTabUrl').focus(), 80);
};

window.closeAddPageModal = function () {
    $('#addPageModalOverlay').hide();
};

function isNativeEmbedUrl(url) {
    if (!url) return false;
    const u = url.toLowerCase();
    return u.includes('youtube.com/embed') ||
        u.includes('player.twitch.tv') ||
        u.includes('twitch.tv/embed') ||
        u.includes('clips.twitch.tv/embed') ||
        u.includes('player.kick.com') ||
        u.includes('kick.com/popout') ||
        u.includes('tiktok.com/embed') ||
        u.includes('open.spotify.com/embed') ||
        u.includes('w.soundcloud.com/player') ||
        u.includes('player.vimeo.com/video') ||
        u.includes('platform.twitter.com/embed') ||
        u.includes('localhost') ||
        u.includes('127.0.0.1');
}

function formatTabUrl(inputUrl) {
    let url = (inputUrl || '').trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) {
        url = (!url.includes('.') || url.includes(' '))
            ? 'https://duckduckgo.com/?q=' + encodeURIComponent(url)
            : 'https://' + url;
    }

    const parentHost = window.location.hostname || 'localhost';

    try {
        const parsed = new URL(url);
        const rawHost = parsed.hostname.toLowerCase();
        const host = rawHost.replace(/^(www\.|m\.|music\.|gaming\.)/, '');
        const pathParts = parsed.pathname.split('/').filter(Boolean);

        // YouTube
        if (host === 'youtube.com' || host === 'youtu.be') {
            let videoId = null;
            if (host === 'youtu.be') videoId = pathParts[0];
            else if (parsed.pathname.startsWith('/watch')) videoId = parsed.searchParams.get('v');
            else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/live/') || parsed.pathname.startsWith('/v/')) {
                videoId = pathParts[1] || pathParts[0];
            }

            const listId = parsed.searchParams.get('list');
            const searchQuery = parsed.searchParams.get('search_query');

            if (videoId) url = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&enablejsapi=1`;
            else if (listId) url = `https://www.youtube.com/embed/videoseries?list=${encodeURIComponent(listId)}`;
            else if (searchQuery) url = `https://www.youtube.com/embed?listType=search&list=${encodeURIComponent(searchQuery)}`;
        }

        // Twitch
        if (host === 'twitch.tv' || host === 'clips.twitch.tv') {
            if (host === 'clips.twitch.tv' && pathParts[0]) {
                url = `https://clips.twitch.tv/embed?clip=${encodeURIComponent(pathParts[0])}&parent=${encodeURIComponent(parentHost)}&muted=false`;
            } else if (pathParts.length >= 2 && pathParts[0].toLowerCase() === 'videos') {
                url = `https://player.twitch.tv/?video=${encodeURIComponent(pathParts[1])}&parent=${encodeURIComponent(parentHost)}&muted=false`;
            } else if (pathParts.includes('clip')) {
                const clipId = pathParts[pathParts.indexOf('clip') + 1];
                if (clipId) url = `https://clips.twitch.tv/embed?clip=${encodeURIComponent(clipId)}&parent=${encodeURIComponent(parentHost)}&muted=false`;
            } else if (pathParts.length === 1 && !['directory', 'settings', 'p', 'search', 'login'].includes(pathParts[0].toLowerCase())) {
                url = `https://player.twitch.tv/?channel=${encodeURIComponent(pathParts[0])}&parent=${encodeURIComponent(parentHost)}&muted=false`;
            } else if ((pathParts.length === 2 && pathParts[1] === 'chat') || (pathParts.length === 3 && pathParts[0] === 'popout' && pathParts[2] === 'chat')) {
                const ch = pathParts.length === 2 ? pathParts[0] : pathParts[1];
                url = `https://www.twitch.tv/embed/${encodeURIComponent(ch)}/chat?parent=${encodeURIComponent(parentHost)}&darkpopout`;
            }
        }

        // Kick
        if (host === 'kick.com') {
            if (pathParts.length >= 2 && pathParts[0].toLowerCase() === 'video') {
                url = `https://player.kick.com/video/${encodeURIComponent(pathParts[1])}`;
            } else if (pathParts.length === 1 && !['browse', 'categories', 'following'].includes(pathParts[0].toLowerCase())) {
                url = `https://player.kick.com/${encodeURIComponent(pathParts[0])}`;
            } else if (pathParts.length >= 2 && pathParts.includes('chat')) {
                const ch = pathParts[0] === 'popout' ? pathParts[1] : pathParts[0];
                url = `https://kick.com/popout/${encodeURIComponent(ch)}/chat`;
            }
        }

        // TikTok video embeds
        if (host === 'tiktok.com') {
            const videoIndex = pathParts.indexOf('video');
            if (videoIndex !== -1 && pathParts[videoIndex + 1]) {
                url = `https://www.tiktok.com/embed/v2/${encodeURIComponent(pathParts[videoIndex + 1])}`;
            }
        }

        // Spotify embeds
        if ((host === 'spotify.com' || host === 'open.spotify.com') && !parsed.pathname.startsWith('/embed/') && pathParts.length >= 2) {
            const type = pathParts[0].toLowerCase();
            if (['track', 'playlist', 'album', 'episode', 'show', 'artist'].includes(type)) {
                url = `https://open.spotify.com/embed/${encodeURIComponent(type)}/${encodeURIComponent(pathParts[1])}`;
            }
        }

        // SoundCloud embeds
        if (host === 'soundcloud.com' && !url.includes('w.soundcloud.com/player') && pathParts.length >= 2) {
            url = `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&color=%23ff5500&auto_play=false&hide_related=false&show_comments=true&show_user=true&show_reposts=false&show_teaser=true`;
        }

        // Vimeo embeds
        if (host === 'vimeo.com' && pathParts.length === 1 && /^\d+$/.test(pathParts[0])) {
            url = `https://player.vimeo.com/video/${pathParts[0]}`;
        }

        // X / Twitter tweet embeds
        if ((host === 'twitter.com' || host === 'x.com') && pathParts.includes('status')) {
            const tweetId = pathParts[pathParts.indexOf('status') + 1];
            if (tweetId) url = `https://platform.twitter.com/embed/Tweet.html?id=${encodeURIComponent(tweetId)}&theme=dark`;
        }
    } catch (e) {}

    return url;
}

function getEmbedSource(tab) {
    if (!tab || !tab.url) return 'about:blank';
    if (isStreamElementsTabUrl(tab.url)) {
        if (tab.url.includes('/dashboard')) return '/dashboard';
        if (tab.url.includes('/activity-feed')) return '/activity-feed';
        if (tab.url.includes('/login')) return '/login';
    }
    const shouldProxy = tab.useProxy !== undefined ? tab.useProxy : !isNativeEmbedUrl(tab.url);
    return shouldProxy ? '/api/unframe-proxy?url=' + encodeURIComponent(tab.url) : tab.url;
}

function setTabLoading(tabId, isLoading) {
    const bar = document.getElementById(`frame_loading_${tabId}`);
    if (bar) bar.classList.toggle('active', !!isLoading);
}

function reportProxyEvent(event, url, detail) {
    try {
        const payload = JSON.stringify({ event, url: url || '', detail: detail || '' });
        if (navigator.sendBeacon) {
            navigator.sendBeacon('/api/proxy-log', new Blob([payload], { type: 'application/json' }));
        } else {
            fetch('/api/proxy-log', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: payload,
                keepalive: true
            }).catch(() => {});
        }
    } catch (e) {}
}

window.dismissTabAuthBanner = function (tabId) {
    const banner = document.getElementById(`frame_auth_banner_${tabId}`);
    if (banner) {
        banner.style.display = 'none';
        banner.innerHTML = '';
    }
};

window.connectStreamElementsJwtFromBanner = async function (tabId) {
    const input = document.getElementById(`se_jwt_banner_input_${tabId}`);
    const token = input ? input.value.trim() : '';
    if (!token) {
        showNotification('Paste your StreamElements JWT token first.', 'warning');
        if (input) input.focus();
        return;
    }

    try {
        const res = await fetch('/api/streamelements-token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ token })
        });
        if (!res.ok) throw new Error('Failed to save token');
        try { localStorage.setItem('se_jwt_token', token); } catch (e) {}
        window.dismissTabAuthBanner(tabId);
        showNotification('StreamElements token saved — reloading dashboard...', 'success');
        const tab = customTabs.find(t => t.id === tabId);
        if (tab) {
            tab.url = 'https://streamelements.com/dashboard';
            updateTabChrome(tab, 'StreamElements');
            window.reloadTabFrame(tabId);
        }
    } catch (e) {
        showNotification('Could not save StreamElements token.', 'error');
    }
};

function showTabAuthBanner(tab, authUrl, providerHost) {
    const banner = document.getElementById(`frame_auth_banner_${tab.id}`);
    if (!banner) return;

    const safeId = escapeHtml(tab.id);
    const safeHost = escapeHtml(providerHost || deriveTabTitle(authUrl || tab.url));
    const targetAuthUrl = authUrl || tab.url;
    const isSe = isStreamElementsTabUrl(tab.url) || String(providerHost || '').toLowerCase().includes('streamelements.com');

    banner.innerHTML = `
        <div class="frame-auth-banner-row">
            <span class="frame-auth-banner-text">
                🔐 <strong>${safeHost}</strong> blocks sign-in inside embedded frames for account security.
            </span>
            <div class="frame-auth-banner-actions">
                <button class="frame-auth-primary-btn" id="frame_auth_open_${safeId}">↗ Sign In in Companion Window</button>
                <button class="frame-auth-close-btn" onclick="dismissTabAuthBanner('${safeId}')" title="Dismiss">✕</button>
            </div>
        </div>
        ${isSe ? `
        <div class="frame-auth-se-row">
            <input type="password" id="se_jwt_banner_input_${safeId}" class="frame-auth-jwt-input" placeholder="Or paste StreamElements JWT Token (Profile → Show secrets → JWT Token)" onkeydown="if(event.key==='Enter'){event.preventDefault();connectStreamElementsJwtFromBanner('${safeId}');}">
            <button class="frame-auth-secondary-btn" onclick="connectStreamElementsJwtFromBanner('${safeId}')">🔑 Connect</button>
        </div>` : ''}
    `;
    const openBtn = document.getElementById(`frame_auth_open_${tab.id}`);
    if (openBtn) {
        openBtn.addEventListener('click', () => window.openTabExternal(tab.id, targetAuthUrl));
    }
    banner.style.display = 'flex';
}

function pushTabHistory(tabId, url) {
    if (!url) return;
    if (!tabHistoryStacks[tabId]) {
        tabHistoryStacks[tabId] = { urls: [url], index: 0 };
    } else {
        const stack = tabHistoryStacks[tabId];
        if (stack.urls[stack.index] !== url) {
            stack.urls = stack.urls.slice(0, stack.index + 1);
            stack.urls.push(url);
            if (stack.urls.length > 50) stack.urls.shift();
            stack.index = stack.urls.length - 1;
        }
    }
    updateBackButtonState(tabId);
}

function updateBackButtonState(tabId) {
    const stack = tabHistoryStacks[tabId];
    const canGoBack = !!(stack && stack.index > 0);
    const btn = document.getElementById(`tab_back_${tabId}`);
    if (btn) btn.disabled = !canGoBack;
}

function updateTabChrome(tab, liveTitle) {
    const platform = getTabPlatform(tab.url);
    if (liveTitle && liveTitle.trim()) {
        tab.title = liveTitle.trim().slice(0, 48);
    }
    $(`#tab_header_${tab.id} .tab-title-text`).text(tab.title);
    $(`#tab_header_${tab.id} .tab-icon`).text(platform.icon);
    $(`#tab_header_${tab.id}`).attr('title', `${tab.title}\n${tab.url}`);
    $(`#tab_view_${tab.id} .custom-tab-platform-icon`).text(platform.icon);
    const urlInput = document.getElementById(`tab_url_input_${tab.id}`);
    if (urlInput && document.activeElement !== urlInput) {
        urlInput.value = tab.url;
    }
}

/**
 * Automatically selects native direct iframe if allowed (preserving real browser login/cookies),
 * or routes through the Session-Aware Unframe Proxy if framing is blocked.
 */
async function resolveAndLoadTab(tab, recordHistory = true) {
    const iframe = document.getElementById(`frame_${tab.id}`);
    if (!iframe) return;

    window.dismissTabAuthBanner(tab.id);
    setTabLoading(tab.id, true);
    if (recordHistory) pushTabHistory(tab.id, tab.url);

    // Instant load for known native embed players & StreamElements SPA routes
    if (isNativeEmbedUrl(tab.url)) {
        tab.useProxy = false;
        saveCustomTabsToStorage();
        iframe.src = getEmbedSource(tab);
        return;
    }
    if (isStreamElementsTabUrl(tab.url)) {
        tab.useProxy = true;
        saveCustomTabsToStorage();
        iframe.src = getEmbedSource(tab);
        return;
    }

    try {
        const res = await fetch('/api/resolve-embed?url=' + encodeURIComponent(tab.url));
        const info = await res.json();
        tab.useProxy = !info.directAllowed;
        if (info.finalUrl && /^https?:\/\//i.test(info.finalUrl)) {
            tab.url = info.finalUrl;
            updateTabChrome(tab);
        }
    } catch (e) {
        tab.useProxy = true;
    }

    saveCustomTabsToStorage();
    iframe.src = getEmbedSource(tab);
}

function isSelfCombinedChatUrl(url) {
    try {
        const parsed = new URL(url, window.location.origin);
        if (parsed.origin !== window.location.origin) return false;
        const p = parsed.pathname.toLowerCase();
        return p === '/' || p === '/index.html' || p.startsWith('/api/unframe-proxy');
    } catch (e) {
        return false;
    }
}

window.saveNewTab = function () {
    const rawUrl = ($('#newTabUrl').val() || '').trim();
    if (!rawUrl) {
        showNotification('Please enter a website URL.', 'warning');
        $('#newTabUrl').focus();
        return;
    }

    const url = formatTabUrl(rawUrl);
    if (isSelfCombinedChatUrl(url)) {
        showNotification('Enter an external website URL rather than Combined Chat Reader itself.', 'warning');
        $('#newTabUrl').focus();
        return;
    }
    const title = deriveTabTitle(url);
    const tabId = 'custom_tab_' + Date.now();
    const newTab = { id: tabId, title, url, rawUrl, useProxy: !isNativeEmbedUrl(url) };

    customTabs.push(newTab);
    saveCustomTabsToStorage();
    renderTabs();
    window.closeAddPageModal();
    window.switchToTab(tabId);
    resolveAndLoadTab(newTab, true);
};

window.navigateTabUrl = function (tabId) {
    const input = document.getElementById(`tab_url_input_${tabId}`);
    if (!input) return;
    const rawUrl = input.value.trim();
    if (!rawUrl) return;

    const tab = customTabs.find(t => t.id === tabId);
    if (!tab) return;

    const formatted = formatTabUrl(rawUrl);
    if (isSelfCombinedChatUrl(formatted)) {
        showNotification('Enter an external website URL rather than Combined Chat Reader itself.', 'warning');
        input.value = tab.url;
        return;
    }
    tab.rawUrl = rawUrl;
    tab.url = formatted;
    tab.title = deriveTabTitle(formatted);
    updateTabChrome(tab);
    resolveAndLoadTab(tab, true);
};

window.goBackTab = function (tabId) {
    const stack = tabHistoryStacks[tabId];
    const tab = customTabs.find(t => t.id === tabId);
    if (!stack || !tab || stack.index <= 0) return;

    stack.index -= 1;
    tab.url = stack.urls[stack.index];
    tab.rawUrl = tab.url;
    tab.title = deriveTabTitle(tab.url);
    updateBackButtonState(tabId);
    updateTabChrome(tab);
    resolveAndLoadTab(tab, false);
};

window.reloadTabFrame = function (tabId) {
    const tab = customTabs.find(t => t.id === tabId);
    const iframe = document.getElementById(`frame_${tabId}`);
    if (iframe && tab) {
        window.dismissTabAuthBanner(tabId);
        setTabLoading(tabId, true);
        iframe.src = 'about:blank';
        setTimeout(() => { iframe.src = getEmbedSource(tab); }, 60);
    }
};

window.handleTabFrameLoad = function (tabId) {
    setTabLoading(tabId, false);
};

window.handleTabFrameError = function (tabId) {
    const tab = customTabs.find(t => t.id === tabId);
    if (!tab) return;
    setTabLoading(tabId, false);
    reportProxyEvent('iframe_load_error', tab.url, tab.useProxy ? 'proxied frame error' : 'direct frame blocked — switching to proxy');
    if (!tab.useProxy) {
        tab.useProxy = true;
        saveCustomTabsToStorage();
        const iframe = document.getElementById(`frame_${tabId}`);
        if (iframe) iframe.src = getEmbedSource(tab);
    }
};

window.removeTab = function (tabId, event) {
    if (event) {
        event.stopPropagation();
        event.preventDefault();
    }

    const mainChat = $('#mainChatContainer');
    const tabView = $(`#tab_view_${tabId}`);
    if (mainChat.length && tabView.length && $.contains(tabView[0], mainChat[0])) {
        $('#mainChatDockContent').append(mainChat);
    }

    customTabs = customTabs.filter(t => t.id !== tabId);
    delete tabHistoryStacks[tabId];
    saveCustomTabsToStorage();
    try { localStorage.removeItem(`dockHeight_${tabId}`); } catch (e) {}

    $(`#tab_header_${tabId}`).remove();
    tabView.remove();

    if (activeTabId === tabId) window.switchToTab('main');
};

function getAllTabIds() {
    return ['main', ...customTabs.map(t => t.id)];
}

window.switchToNextTab = function () {
    const ids = getAllTabIds();
    if (ids.length <= 1) return;
    window.switchToTab(ids[(ids.indexOf(activeTabId) + 1) % ids.length]);
};

window.switchToPrevTab = function () {
    const ids = getAllTabIds();
    if (ids.length <= 1) return;
    window.switchToTab(ids[(ids.indexOf(activeTabId) - 1 + ids.length) % ids.length]);
};

window.switchToTab = function (tabId) {
    activeTabId = tabId;

    $('.browser-tab').removeClass('active');
    $(tabId === 'main' ? '#tab-main' : `#tab_header_${tabId}`).addClass('active');

    const activeElem = document.getElementById(tabId === 'main' ? 'tab-main' : `tab_header_${tabId}`);
    if (activeElem && typeof activeElem.scrollIntoView === 'function') {
        activeElem.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }

    const mainChat = $('#mainChatContainer');
    if (tabId === 'main') {
        $('.custom-tab-container').removeClass('active').hide();
        $('#customViewsContainer').hide();
        $('#mainDashboardView').addClass('active').css('display', 'flex').show();

        const mainDockContent = $('#mainChatDockContent');
        if (mainDockContent.length && mainChat.length && !$.contains(mainDockContent[0], mainChat[0])) {
            mainDockContent.append(mainChat);
        }
    } else {
        $('#mainDashboardView').removeClass('active').hide();
        $('#customViewsContainer').show();
        $('.custom-tab-container').removeClass('active').hide();

        let viewElem = $(`#tab_view_${tabId}`);
        if (!viewElem.length) {
            renderTabs();
            viewElem = $(`#tab_view_${tabId}`);
        }
        if (viewElem.length) viewElem.addClass('active').show();

        const dockContent = $(`#chatDockContent_${tabId}`);
        if (dockContent.length && mainChat.length && !$.contains(dockContent[0], mainChat[0])) {
            dockContent.append(mainChat);
        }

        // Lazy-load saved tabs on first visit
        const iframe = document.getElementById(`frame_${tabId}`);
        const tab = customTabs.find(t => t.id === tabId);
        if (iframe && tab && (!iframe.getAttribute('src') || iframe.getAttribute('src') === 'about:blank')) {
            resolveAndLoadTab(tab, true);
        }
    }
};

function isMobileDevice() {
    return /Android|iPhone|iPad|iPod|Samsung|Mobile/i.test(navigator.userAgent) ||
        (navigator.maxTouchPoints > 1 && /MacIntel/.test(navigator.platform));
}

window.openTabExternal = function (tabId, url) {
    let targetUrl = (url || '').trim();
    if (!targetUrl) {
        const tab = customTabs.find(t => t.id === tabId);
        if (tab) targetUrl = tab.url || tab.rawUrl || '';
    }
    if (!targetUrl) return;
    if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'https://' + targetUrl;

    if (isMobileDevice()) {
        window.open(targetUrl, '_blank', 'noopener,noreferrer');
        return;
    }

    if (externalTabWindows[tabId] && !externalTabWindows[tabId].closed) {
        if (url && url.trim()) {
            try { externalTabWindows[tabId].location.href = targetUrl; } catch (e) {}
        }
        externalTabWindows[tabId].focus();
        return;
    }

    const w = Math.floor(screen.availWidth / 2);
    const h = screen.availHeight;
    const left = Math.floor(screen.availWidth / 2);
    const win = window.open(targetUrl, 'custom_tab_win_' + tabId, `width=${w},height=${h},left=${left},top=0,resizable=yes,scrollbars=yes,toolbar=yes,menubar=no,location=yes`);
    if (win) externalTabWindows[tabId] = win;
};

function renderTabs() {
    const tabsListContainer = $('#customTabsList');
    const customViewsContainer = $('#customViewsContainer');
    if (!tabsListContainer.length) return;

    tabsListContainer.empty();

    customTabs.forEach((tab) => {
        const isActive = activeTabId === tab.id;
        const platform = getTabPlatform(tab.url);
        const safeId = escapeHtml(tab.id);
        const safeTitle = escapeHtml(tab.title);
        const safeUrl = escapeHtml(tab.url);

        const tabHeader = $(`
            <div class="browser-tab ${isActive ? 'active' : ''}" id="tab_header_${safeId}" onclick="switchToTab('${safeId}')" title="${safeTitle}&#10;${safeUrl}">
                <span class="tab-icon">${platform.icon}</span>
                <span class="tab-title-text">${safeTitle}</span>
                <span class="tab-close-btn" onclick="removeTab('${safeId}', event)" title="Close tab">✕</span>
            </div>
        `);
        tabsListContainer.append(tabHeader);

        if (!$(`#tab_view_${tab.id}`).length) {
            const tabView = $(`
                <div class="custom-tab-container ${isActive ? 'active' : ''}" id="tab_view_${safeId}" style="display: flex; flex-direction: column; height: 100%;">
                    <div class="custom-web-toolbar">
                        <div class="custom-nav-btns">
                            <button class="custom-web-btn custom-icon-btn" id="tab_back_${safeId}" onclick="goBackTab('${safeId}')" title="Back" disabled>←</button>
                            <button class="custom-web-btn custom-icon-btn" onclick="reloadTabFrame('${safeId}')" title="Reload">🔄</button>
                        </div>
                        <div class="custom-url-bar">
                            <span class="custom-tab-platform-icon" style="font-size: 1.05em; flex-shrink: 0;">${platform.icon}</span>
                            <input
                                type="text"
                                class="custom-url-input"
                                id="tab_url_input_${safeId}"
                                value="${escapeHtml(tab.url || tab.rawUrl)}"
                                placeholder="Enter any URL or search..."
                                onkeydown="if(event.key==='Enter'){event.preventDefault();navigateTabUrl('${safeId}');}"
                                onfocus="this.select()"
                                title="Enter any website URL and press Enter"
                            >
                            <button class="custom-url-go-btn" onclick="navigateTabUrl('${safeId}')" title="Go">↵</button>
                        </div>
                        <div class="custom-web-actions-row">
                            <button class="custom-web-btn" onclick="openTabExternal('${safeId}')" title="Open in Companion Window"><span>↗</span><span class="btn-text-full"> Popout</span></button>
                            <button class="custom-web-btn custom-icon-btn" onclick="removeTab('${safeId}', event)" title="Close Tab" style="color: #ff5555;">✕</button>
                        </div>
                    </div>

                    <div class="custom-web-frame-wrapper" id="frame_wrapper_${safeId}">
                        <div class="frame-loading-bar" id="frame_loading_${safeId}"></div>
                        <div class="frame-auth-banner" id="frame_auth_banner_${safeId}" style="display: none;"></div>
                        <iframe
                            id="frame_${safeId}"
                            class="custom-web-frame"
                            src="about:blank"
                            allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write; camera; microphone;"
                            allowfullscreen
                            onload="handleTabFrameLoad('${safeId}')"
                            onerror="handleTabFrameError('${safeId}')">
                        </iframe>
                    </div>

                    <div class="bottom-chat-dock" id="chatDock_${safeId}" style="z-index: 10;">
                        <div class="dock-resize-handle" onmousedown="initDockResize(event, '${safeId}')" ontouchstart="initDockResize(event, '${safeId}')" title="Drag up or down to resize chat">
                            <div></div>
                        </div>
                        <div id="chatDockContent_${safeId}" style="flex: 1; display: flex; flex-direction: column; overflow: hidden; position: relative;"></div>
                    </div>
                </div>
            `);
            customViewsContainer.append(tabView);

            // Restore saved custom tab dock height
            try {
                const savedHeight = parseFloat(localStorage.getItem(`dockHeight_${tab.id}`));
                if (!Number.isNaN(savedHeight) && savedHeight >= 80) {
                    const dockEl = document.getElementById(`chatDock_${tab.id}`);
                    if (dockEl) dockEl.style.setProperty('height', `${savedHeight}px`, 'important');
                }
            } catch (e) {}
        }
    });

    const mainChat = $('#mainChatContainer');
    if (activeTabId !== 'main') {
        const activeDock = $(`#chatDockContent_${activeTabId}`);
        if (activeDock.length && mainChat.length && !$.contains(activeDock[0], mainChat[0])) {
            activeDock.append(mainChat);
        }
    }
}

// Listen for live navigation & OAuth popup messages from proxied split-view iframes
function setupProxyMessageBridge() {
    window.addEventListener('message', (event) => {
        const data = event.data;
        if (!data || typeof data !== 'object') return;

        if (data.type === 'cc-proxy-nav' && data.url) {
            const matchedTab = customTabs.find((t) => {
                const frame = document.getElementById(`frame_${t.id}`);
                return frame && frame.contentWindow === event.source;
            });
            if (!matchedTab) return;

            matchedTab.url = data.url;
            matchedTab.rawUrl = data.url;
            pushTabHistory(matchedTab.id, data.url);
            updateTabChrome(matchedTab, data.title || deriveTabTitle(data.url));
            saveCustomTabsToStorage();
            setTabLoading(matchedTab.id, false);
        } else if (data.type === 'cc-proxy-auth-required' && data.url && /^https?:\/\//i.test(data.url)) {
            const cleanSite = String(data.siteUrl || '').split('?')[0].split('#')[0];
            reportProxyEvent('oauth_redirect_blocked', data.url, `provider=${data.providerHost || 'unknown'}${cleanSite ? ' from=' + cleanSite : ''}`);
            const matchedTab = customTabs.find((t) => {
                const frame = document.getElementById(`frame_${t.id}`);
                return frame && frame.contentWindow === event.source;
            });
            if (matchedTab) {
                setTabLoading(matchedTab.id, false);
                showTabAuthBanner(matchedTab, data.url, data.providerHost || '');
            } else {
                window.open(data.url, '_blank', 'noopener,noreferrer');
            }
        } else if (data.type === 'cc-proxy-popup' && data.url && /^https?:\/\//i.test(data.url)) {
            const width = 520;
            const height = 700;
            const left = Math.max(0, (screen.width - width) / 2);
            const top = Math.max(0, (screen.height - height) / 2);
            window.open(data.url, '_blank', `width=${width},height=${height},top=${top},left=${left},noopener,noreferrer`);
        }
    });
}

// Unified dock resize handler (writes localStorage once on drag end)
function startVerticalDockResize(e, dock, storageKey) {
    if (!dock) return;

    let isResizing = true;
    const isTouch = e.type.includes('touch');
    const startY = isTouch ? e.touches[0].clientY : e.clientY;
    const startHeight = dock.getBoundingClientRect().height;
    let finalHeight = startHeight;

    document.querySelectorAll('iframe').forEach(iframe => { iframe.style.pointerEvents = 'none'; });
    document.body.style.userSelect = 'none';

    function handleMove(moveEvent) {
        if (!isResizing) return;
        const currentY = moveEvent.type.includes('touch') ? moveEvent.touches[0].clientY : moveEvent.clientY;
        const newHeight = startHeight + (startY - currentY);

        if (newHeight >= 80 && newHeight <= window.innerHeight * 0.85) {
            finalHeight = Math.round(newHeight);
            dock.style.setProperty('height', `${finalHeight}px`, 'important');
        }
        if (moveEvent.type.includes('touch') && moveEvent.cancelable) {
            moveEvent.preventDefault();
        }
    }

    function stopResize() {
        isResizing = false;
        document.querySelectorAll('iframe').forEach(iframe => { iframe.style.pointerEvents = ''; });
        document.body.style.userSelect = '';
        document.removeEventListener('mousemove', handleMove);
        document.removeEventListener('mouseup', stopResize);
        document.removeEventListener('touchmove', handleMove);
        document.removeEventListener('touchend', stopResize);

        if (storageKey && finalHeight !== startHeight) {
            try { localStorage.setItem(storageKey, String(finalHeight)); } catch (err) {}
        }
    }

    if (isTouch) {
        document.addEventListener('touchmove', handleMove, { passive: false });
        document.addEventListener('touchend', stopResize);
    } else {
        document.addEventListener('mousemove', handleMove);
        document.addEventListener('mouseup', stopResize);
        e.preventDefault();
    }
}

window.initMainDockResize = function (e) {
    startVerticalDockResize(e, document.getElementById('mainDashboardBottomDock'), 'mainDashboardDockHeight');
};

window.initDockResize = function (e, tabId) {
    startVerticalDockResize(e, document.getElementById(`chatDock_${tabId}`), `dockHeight_${tabId}`);
};

function setupMobileTabSwiping() {
    const tabBar = document.getElementById('browserTabBarContainer');
    if (!tabBar) return;

    let touchStartX = 0;
    let touchStartY = 0;

    tabBar.addEventListener('touchstart', (e) => {
        if (e.touches.length === 1) {
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
        }
    }, { passive: true });

    tabBar.addEventListener('touchend', (e) => {
        if (e.changedTouches.length === 1) {
            const deltaX = e.changedTouches[0].clientX - touchStartX;
            const deltaY = e.changedTouches[0].clientY - touchStartY;
            if (Math.abs(deltaX) > 40 && Math.abs(deltaX) > Math.abs(deltaY) * 1.4) {
                if (deltaX < 0) window.switchToNextTab();
                else window.switchToPrevTab();
            }
        }
    }, { passive: true });
}

function initTabsSystem() {
    // Auto-sync saved StreamElements JWT if present
    try {
        const storedSeToken = localStorage.getItem('se_jwt_token');
        if (storedSeToken && !isObsOverlayPage()) {
            fetch('/api/streamelements-token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: storedSeToken })
            }).catch(() => {});
        }
    } catch (e) {}

    if (!$('#browserTabBarContainer').length) return;

    loadSavedCustomTabs();
    renderTabs();
    setupProxyMessageBridge();

    try {
        const savedMainHeight = parseFloat(localStorage.getItem('mainDashboardDockHeight'));
        if (!Number.isNaN(savedMainHeight) && savedMainHeight >= 80) {
            const dock = document.getElementById('mainDashboardBottomDock');
            if (dock) dock.style.setProperty('height', `${savedMainHeight}px`, 'important');
        }
    } catch (e) {}

    window.switchToTab('main');
    setupMobileTabSwiping();
}
window.initTabsSystem = initTabsSystem;

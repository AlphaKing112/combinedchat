/* ==========================================================================
   Tab Navigation, Custom Split-View Web Pages & Unified Dock Resizing
   ========================================================================== */

let customTabs = [];
let activeTabId = 'main';
const externalTabWindows = {};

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
    if (!url) return { icon: '🌐', name: 'Web', color: '#58a6ff' };
    const u = url.toLowerCase();
    if (u.includes('youtube.com') || u.includes('youtu.be')) return { icon: '🔴', name: 'YouTube', color: '#ff0000' };
    if (u.includes('twitch.tv')) return { icon: '💜', name: 'Twitch', color: '#9146FF' };
    if (u.includes('kick.com')) return { icon: '💚', name: 'Kick', color: '#53fc18' };
    if (u.includes('streamelements.com')) return { icon: '⚡', name: 'StreamElements', color: '#ff5c5c' };
    if (u.includes('spotify.com')) return { icon: '🟢', name: 'Spotify', color: '#1db954' };
    if (u.includes('discord.com')) return { icon: '💬', name: 'Discord', color: '#5865F2' };
    if (u.includes('tiktok.com')) return { icon: '🎵', name: 'TikTok', color: '#fe2c55' };
    return { icon: '🌐', name: 'Web', color: '#58a6ff' };
}

function buildProxyToggleHtml(useProxy) {
    return `<span>🛡️</span><span class="btn-text-full"> ${useProxy ? 'Proxy: ON' : 'Proxy: OFF'}</span><span class="btn-text-short"> ${useProxy ? 'Proxy' : 'Direct'}</span>`;
}

function isStreamElementsTabUrl(url) {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === 'streamelements.com' || host.endsWith('.streamelements.com');
    } catch (e) {
        return false;
    }
}

function syncStreamElementsButtonVisibility(tab) {
    const btn = $(`#tab_view_${tab.id} .se-token-btn`);
    if (btn.length) {
        btn.toggle(isStreamElementsTabUrl(tab.url));
    }
}

window.openAddPageModal = function () {
    $('#newTabTitle, #newTabUrl').val('');
    $('#addPageModalOverlay').css('display', 'flex');
    setTimeout(() => $('#newTabUrl').focus(), 100);
};

window.closeAddPageModal = function () {
    $('#addPageModalOverlay').hide();
};

window.openEditPageModal = function () {
    $('#editPageModalOverlay').css('display', 'flex');
};

window.closeEditPageModal = function () {
    $('#editPageModalOverlay').hide();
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
            ? 'https://www.google.com/search?q=' + encodeURIComponent(url)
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
            else if (parsed.pathname === '/' || parsed.pathname === '') {
                url = 'https://www.youtube.com/embed?listType=user_uploads&list=YouTube';
            }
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
            } else if (pathParts.length === 1 && !['directory', 'settings', 'p', 'search'].includes(pathParts[0].toLowerCase())) {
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

        // TikTok
        if (host === 'tiktok.com') {
            const videoIndex = pathParts.indexOf('video');
            if (videoIndex !== -1 && pathParts[videoIndex + 1]) {
                url = `https://www.tiktok.com/embed/v2/${encodeURIComponent(pathParts[videoIndex + 1])}`;
            }
        }

        // Spotify
        if ((host === 'spotify.com' || host === 'open.spotify.com') && !parsed.pathname.startsWith('/embed/') && pathParts.length >= 2) {
            url = `https://open.spotify.com/embed/${encodeURIComponent(pathParts[0])}/${encodeURIComponent(pathParts[1])}`;
        }

        // SoundCloud
        if (host === 'soundcloud.com' && !url.includes('w.soundcloud.com/player')) {
            url = `https://w.soundcloud.com/player/?url=${encodeURIComponent(url)}&color=%23ff5500&auto_play=false&hide_related=false&show_comments=true&show_user=true&show_reposts=false&show_teaser=true`;
        }

        // Vimeo
        if (host === 'vimeo.com' && pathParts.length === 1 && /^\d+$/.test(pathParts[0])) {
            url = `https://player.vimeo.com/video/${pathParts[0]}`;
        }

        // X / Twitter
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

window.saveNewTab = function () {
    const rawTitle = ($('#newTabTitle').val() || '').trim();
    const rawUrl = ($('#newTabUrl').val() || '').trim();

    if (!rawUrl) {
        showNotification('Please paste a website URL.', 'warning');
        $('#newTabUrl').focus();
        return;
    }

    const url = formatTabUrl(rawUrl);
    const platform = getTabPlatform(url);
    let defaultTitle = platform.name;
    try {
        defaultTitle = platform.name !== 'Web' ? platform.name : new URL(url).hostname.replace('www.', '');
    } catch (e) {}

    const title = rawTitle || defaultTitle;
    const tabId = 'custom_tab_' + Date.now();
    const useProxy = !isNativeEmbedUrl(url);

    customTabs.push({ id: tabId, title, url, rawUrl, useProxy });
    saveCustomTabsToStorage();
    renderTabs();
    window.closeAddPageModal();
    window.switchToTab(tabId);
    showNotification(`Opened "${title}" (Top: Web | Bottom: Chat) 🌐`, 'success');
};

window.setQuickPreset = function (type) {
    const presets = {
        youtube: ['https://www.youtube.com/watch?v=', 'YouTube'],
        kick: ['https://kick.com/', 'Kick Stream'],
        twitch: ['https://twitch.tv/', 'Twitch Stream'],
        tiktok: ['https://www.tiktok.com/', 'TikTok'],
        streamelements: ['https://streamelements.com/dashboard/activity-feed', 'StreamElements'],
        spotify: ['https://open.spotify.com/', 'Spotify'],
        wiki: ['https://en.wikipedia.org/wiki/Live_streaming', 'Wikipedia']
    };
    const match = presets[type];
    if (!match) return;
    $('#newTabUrl').val(match[0]).focus();
    $('#newTabTitle').val(match[1]);
};

window.navigateTabUrl = function (tabId) {
    const input = document.getElementById(`tab_url_input_${tabId}`);
    if (!input) return;
    const rawUrl = input.value.trim();
    if (!rawUrl) return;

    const tab = customTabs.find(t => t.id === tabId);
    if (!tab) return;

    const formatted = formatTabUrl(rawUrl);
    tab.rawUrl = rawUrl;
    tab.url = formatted;
    tab.useProxy = !isNativeEmbedUrl(formatted);

    const platform = getTabPlatform(formatted);
    try {
        tab.title = platform.name !== 'Web' ? platform.name : new URL(formatted).hostname.replace('www.', '');
    } catch (e) {}

    saveCustomTabsToStorage();

    $(`#tab_header_${tabId} .tab-title-text`).text(tab.title);
    $(`#tab_header_${tabId} .tab-icon`).text(platform.icon);
    $(`#tab_view_${tabId} .custom-tab-platform-icon`).text(platform.icon);
    $(`#tab_view_${tabId} .custom-url-title`).text(tab.title);
    $(`#tab_view_${tabId} .proxy-toggle-btn`).html(buildProxyToggleHtml(tab.useProxy));
    syncStreamElementsButtonVisibility(tab);

    const iframe = document.getElementById(`frame_${tabId}`);
    if (iframe) iframe.src = getEmbedSource(tab);
    showNotification(`Loaded "${tab.title}" 🌐`, 'info');
};

window.handleTabFrameError = function (tabId) {
    const tab = customTabs.find(t => t.id === tabId);
    if (!tab || tab.useProxy) return;

    tab.useProxy = true;
    saveCustomTabsToStorage();
    $(`#tab_view_${tabId} .proxy-toggle-btn`).html(buildProxyToggleHtml(true));
    const iframe = document.getElementById(`frame_${tabId}`);
    if (iframe) iframe.src = getEmbedSource(tab);
    showNotification('Switched to Unframe Proxy to bypass restrictions 🛡️', 'info');
};

window.editCustomTab = function (tabId) {
    const tab = customTabs.find(t => t.id === tabId);
    if (!tab) return;
    $('#editTabId').val(tab.id);
    $('#editTabTitle').val(tab.title);
    $('#editTabUrl').val(tab.rawUrl || tab.url);
    window.openEditPageModal();
};

window.saveEditedTab = function () {
    const tabId = $('#editTabId').val();
    const tab = customTabs.find(t => t.id === tabId);
    if (!tab) {
        window.closeEditPageModal();
        return;
    }

    const newTitle = ($('#editTabTitle').val() || '').trim() || 'Website';
    const newRawUrl = ($('#editTabUrl').val() || '').trim();
    if (!newRawUrl) {
        showNotification('URL cannot be empty.', 'warning');
        return;
    }

    tab.title = newTitle;
    tab.rawUrl = newRawUrl;
    tab.url = formatTabUrl(newRawUrl);
    tab.useProxy = !isNativeEmbedUrl(tab.url);

    saveCustomTabsToStorage();
    window.closeEditPageModal();

    $(`#tab_header_${tabId} .tab-title-text`).text(tab.title);
    $(`#tab_view_${tabId} .custom-url-title`).text(tab.title);
    $(`#tab_view_${tabId} .custom-url-input`).val(tab.rawUrl || tab.url);
    $(`#tab_view_${tabId} .proxy-toggle-btn`).html(buildProxyToggleHtml(tab.useProxy));
    syncStreamElementsButtonVisibility(tab);

    const iframe = document.getElementById(`frame_${tabId}`);
    if (iframe) iframe.src = getEmbedSource(tab);
    else renderTabs();
    showNotification('Tab updated! ✏️', 'success');
};

window.reloadTabFrame = function (tabId) {
    const tab = customTabs.find(t => t.id === tabId);
    const iframe = document.getElementById(`frame_${tabId}`);
    if (iframe && tab) {
        iframe.src = 'about:blank';
        setTimeout(() => { iframe.src = getEmbedSource(tab); }, 100);
        showNotification('Reloaded webpage 🔄', 'info');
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
    saveCustomTabsToStorage();
    try { localStorage.removeItem(`dockHeight_${tabId}`); } catch (e) {}

    $(`#tab_header_${tabId}`).remove();
    tabView.remove();

    if (activeTabId === tabId) window.switchToTab('main');
    showNotification('Tab closed ✕', 'info');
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
        externalTabWindows[tabId].focus();
        return;
    }

    const w = Math.floor(screen.availWidth / 2);
    const h = screen.availHeight;
    const left = Math.floor(screen.availWidth / 2);
    const win = window.open(targetUrl, 'custom_tab_win_' + tabId, `width=${w},height=${h},left=${left},top=0,resizable=yes,scrollbars=yes,toolbar=yes,menubar=no,location=yes`);
    if (win) externalTabWindows[tabId] = win;
};

window.openTabLogin = function (tabId, url) {
    let targetUrl = (url || '').trim();
    if (!targetUrl) {
        const tab = customTabs.find(t => t.id === tabId);
        if (tab) targetUrl = tab.url || tab.rawUrl || '';
    }
    if (!targetUrl) return;
    if (!/^https?:\/\//i.test(targetUrl)) targetUrl = 'https://' + targetUrl;

    if (isStreamElementsTabUrl(targetUrl) && !targetUrl.includes('/login')) {
        targetUrl = 'https://streamelements.com/login?return=%2Fdashboard';
    }

    const win = window.open(targetUrl, '_blank', 'noopener,noreferrer');
    if (win) {
        showNotification('Opened login tab! Sign in with your browser, then click 🔄 Reload to sync.', 'info');
    }
};

window.promptStreamElementsToken = async function (tabId) {
    const current = localStorage.getItem('se_jwt_token') || '';
    const token = prompt(
        "⚡ Connect StreamElements Dashboard:\n\n" +
        "1. In your StreamElements window, click your avatar (top-right) -> 'Account Settings'.\n" +
        "2. Click 'Channels' -> click 'Show Secrets'.\n" +
        "3. Copy your 'JWT Token' and paste it here:\n",
        current
    );
    if (token !== null && token.trim()) {
        const clean = token.trim();
        try { localStorage.setItem('se_jwt_token', clean); } catch (e) {}
        try {
            await fetch('/api/streamelements-token', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token: clean })
            });
            showNotification('StreamElements Token connected! Syncing dashboard...', 'success');
            window.reloadTabFrame(tabId);
        } catch (e) {
            showNotification('Failed to save token: ' + e.message, 'error');
        }
    }
};

window.toggleProxyTab = function (tabId) {
    const tab = customTabs.find(t => t.id === tabId);
    if (!tab) return;

    tab.useProxy = !tab.useProxy;
    saveCustomTabsToStorage();

    const iframe = document.getElementById(`frame_${tabId}`);
    if (iframe) iframe.src = getEmbedSource(tab);
    $(`#tab_view_${tabId} .proxy-toggle-btn`).html(buildProxyToggleHtml(tab.useProxy));
    showNotification(tab.useProxy ? 'Unframe Proxy Enabled 🛡️' : 'Direct Embed Mode 🌐', 'info');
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
            const embedSrc = getEmbedSource(tab);
            const showSeBtn = isStreamElementsTabUrl(tab.url);

            const tabView = $(`
                <div class="custom-tab-container ${isActive ? 'active' : ''}" id="tab_view_${safeId}" style="display: flex; flex-direction: column; height: 100%;">
                    <div class="custom-web-toolbar">
                        <div class="custom-url-bar">
                            <span class="custom-tab-platform-icon" style="font-size: 1.1em; flex-shrink: 0;">${platform.icon}</span>
                            <span class="custom-url-title" title="${safeTitle}">${safeTitle}</span>
                            <span class="custom-url-separator">|</span>
                            <input
                                type="text"
                                class="custom-url-input"
                                id="tab_url_input_${safeId}"
                                value="${escapeHtml(tab.rawUrl || tab.url)}"
                                placeholder="Enter any URL (e.g. kick.com, youtube.com)..."
                                onkeydown="if(event.key==='Enter'){event.preventDefault();navigateTabUrl('${safeId}');}"
                                title="Type or paste any URL and hit Enter"
                            >
                            <button class="custom-url-go-btn" onclick="navigateTabUrl('${safeId}')" title="Navigate to URL">↵ Go</button>
                        </div>
                        <div class="custom-web-actions-row">
                            <button class="custom-web-btn" onclick="reloadTabFrame('${safeId}')" title="Reload Webpage"><span>🔄</span><span class="btn-text-full"> Reload</span></button>
                            <button class="custom-web-btn se-token-btn" onclick="promptStreamElementsToken('${safeId}')" style="${showSeBtn ? '' : 'display:none;'}background: linear-gradient(135deg, rgba(88,166,255,0.25), rgba(145,70,255,0.3)); border-color: rgba(88,166,255,0.6); font-weight: bold; color: #79c0ff;" title="Connect StreamElements JWT Token to load live private dashboard & overlays"><span>🔑</span><span class="btn-text-full"> Connect SE Token</span><span class="btn-text-short"> Token</span></button>
                            <button class="custom-web-btn" onclick="openTabLogin('${safeId}')" title="Login Companion"><span>🔑</span><span class="btn-text-full"> Login</span><span class="btn-text-short"> Login</span></button>
                            <button class="custom-web-btn proxy-toggle-btn" onclick="toggleProxyTab('${safeId}')" title="Toggle Unframe Proxy">${buildProxyToggleHtml(tab.useProxy)}</button>
                            <button class="custom-web-btn" onclick="openTabExternal('${safeId}')" title="Open in Popout / Companion Window"><span>↗</span><span class="btn-text-full"> Popout</span><span class="btn-text-short"> Popout</span></button>
                            <button class="custom-web-btn" onclick="editCustomTab('${safeId}')" title="Edit Tab Title or URL"><span>✏️</span><span class="btn-text-full"> Edit</span><span class="btn-text-short"> Edit</span></button>
                            <button class="custom-web-btn" onclick="removeTab('${safeId}', event)" title="Close Tab" style="color: #ff5555;"><span>✕</span></button>
                        </div>
                    </div>

                    <div class="custom-web-frame-wrapper" id="frame_wrapper_${safeId}">
                        <iframe
                            id="frame_${safeId}"
                            class="custom-web-frame"
                            src="${escapeHtml(embedSrc)}"
                            allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write; camera; microphone;"
                            allowfullscreen
                            loading="lazy"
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

            // Restore saved custom tab dock height if present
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

// Unified dock resize handler (writes localStorage once on drag end instead of every pixel)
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
    // Sync stored StreamElements JWT to server on startup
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

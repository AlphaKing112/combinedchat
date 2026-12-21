/* ==========================================================================
   CombinedChat Frontend Entrypoint / Bootstrapper
   ========================================================================== */

$(document).ready(() => {
    // Prevent recursive initialization if index.html is ever framed inside CombinedChat's own Split View
    if (!isObsOverlayPage() && window.self !== window.top) {
        let isNestedInsideSelf = false;
        try {
            isNestedInsideSelf =
                window.top.location.origin === window.location.origin &&
                Boolean(window.top.document.getElementById('browserTabBarContainer'));
        } catch (e) {}

        if (isNestedInsideSelf) {
            document.body.innerHTML =
                '<div style="font-family:sans-serif;background:#12131a;color:#e3e5eb;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;text-align:center;">' +
                '<h2 style="margin:0 0 8px 0;">Embedded Navigation Redirected</h2>' +
                '<p style="color:#8c92a6;max-width:420px;margin:0;">This page tried to redirect back to the root URL. Use the address bar above or click Popout to continue in a companion window.</p>' +
                '</div>';
            return;
        }
    }

    // 1. Initialize chat container scrolling, hover-pause, delegated triggers & Escape key
    if (typeof window.initChatContainerHandlers === 'function') {
        window.initChatContainerHandlers();
    }

    // 2. Apply OBS overlay settings immediately on obs.html, or load dashboard settings on index.html
    if (isObsOverlayPage()) {
        if (typeof window.applyDynamicOverlaySettings === 'function') {
            window.applyDynamicOverlaySettings(window.settings);
        }
    } else {
        if (typeof window.loadOverlaySettings === 'function') {
            window.loadOverlaySettings();
        }
        // Persist channel inputs as user types
        $('#uniqueIdInput').on('input change', function () {
            try { localStorage.setItem('saved_tiktok_channel', this.value.trim()); } catch (e) {}
        });
        $('#kickLinkInput').on('input change', function () {
            try { localStorage.setItem('saved_kick_channel', this.value.trim()); } catch (e) {}
        });
        $('#twitchInput').on('input change', function () {
            try { localStorage.setItem('saved_twitch_channel', this.value.trim()); } catch (e) {}
        });
    }

    // 3. Load global 7TV/BTTV/FFZ emotes and initialize platform Socket.IO listeners (TikTok, Kick, Twitch)
    if (typeof window.loadGlobalThirdPartyEmotes === 'function') {
        window.loadGlobalThirdPartyEmotes();
    }
    if (typeof window.initPlatformListeners === 'function') {
        window.initPlatformListeners();
    }

    // 4. Initialize moderation, auth status, polls, and custom split-view tabs on main dashboard
    if (!isObsOverlayPage()) {
        if (typeof window.initModerationListeners === 'function') {
            window.initModerationListeners();
        }
        if (typeof window.checkTwitchAuthStatus === 'function') {
            window.checkTwitchAuthStatus();
        }
        if (typeof window.checkKickAuthStatus === 'function') {
            window.checkKickAuthStatus();
        }
        if (typeof window.initPollListeners === 'function') {
            window.initPollListeners();
        }
        if (typeof window.initTabsSystem === 'function') {
            window.initTabsSystem();
        }
    }
});

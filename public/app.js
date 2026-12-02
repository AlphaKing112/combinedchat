/* ==========================================================================
   CombinedChat Frontend Entrypoint / Bootstrapper
   ========================================================================== */

$(document).ready(() => {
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

    // 3. Initialize platform Socket.IO listeners (TikTok, Kick, Twitch)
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

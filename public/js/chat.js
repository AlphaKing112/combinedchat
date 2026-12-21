/* ==========================================================================
   Centralized Chat Container Rendering (rAF-Batched), Pruning & Delegation
   ========================================================================== */

const MAX_CHAT_MESSAGES = 100;
const SCROLL_MARGIN = 100;

let shouldAutoScroll = true;
let isUserScrolling = false;
let scrollResetTimeout = null;
let isChatHovered = false;
let scrollBtnVisible = false;
let scrollRafScheduled = false;

// Frame-batched message queue to prevent per-message layout thrashing in fast chats
let pendingChatQueue = [];
let chatFlushRafId = null;

function getActiveChatContainer() {
    const main = $('.chatcontainer');
    if (main.length > 0) return { container: main, isMainChat: true };
    return { container: $('.eventcontainer'), isMainChat: false };
}

function isChatScrolledToBottom() {
    const { container } = getActiveChatContainer();
    const el = container[0];
    if (!el) return true;
    if (isUserScrolling) return false;
    const margin = window.innerWidth <= 768 ? 150 : 50;
    return el.scrollHeight - el.scrollTop - el.clientHeight < margin;
}

function scheduleDisappearIfConfigured(domNode) {
    const secs = window.settings && window.settings.disappear ? parseInt(window.settings.disappear, 10) : 0;
    if (secs > 0 && domNode) {
        setTimeout(() => {
            if (!domNode.isConnected) return;
            domNode.classList.add('chat-msg-exiting');
            setTimeout(() => {
                if (domNode.parentNode) domNode.remove();
            }, 480);
        }, secs * 1000);
    }
}

function flushChatQueue() {
    chatFlushRafId = null;
    if (pendingChatQueue.length === 0) return;

    const batch = pendingChatQueue;
    pendingChatQueue = [];

    const { container, isMainChat } = getActiveChatContainer();
    const chatEl = container[0];
    if (!chatEl) return;

    const doScroll = isMainChat ? shouldAutoScroll : isChatScrolledToBottom();
    const fragment = document.createDocumentFragment();
    const template = document.createElement('template');
    let latestStatusText = null;

    for (const item of batch) {
        template.innerHTML = item.html.trim();
        const node = template.content.firstElementChild;
        if (node) {
            fragment.appendChild(node);
            scheduleDisappearIfConfigured(node);
        }
        if (item.statusText) {
            latestStatusText = item.statusText;
        }
    }

    // Single DOM write for the entire frame batch
    chatEl.appendChild(fragment);

    // Prune excess old messages in a single pass
    let msgCount = 0;
    const children = chatEl.children;
    for (let i = 0; i < children.length; i++) {
        if (children[i].tagName === 'DIV' && !children[i].classList.contains('containerheader')) {
            msgCount++;
        }
    }
    if (msgCount > MAX_CHAT_MESSAGES) {
        let toRemove = msgCount - MAX_CHAT_MESSAGES;
        let idx = 0;
        while (toRemove > 0 && idx < chatEl.children.length) {
            const child = chatEl.children[idx];
            if (child.tagName === 'DIV' && !child.classList.contains('containerheader')) {
                child.remove();
                toRemove--;
            } else {
                idx++;
            }
        }
    }

    // Single scrollHeight read + scrollTop write per frame
    if (doScroll) {
        chatEl.scrollTop = chatEl.scrollHeight;
    }

    if (latestStatusText) {
        const stateEl = document.getElementById('stateText');
        if (stateEl) stateEl.textContent = latestStatusText;
    }
}

/**
 * Single entry point for appending any chat/event HTML node.
 * Batches multiple messages arriving in the same animation frame into one DOM write & reflow.
 */
function appendChatMessage(html, statusText) {
    if (!html) return null;
    pendingChatQueue.push({ html, statusText });

    // Flush immediately if tab/OBS scene is backgrounded (rAF pauses when hidden)
    if (document.hidden || typeof window.requestAnimationFrame !== 'function') {
        if (chatFlushRafId !== null) {
            cancelAnimationFrame(chatFlushRafId);
            chatFlushRafId = null;
        }
        flushChatQueue();
    } else if (chatFlushRafId === null) {
        chatFlushRafId = window.requestAnimationFrame(flushChatQueue);
    }
    return null;
}
window.appendChatMessage = appendChatMessage;

function setScrollButtonVisible(visible) {
    if (visible === scrollBtnVisible) return;
    scrollBtnVisible = visible;
    const btn = $('#scrollToBottomBtn');
    if (visible) btn.stop(true, true).fadeIn(180);
    else btn.stop(true, true).fadeOut(180);
}

function scrollToBottom() {
    const { container } = getActiveChatContainer();
    if (container.length) {
        container[0].scrollTop = container[0].scrollHeight + 500;
        shouldAutoScroll = true;
        isUserScrolling = false;
        setScrollButtonVisible(false);
    }
}
window.scrollToBottom = scrollToBottom;

// Bounded per-user session message history for the Viewer Profile Card (dashboard only)
const recentUserMessages = new Map();
const MAX_TRACKED_USERS = 250;
const MAX_MESSAGES_PER_USER = 5;

function recordUserChatMessage(platform, username, text) {
    if (isObsOverlayPage() || !platform || !username || !text) return;
    const key = `${String(platform).toLowerCase()}:${String(username).toLowerCase()}`;
    let list = recentUserMessages.get(key);
    if (!list) {
        if (recentUserMessages.size >= MAX_TRACKED_USERS) {
            const oldestKey = recentUserMessages.keys().next().value;
            recentUserMessages.delete(oldestKey);
        }
        list = [];
        recentUserMessages.set(key, list);
    } else {
        // Refresh recency
        recentUserMessages.delete(key);
        recentUserMessages.set(key, list);
    }
    const cleanText = String(text).replace(/\[emote:\d+:([^\]]+)\]/gi, '$1').trim().slice(0, 220);
    if (!cleanText) return;
    list.push({ text: cleanText, timestamp: Date.now() });
    if (list.length > MAX_MESSAGES_PER_USER) list.shift();
}
window.recordUserChatMessage = recordUserChatMessage;

function getUserRecentMessages(platform, username) {
    if (!platform || !username) return [];
    const key = `${String(platform).toLowerCase()}:${String(username).toLowerCase()}`;
    return recentUserMessages.get(key) || [];
}
window.getUserRecentMessages = getUserRecentMessages;

function initChatContainerHandlers() {
    const chat = $('.chatcontainer');
    const chatEl = chat[0];
    if (chatEl) {
        chat.off('mouseenter._pause mouseleave._pause');

        if (chatEl._ccScrollListener) {
            chatEl.removeEventListener('scroll', chatEl._ccScrollListener);
        }
        chatEl._ccScrollListener = () => {
            if (scrollRafScheduled) return;
            scrollRafScheduled = true;
            window.requestAnimationFrame(() => {
                scrollRafScheduled = false;
                isUserScrolling = true;
                if (scrollResetTimeout) clearTimeout(scrollResetTimeout);
                scrollResetTimeout = setTimeout(() => {
                    isUserScrolling = false;
                }, 1500);

                shouldAutoScroll = chatEl.scrollHeight - chatEl.scrollTop - chatEl.clientHeight < SCROLL_MARGIN;
                setScrollButtonVisible(!shouldAutoScroll);
            });
        };
        chatEl.addEventListener('scroll', chatEl._ccScrollListener, { passive: true });

        chat.on('mouseenter._pause', function () {
            isChatHovered = true;
            shouldAutoScroll = false;

            if (this.scrollHeight - this.scrollTop - this.clientHeight > SCROLL_MARGIN) {
                let indicator = $('.chat-paused-indicator');
                if (indicator.length === 0) {
                    indicator = $('<div class="chat-paused-indicator">Chat Paused</div>');
                    $(this).parent().append(indicator);
                }
                indicator.stop(true, true).fadeIn(180);
            }
        }).on('mouseleave._pause', function () {
            isChatHovered = false;
            $('.chat-paused-indicator').stop(true, true).fadeOut(180);

            if (this.scrollHeight - this.scrollTop - this.clientHeight < SCROLL_MARGIN * 2) {
                shouldAutoScroll = true;
                this.scrollTop = this.scrollHeight;
            }
        });
    }

    // Delegated click handlers for username context menus (no inline onclick XSS vectors)
    $(document).off('click._chatUserTrigger').on('click._chatUserTrigger', '.twitch-user-trigger', function (event) {
        const $el = $(this);
        if (typeof window.showTwitchContextMenu === 'function') {
            window.showTwitchContextMenu(
                event,
                $el.attr('data-user-id') || '',
                $el.attr('data-room-id') || '',
                $el.attr('data-msg-id') || '',
                $el.attr('data-display-name') || '',
                $el.attr('data-is-vip') === '1',
                $el.attr('data-sub-months') || '',
                $el.attr('data-profile-pic') || '',
                $el.attr('data-user-login') || '',
                $el.attr('data-user-color') || ''
            );
        }
    });

    $(document).off('click._kickUserTrigger').on('click._kickUserTrigger', '.kick-user-trigger', function (event) {
        const $el = $(this);
        if (typeof window.showKickContextMenu === 'function') {
            window.showKickContextMenu(
                event,
                $el.attr('data-user-id') || '',
                $el.attr('data-msg-id') || '',
                $el.attr('data-username') || '',
                $el.attr('data-profile-pic') || '',
                $el.attr('data-user-color') || ''
            );
        }
    });

    // Global Escape key closes any open modal, dropdown, or context menu
    $(document).off('keydown._escapeClose').on('keydown._escapeClose', function (e) {
        if (e.key !== 'Escape') return;
        $('#twitchContextMenu, #kickContextMenu, #emotePicker, #gameSearchResults, #raidSearchResults').hide();
        $('#bannedUsersModal, #bannedUsersBackdrop').hide();
        $('#channelActionsModal, #channelActionsBackdrop').hide();
        $('#pollModal, #pollModalBackdrop').hide();
        $('#addPageModalOverlay').hide();
    });
}
window.initChatContainerHandlers = initChatContainerHandlers;

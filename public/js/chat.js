/* ==========================================================================
   Centralized Chat Container Rendering, Pruning, Auto-Scroll & Delegation
   ========================================================================== */

const MAX_CHAT_MESSAGES = 100;
const SCROLL_MARGIN = 100;

let shouldAutoScroll = true;
let isUserScrolling = false;
let scrollResetTimeout = null;
let isChatHovered = false;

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

function scheduleDisappearIfConfigured($node) {
    const secs = window.settings && window.settings.disappear ? parseInt(window.settings.disappear, 10) : 0;
    if (secs > 0) {
        setTimeout(() => {
            $node.animate({ opacity: 0, height: 0, padding: 0, margin: 0, border: 0 }, 500, function () {
                $(this).remove();
            });
        }, secs * 1000);
    }
}

/**
 * Single entry point for appending any chat/event HTML node.
 * Replaces global $.fn.append monkey-patching and duplicated prune/scroll logic.
 */
function appendChatMessage(html, statusText) {
    const { container, isMainChat } = getActiveChatContainer();
    if (!container.length) return null;

    const doScroll = isMainChat ? shouldAutoScroll : isChatScrolledToBottom();
    const $el = $(html);
    container.append($el);

    scheduleDisappearIfConfigured($el);

    const allMessages = container.children('div:not(.containerheader)');
    if (allMessages.length > MAX_CHAT_MESSAGES) {
        allMessages.slice(0, allMessages.length - MAX_CHAT_MESSAGES).remove();
    }

    const chatEl = container[0];
    if (chatEl && doScroll) {
        container.scrollTop(chatEl.scrollHeight);
    }

    if (statusText) {
        $('#stateText').text(statusText);
    }

    return $el;
}
window.appendChatMessage = appendChatMessage;

function scrollToBottom() {
    const { container } = getActiveChatContainer();
    if (container.length) {
        container.scrollTop(container[0].scrollHeight + 500);
        shouldAutoScroll = true;
        isUserScrolling = false;
        $('#scrollToBottomBtn').fadeOut(200);
    }
}
window.scrollToBottom = scrollToBottom;

function initChatContainerHandlers() {
    const chat = $('.chatcontainer');
    if (chat.length) {
        chat.off('scroll._autoscr mouseenter._pause mouseleave._pause');

        chat.on('scroll._autoscr', function () {
            isUserScrolling = true;
            if (scrollResetTimeout) clearTimeout(scrollResetTimeout);
            scrollResetTimeout = setTimeout(() => {
                isUserScrolling = false;
            }, 1500);

            shouldAutoScroll = this.scrollHeight - this.scrollTop - this.clientHeight < SCROLL_MARGIN;

            const scrollBtn = $('#scrollToBottomBtn');
            if (shouldAutoScroll) {
                scrollBtn.fadeOut(200);
            } else {
                scrollBtn.fadeIn(200);
            }
        });

        chat.on('mouseenter._pause', function () {
            isChatHovered = true;
            shouldAutoScroll = false;

            if (this.scrollHeight - this.scrollTop - this.clientHeight > SCROLL_MARGIN) {
                let indicator = $('.chat-paused-indicator');
                if (indicator.length === 0) {
                    indicator = $('<div class="chat-paused-indicator">Chat Paused</div>');
                    $(this).parent().append(indicator);
                }
                indicator.fadeIn(200);
            }
        }).on('mouseleave._pause', function () {
            isChatHovered = false;
            $('.chat-paused-indicator').fadeOut(200);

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
                $el.attr('data-profile-pic') || ''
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
                $el.attr('data-profile-pic') || ''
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
        $('#addPageModalOverlay, #editPageModalOverlay').hide();
    });
}
window.initChatContainerHandlers = initChatContainerHandlers;

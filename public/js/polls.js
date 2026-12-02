/* ==========================================================================
   Stream Polls Dashboard Modal & In-Place Animated Results Renderer
   ========================================================================== */

let modalPollTimerInterval = null;
let lastPollTimerKey = null;

window.openPollModal = function () {
    $('#pollModal, #pollModalBackdrop').show();
};

window.addPollOptionRow = function () {
    const count = $('.poll-option-row').length + 1;
    const row = $(`
        <div class="poll-option-row" style="display: flex; gap: 8px;">
            <input type="text" class="poll-option-label" placeholder="Option ${count}" style="flex: 2; background: #0e0e14; border: 1px solid #444; color: white; padding: 8px; border-radius: 6px;">
            <input type="text" class="poll-option-kw" value="${count}" placeholder="Keyword" style="flex: 1; background: #0e0e14; border: 1px solid #444; color: #53fc18; font-weight: bold; padding: 8px; border-radius: 6px;">
        </div>
    `);
    $('#pollOptionsContainer').append(row);
};

window.startPollSubmit = function () {
    const title = ($('#pollTitleInput').val() || '').trim() || 'Live Stream Poll';
    const options = [];
    $('.poll-option-row').each(function () {
        const label = ($(this).find('.poll-option-label').val() || '').trim();
        const kw = ($(this).find('.poll-option-kw').val() || '').trim();
        if (label || kw) {
            options.push({ label: label || kw, keyword: kw || label });
        }
    });

    if (options.length < 2) {
        showNotification('Please add at least 2 options for the poll!', 'error');
        return;
    }

    const duration = $('#pollDurationSelect').val();
    const targetPlatform = $('#pollPlatformSelect').val() || 'all';
    const font = $('#pollFontSelect').val() || 'Press Start 2P';

    if (window.connection && window.connection.socket) {
        window.connection.socket.emit('createPoll', { title, options, duration, targetPlatform, font });
        showNotification('🚀 Poll started successfully!', 'success');
    } else {
        showNotification('Socket connection not ready!', 'error');
    }
};

window.endPollSubmit = function () {
    if (window.connection && window.connection.socket) {
        window.connection.socket.emit('endPoll');
        showNotification('🛑 Poll ended!', 'info');
    }
};

window.resetPollFields = function () {
    $('#pollTitleInput').val('');
    $('#pollOptionsContainer').html(`
        <div class="poll-option-row" style="display: flex; gap: 8px;">
            <input type="text" class="poll-option-label" placeholder="Option 1 (e.g. GTA V)" style="flex: 2; background: #0e0e14; border: 1px solid #444; color: white; padding: 8px; border-radius: 6px;">
            <input type="text" class="poll-option-kw" value="1" placeholder="Keyword (e.g. 1)" style="flex: 1; background: #0e0e14; border: 1px solid #444; color: #53fc18; font-weight: bold; padding: 8px; border-radius: 6px;">
        </div>
        <div class="poll-option-row" style="display: flex; gap: 8px;">
            <input type="text" class="poll-option-label" placeholder="Option 2 (e.g. Fortnite)" style="flex: 2; background: #0e0e14; border: 1px solid #444; color: white; padding: 8px; border-radius: 6px;">
            <input type="text" class="poll-option-kw" value="2" placeholder="Keyword (e.g. 2)" style="flex: 1; background: #0e0e14; border: 1px solid #444; color: #53fc18; font-weight: bold; padding: 8px; border-radius: 6px;">
        </div>
    `);
    $('#pollPlatformSelect').val('all');
    $('#pollDurationSelect').val('60');
    showNotification('🧹 Poll inputs reset!', 'info');
};

window.copyPollOverlayUrl = function () {
    const pollUrl = `${window.location.origin}/poll.html`;
    navigator.clipboard.writeText(pollUrl)
        .then(() => showNotification('📋 Poll Overlay URL copied to clipboard: ' + pollUrl, 'success'))
        .catch(() => prompt('Copy Poll Overlay URL:', pollUrl));
};

function startModalPollTimer(endTime, isEnded) {
    const timerKey = `${endTime || 'none'}:${!!isEnded}`;
    if (timerKey === lastPollTimerKey) return;
    lastPollTimerKey = timerKey;

    if (modalPollTimerInterval) {
        clearInterval(modalPollTimerInterval);
        modalPollTimerInterval = null;
    }

    const updateTimerUI = (timeStr, isOver) => {
        $('#modalPollTimerText').text(timeStr);
        if ($('#activePollTickerText').length) {
            $('#activePollTickerText').text(timeStr);
            $('#activePollTicker').css(isOver ? { background: '#ff5555', color: '#fff' } : { background: '#ffaa00', color: '#000' });
        }
    };

    if (isEnded) {
        updateTimerUI('ENDED', true);
        return;
    }
    if (!endTime) {
        updateTimerUI('NO LIMIT', false);
        return;
    }

    const tick = () => {
        const remainingSec = Math.max(0, Math.ceil((endTime - Date.now()) / 1000));
        const mins = Math.floor(remainingSec / 60).toString().padStart(2, '0');
        const secs = (remainingSec % 60).toString().padStart(2, '0');
        updateTimerUI(`${mins}:${secs}`, remainingSec <= 0);
        if (remainingSec <= 0 && modalPollTimerInterval) {
            clearInterval(modalPollTimerInterval);
            modalPollTimerInterval = null;
        }
    };

    tick();
    modalPollTimerInterval = setInterval(tick, 1000);
}

function renderModalPollResults(poll) {
    if (!poll || !poll.active) {
        if (modalPollTimerInterval) {
            clearInterval(modalPollTimerInterval);
            modalPollTimerInterval = null;
        }
        lastPollTimerKey = null;
        $('#modalLivePollResults, #activePollTicker').hide();
        $('#modalPollList').empty();
        return;
    }

    $('#modalLivePollResults, #activePollTicker').show();
    $('#modalPollTitleDisplay').text(poll.title || 'Live Stream Poll');
    $('#modalPollTotalVotes').text(`${poll.totalVotes || 0} Vote${poll.totalVotes === 1 ? '' : 's'}`);

    if (poll.ended) {
        $('#modalPollBadge').text('ENDED').css({ background: '#ff5555', color: '#fff' });
    } else {
        $('#modalPollBadge').text('LIVE RESULTS').css({ background: '#53fc18', color: '#000' });
    }

    startModalPollTimer(poll.endTime, poll.ended);

    const list = $('#modalPollList');
    const options = Array.isArray(poll.options) ? poll.options : [];

    // Rebuild only if the option set changed; otherwise patch widths/counts in place so CSS bar transitions animate smoothly
    const existingIds = list.children('.modal-poll-row').map((_, el) => el.dataset.optId).get().join(',');
    const nextIds = options.map(o => String(o.id)).join(',');

    if (existingIds !== nextIds) {
        list.empty();
        options.forEach((opt) => {
            const percent = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
            const row = $(`
                <div class="modal-poll-row" data-opt-id="${escapeHtml(opt.id)}" style="position: relative; background: rgba(255,255,255,0.05); border-radius: 6px; padding: 6px 10px; overflow: hidden;">
                    <div class="modal-poll-bar" style="position: absolute; top:0; left:0; bottom:0; width: ${percent}%; background: rgba(83, 252, 24, 0.25); border-radius: 6px; transition: width 0.4s ease;"></div>
                    <div style="position: relative; z-index: 2; display: flex; justify-content: space-between; align-items: center; font-size: 0.85em;">
                        <div>
                            <span style="background: rgba(255,255,255,0.15); color: #53fc18; font-weight: bold; padding: 1px 5px; border-radius: 3px; font-size: 0.8em; margin-right: 6px;">${escapeHtml(opt.keyword)}</span>
                            <span style="color: #fff; font-weight: bold;">${escapeHtml(opt.label)}</span>
                        </div>
                        <div>
                            <span class="modal-poll-pct" style="color: #53fc18; font-weight: bold; margin-right: 4px;">${percent}%</span>
                            <span class="modal-poll-votes" style="color: #888; font-size: 0.85em;">(${opt.votes || 0})</span>
                        </div>
                    </div>
                </div>
            `);
            list.append(row);
        });
    } else {
        options.forEach((opt) => {
            const percent = poll.totalVotes > 0 ? Math.round((opt.votes / poll.totalVotes) * 100) : 0;
            const row = list.children(`.modal-poll-row[data-opt-id="${CSS.escape(String(opt.id))}"]`);
            row.find('.modal-poll-bar').css('width', `${percent}%`);
            row.find('.modal-poll-pct').text(`${percent}%`);
            row.find('.modal-poll-votes').text(`(${opt.votes || 0})`);
        });
    }
}

function initPollListeners() {
    $(document).on('change', '#pollFontSelect', function () {
        const selectedFont = $(this).val();
        try { localStorage.setItem('selectedPollFont', selectedFont); } catch (e) {}
        if (window.connection && window.connection.socket) {
            window.connection.socket.emit('updatePollFont', { font: selectedFont });
            showNotification(`🎨 Overlay font changed to "${selectedFont}"!`, 'info');
        }
    });

    try {
        const savedFont = localStorage.getItem('selectedPollFont');
        if (savedFont && $('#pollFontSelect').length) {
            $('#pollFontSelect').val(savedFont);
        }
    } catch (e) {}

    if (window.connection && window.connection.socket) {
        window.connection.socket.on('pollCreated', renderModalPollResults);
        window.connection.socket.on('pollState', renderModalPollResults);
        window.connection.socket.on('pollUpdate', renderModalPollResults);
        window.connection.socket.on('pollEnd', renderModalPollResults);
    }
}
window.initPollListeners = initPollListeners;

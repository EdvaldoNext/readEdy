/* ═══════════════════════════════════════════════════════════════
   ReadEdy · tts/controls
   Controles da leitura: tocar/pausar/parar, pular segundos, marcador, botões.
   (script clássico: compartilha o escopo global com os demais módulos;
    a ordem de carregamento está em index.html)
   ══════════════════════════════════════════════════════════════ */

function resetTtsBookmark() {
    ttsResumeCharOffset = 0;
    ttsResumePageNum = null;
    ttsLastFullTextLen = 0;
    ttsAbsCharEnd = 0;
    ttsProxyResumeFrac = 0;
    ttsProxyCharOffset = 0;
    ttsProxyEndHandled = false;
    ttsProxyRecoverAttempts = 0;
    if (ttsProxyEndFallbackTimer != null) {
        clearTimeout(ttsProxyEndFallbackTimer);
        ttsProxyEndFallbackTimer = null;
    }
    stopTtsProxyWatchdog();
    document.body.classList.remove('tts-paused');
    ttsRewindAnchor = null;
    ttsRewindNeedsRefetch = false;
    updateTtsSeekButtonsVisible();
}

function updateTtsSeekButtonsVisible() {
    var ready = false;
    if (pdfDoc) {
        if (ttsPageCache.pageNum === pageNum && (ttsPageCache.text || '').trim()) ready = true;
        if (isReading) ready = true;
        if (ttsResumePageNum === pageNum && ttsResumeCharOffset > 0) ready = true;
    }
    if (ready) document.body.classList.add('tts-seek-ready');
    else document.body.classList.remove('tts-seek-ready');
}

function getTtsPageTextLen() {
    var text = '';
    if (ttsPageCache.pageNum === pageNum && ttsPageCache.text) text = ttsPageCache.text;
    else if (fullPageText) text = fullPageText;
    return text.length;
}

function getTtsPlaybackCharIndex() {
    var len = getTtsPageTextLen();
    if (len <= 0) return 0;
    if (isReading && ttsEngine === 'proxy' && ttsAudioEl && ttsAudioEl.duration > 0) {
        var tmText = (ttsPageCache.pageNum === pageNum && ttsPageCache.text) ? ttsPageCache.text : fullPageText;
        if (tmText && tmText.length === len) return _ttsCharFromAudioTime(ttsAudioEl.currentTime, tmText);
        var progress = ttsAudioEl.currentTime / ttsAudioEl.duration;
        return Math.floor((ttsProxyResumeFrac + progress * (1 - ttsProxyResumeFrac)) * len);
    }
    if (ttsAbsCharEnd > 0) return ttsAbsCharEnd;
    if (ttsResumePageNum === pageNum && ttsResumeCharOffset > 0) return ttsResumeCharOffset;
    return 0;
}

function proxyTimeFromCharIndex(charIdx, textLen, duration, resumeFrac) {
    if (textLen <= 0 || duration <= 0) return 0;
    var frac = Math.max(0, Math.min(1, charIdx / textLen));
    var span = 1 - resumeFrac;
    if (span < 0.001) return 0;
    var progress = (frac - resumeFrac) / span;
    progress = Math.max(0, Math.min(1, progress));
    return progress * duration;
}

function applyTtsSeekCharIndex(charIdx) {
    var text = (ttsPageCache.pageNum === pageNum && ttsPageCache.text) ? ttsPageCache.text : (fullPageText || '');
    var len = text.length;
    if (len <= 0) {
        showTtsToast('Sem texto nesta página para posicionar a leitura.');
        return false;
    }
    charIdx = Math.max(0, Math.min(len, charIdx | 0));
    ttsResumeCharOffset = charIdx;
    ttsResumePageNum = pageNum;
    ttsAbsCharEnd = charIdx;
    ttsLastFullTextLen = len;
    updateHighlight(charIdx, 8);
    scrollTtsHighlightIntoView();
    updateTtsButtonLabel();
    updateTtsSeekButtonsVisible();
    return true;
}

function ttsPageSpeechText() {
    if (ttsPageCache.pageNum === pageNum && ttsPageCache.text) return ttsPageCache.text;
    return fullPageText || '';
}

/* Fim de frase: . ! ? … ou quebra de linha. Não corta "3.14", "Dr." nem reticências no meio. */
function isTtsSentenceEnd(text, i) {
    var c = text.charAt(i);
    if (c === '\n' || c === '\r') return true;
    if (c !== '.' && c !== '!' && c !== '?' && c !== '\u2026') return false;
    if (c === '.' && i + 1 < text.length && text.charAt(i + 1) === '.') return false;
    if (c === '.') {
        var prevCh = i > 0 ? text.charAt(i - 1) : '';
        var nextCh = i + 1 < text.length ? text.charAt(i + 1) : '';
        if (prevCh >= '0' && prevCh <= '9' && nextCh >= '0' && nextCh <= '9') return false;
        if (isTtsAbbreviationBefore(text, i)) return false;
    }
    var nx = i + 1 < text.length ? text.charAt(i + 1) : '';
    if (!nx || nx === ' ' || nx === '\n' || nx === '\t' || nx === '\r') return true;
    return nx === '"' || nx === '\'' || nx === ')' || nx === ']' || nx === '\u201d' || nx === '\u2019';
}

function isTtsAbbreviationBefore(text, dotIndex) {
    var i = dotIndex - 1;
    var word = '';
    while (i >= 0 && /[A-Za-z\u00C0-\u00FF]/.test(text.charAt(i))) {
        word = text.charAt(i) + word;
        i--;
    }
    if (!word) return false;
    if (word.length === 1) return true;
    var key = word.toLowerCase();
    return key === 'sr' || key === 'sra' || key === 'dr' || key === 'dra' || key === 'prof'
        || key === 'etc' || key === 'av' || key === 'vol' || key === 'cap' || key === 'art'
        || key === 'obs' || key === 'num' || key === 'pag' || key === 'p\u00e1g';
}

/* Início da frase que contém pos. O espaço depois do ponto ainda pertence à frase que fechou. */
function ttsSentenceStartAt(text, pos) {
    var n = text.length;
    if (pos < 0) pos = 0;
    if (pos > n) pos = n;
    var start = 0;
    for (var k = 0; k < pos; k++) {
        if (!isTtsSentenceEnd(text, k)) continue;
        var s = k + 1;
        while (s < n && (text.charAt(s) === ' ' || text.charAt(s) === '\n' || text.charAt(s) === '\t' || text.charAt(s) === '\r')) s++;
        if (s >= n || s >= pos) break;
        start = s;
    }
    return start;
}

/* No meio da frase, volta ao início dela. Já no início, volta à frase anterior. */
function previousSentenceStart(text, pos) {
    var start = ttsSentenceStartAt(text, pos);
    if (pos > start) return start;
    if (start <= 0) return 0;
    return ttsSentenceStartAt(text, start - 1);
}

/* Sempre a frase seguinte. No fim da página, fica onde está. */
function nextSentenceStart(text, pos) {
    var n = text.length;
    if (pos < 0) pos = 0;
    if (pos > n) pos = n;
    var s0 = pos;
    while (s0 < n && (text.charAt(s0) === ' ' || text.charAt(s0) === '\n' || text.charAt(s0) === '\t' || text.charAt(s0) === '\r')) s0++;
    if (s0 > pos && s0 < n) {
        var b = pos - 1;
        while (b >= 0 && (text.charAt(b) === ' ' || text.charAt(b) === '\n' || text.charAt(b) === '\t' || text.charAt(b) === '\r')) b--;
        if (b >= 0 && isTtsSentenceEnd(text, b)) return s0;
    }
    for (var k = pos; k < n; k++) {
        if (!isTtsSentenceEnd(text, k)) continue;
        var s = k + 1;
        while (s < n && (text.charAt(s) === ' ' || text.charAt(s) === '\n' || text.charAt(s) === '\t' || text.charAt(s) === '\r')) s++;
        if (s < n && s > pos) return s;
        return pos;
    }
    return pos;
}

function rewindBaseCharIndex() {
    if (ttsRewindAnchor && Date.now() < ttsRewindAnchor.until) return ttsRewindAnchor.charIdx;
    ttsRewindAnchor = null;
    return getTtsPlaybackCharIndex();
}

/* Áudio já baixado (blob) cobre este ponto: só move o ponteiro, sem novo pedido ao servidor. */
function seekLoadedProxyAudio(charIdx, text) {
    if (ttsEngine !== 'proxy' || !ttsAudioEl || !text) return false;
    if (_pageBlobMatches(text) && _usePageBlob(charIdx, text)) return true;
    var src = ttsAudioEl.src || '';
    if (src.indexOf('blob:') !== 0) return false;
    var duration = ttsAudioEl.duration;
    if (!(duration > 0) || !isFinite(duration)) return false;
    var base = (ttsProxyCharOffset > 0 && ttsProxyCharOffset < text.length) ? ttsProxyCharOffset : 0;
    if (charIdx < base) return false;
    var t = _ttsAudioTimeFromChar(charIdx, text, duration);
    if (t < 0) t = 0;
    if (t > duration - 0.05) t = Math.max(0, duration - 0.05);
    try { ttsAudioEl.currentTime = t; } catch (e) { return false; }
    return true;
}

function _pageBlobMatches(text) {
    if (!ttsSeekBlob || ttsSeekBlob.pageNum !== pageNum || !ttsSeekBlob.url) return false;
    var voice = voiceSelect ? voiceSelect.value : 'pt-BR-FranciscaNeural';
    return ttsSeekBlob.key === _ttsCacheKey(pageNum, text, voice, TTS_SERVER_RATE);
}

function restartTtsPlayback() {
    if (ttsEngine === 'proxy') {
        /* Link de stream não aceita seek. Gera o áudio a partir do marcador. */
        ttsStopRequested = true;
        if (ttsAudioEl) ttsAudioEl.pause();
        stopTtsProxyWatchdog();
        ttsStopRequested = false;
        isReading = false;
        speakLock = false;
        speakCurrentPage();
    } else if (ttsEngine === 'webspeech') {
        if (_wsSynth) { try { _wsSynth.cancel(); } catch (e) {} }
        isReading = false;
        currentUtterance = null;
        speakLock = false;
        speakCurrentPage();
    }
}

/* Grava o ponto e, se estiver tocando, continua dali.
   Blob local: seek imediato. Caso contrário, pede o trecho de novo. */
function moveTtsToChar(charIdx) {
    var text = ttsPageSpeechText();
    if (!applyTtsSeekCharIndex(charIdx)) return false;
    var sought = seekLoadedProxyAudio(charIdx, text);
    ttsRewindNeedsRefetch = !sought && ttsEngine === 'proxy';
    if (!sought) ttsProxyResumeFrac = text.length ? charIdx / text.length : 0;
    updateHighlight(charIdx, 8);
    updateTtsSeekButtonsVisible();
    if (isReading && !sought) restartTtsPlayback();
    return true;
}

function skipTtsOneSentenceBack() {
    if (!pdfDoc) return;
    var text = (ttsPageCache.pageNum === pageNum && ttsPageCache.text) ? ttsPageCache.text : '';
    if (!text.trim()) {
        showTtsToast('Inicie a leitura em voz alta antes de usar ⏪ ⏩.');
        return;
    }
    var pos = rewindBaseCharIndex();
    var newPos = previousSentenceStart(text, pos);
    if (newPos < 0) newPos = 0;
    if (newPos > pos) newPos = pos;
    ttsRewindAnchor = { charIdx: newPos, until: Date.now() + TTS_REWIND_TAP_MS };
    if (newPos === pos) return;
    moveTtsToChar(newPos);
}

function skipTtsOneSentenceForward() {
    if (!pdfDoc) return;
    var text = (ttsPageCache.pageNum === pageNum && ttsPageCache.text) ? ttsPageCache.text : '';
    if (!text.trim()) {
        showTtsToast('Inicie a leitura em voz alta antes de usar ⏪ ⏩.');
        return;
    }
    var pos = rewindBaseCharIndex();
    var newPos = nextSentenceStart(text, pos);
    if (newPos < pos) newPos = pos;
    if (newPos > text.length) newPos = text.length;
    ttsRewindAnchor = { charIdx: newPos, until: Date.now() + TTS_REWIND_TAP_MS };
    if (newPos === pos) return;
    moveTtsToChar(newPos);
}

function skipTtsBySeconds(deltaSec) {
    if (!pdfDoc) return;
    ttsRewindAnchor = null;
    var text = (ttsPageCache.pageNum === pageNum && ttsPageCache.text) ? ttsPageCache.text : '';
    if (!text.trim()) {
        showTtsToast('Inicie a leitura em voz alta antes de usar ⏪ ⏩.');
        return;
    }
    var len = text.length;
    var pos = getTtsPlaybackCharIndex();
    var rate = rateRange ? Number(rateRange.value) : 1;
    if (!isFinite(rate) || rate <= 0) rate = 1;

    /* ── Calcular nova posição em chars ── */
    /* Para proxy: estimar densidade real com base na duração do áudio fatiado atual */
    var approxChars;
    if (ttsEngine === 'proxy' && ttsAudioEl && ttsAudioEl.duration > 0 && isFinite(ttsAudioEl.duration)) {
        var slicedLen = len - ttsProxyCharOffset;
        if (slicedLen < 1) slicedLen = 1;
        var charsPerSec = slicedLen / ttsAudioEl.duration;
        approxChars = Math.round(Math.abs(deltaSec) * charsPerSec);
    } else {
        approxChars = Math.round(TTS_SKIP_SECONDS * 14 * rate);
    }
    if (deltaSec < 0) approxChars = -approxChars;
    var newPos = Math.max(0, Math.min(len - 1, pos + approxChars));

    moveTtsToChar(newPos);
}

function setTtsButtonsState(state) {
    var title = 'Ouvir em voz alta';
    var cls = 'btn-tts-ui tts-state-idle';
    if (state === 'playing') {
        title = 'Parar leitura';
        cls = 'btn-tts-ui tts-state-playing';
    } else if (state === 'continue') {
        title = 'Continuar leitura';
        cls = 'btn-tts-ui tts-state-continue';
    }
    ['btn-tts', 'btn-tts-float'].forEach(function(id) {
        var btn = document.getElementById(id);
        if (!btn) return;
        btn.className = cls;
        btn.title = title;
        btn.setAttribute('aria-label', title);
        btn.innerHTML = (state === 'playing') ? MINI_ICON_PAUSE : MINI_ICON_PLAY;
    });
    setMiniTtsIcon(state === 'playing');
    if (state === 'playing') statsMarkTtsActive();
    else statsFlushTtsTime();
}

function updateTtsButtonLabel() {
    if (isReading || speakLock) return;
    var canContinue = pdfDoc && ttsResumePageNum === pageNum && ttsResumeCharOffset > 0
        && ttsLastFullTextLen > 0 && ttsResumeCharOffset < ttsLastFullTextLen;
    setTtsButtonsState(canContinue ? 'continue' : 'idle');
}

function pauseTTS() {
    ttsStopRequested = true;
    isReading = false;
    currentUtterance = null;
    ensureTtsHighlightState();

    if (ttsEngine === 'proxy' && ttsAudioEl && ttsAudioEl.duration > 0) {
        var lenP = fullPageText.length || (ttsPageCache.text || '').length;
        if (lenP > 0) {
            var fracP = Math.max(0, Math.min(1, ttsAudioEl.currentTime / ttsAudioEl.duration));
            var textP = fullPageText.length ? fullPageText : (ttsPageCache.text || '');
            var charP = _ttsCharFromAudioTime(ttsAudioEl.currentTime, textP);
            ttsAbsCharEnd = charP;
            ttsResumeCharOffset = charP;
            ttsResumePageNum = pageNum;
            ttsLastFullTextLen = lenP;
            ttsProxyResumeFrac = charP / lenP;
        }
        if (ttsAudioEl && !ttsAudioEl.paused) ttsAudioEl.pause();
    } else {
        var cap = ttsLastFullTextLen > 0 ? ttsLastFullTextLen : Math.max(0, ttsAbsCharEnd);
        ttsResumeCharOffset = Math.min(Math.max(0, ttsAbsCharEnd), cap);
        ttsResumePageNum = pageNum;
        if (_wsSynth) { try { _wsSynth.cancel(); } catch (e) {} }
    }

    speakLock = false;
    stopTtsProxyWatchdog();
    document.body.classList.add('tts-paused');
    if (ttsResumeCharOffset > 0) updateHighlight(ttsResumeCharOffset, 8);
    setTtsButtonsState('continue');
    updateTtsSeekButtonsVisible();
    ttsStopRequested = false;
}

function stopTTS(opts) {
    const resetBookmark = !opts || opts.resetBookmark !== false;
    ttsPlayToken++;
    ttsStopRequested = true;
    isReading = false;
    ttsWordMarks = null;
    ttsSpokenPlayKey = null;
    stopTtsHighlightLoop();
    currentUtterance = null;
    /* Proxy */
    stopTtsProxyWatchdog();
    if (ttsAudioEl) {
        ttsAudioEl.pause();
        ttsAudioEl.ontimeupdate = null; ttsAudioEl.onended = null;
        ttsAudioEl.onerror = null; ttsAudioEl.onplay = null;
        ttsAudioEl.onpause = null; ttsAudioEl.onwaiting = null; ttsAudioEl.onstalled = null;
        ttsAudioEl.src = '';
    }
    _revokeTtsBlobUrl();
    _revokeTtsSeekBlob();
    /* WebSpeech */
    if (_wsSynth) { try { _wsSynth.cancel(); } catch(e) {} }
    _clearTtsWatchdog();
    fullPageText = '';
    ttsCharRanges = [];
    speakLock = false;
    clearPdfHighlight();
    setTtsButtonsState('idle');
    if (resetBookmark) resetTtsBookmark();
    else document.body.classList.remove('tts-paused');
    updateTtsButtonLabel();
    ttsStopRequested = false;
}

function _clearTtsWatchdog() {
    if (ttsWatchdogTimer != null) { clearTimeout(ttsWatchdogTimer); ttsWatchdogTimer = null; }
}

/* ── speakCurrentPage: usa o motor TTS correto ──────────── */
function speakCurrentPage() {
    if (speakLock || !pdfDoc) return Promise.resolve();
    if (ttsStopRequested) return Promise.resolve();

    if (ttsEngine === 'proxy') {
        return ensureTtsPageCache(pageNum).then(function(cache) {
            if (ttsStopRequested) return;
            if (!(cache.text || '').trim()) {
                showTtsToast('Esta página não tem texto legível.');
                return;
            }
            startProxyTtsPlayback(cache.text, cache.ranges || [], pageNum);
        }).catch(function(e) {
            console.error(e);
            showTtsToast('Erro ao extrair texto da página.');
        });
    }

    /* WebSpeech */
    return ensureTtsPageCache(pageNum).then(function(cache) {
        if (ttsStopRequested) return;
        if (!(cache.text || '').trim()) {
            showTtsToast('Esta página não tem texto legível.');
            return;
        }
        _executeSpeechWebSpeech(cache.text, cache.ranges || []);
    }).catch(function(e) {
        console.error(e); showTtsToast('Erro ao extrair texto da página.'); stopTTS();
    });
}

/* toggleTTS — SÍNCRONA para Chrome HTTPS respeitar gesto do utilizador */
function toggleTTS() {
    if (!requirePaidAccess()) return;
    /* Desbloquear áudio a cada clique (garante unlock mesmo se primeiro clique foi noutro elemento) */
    _unlockAudio();
    applyTtsEngineFromPreference({ invalidateCache: false });
    if (isReading) {
        if (ttsEngine === 'proxy' && !isProxyAudioActivelyPlaying() && !document.body.classList.contains('tts-paused')) {
            if (tryRecoverProxyPlayback(pageNum)) return;
            if (tryResumePausedProxyTts()) return;
            speakCurrentPage();
            return;
        }
        pauseTTS();
        return;
    }
    if (speakLock) {
        if (ttsContinuousAdvanceLock) {
            /* Utilizador clicou durante o avanço de página — abortar o avanço */
            ttsContinuousAdvanceLock = false;
            stopTTS();
        } else {
            /* speakLock de outro motivo (a preparar texto) — cancelar */
            _clearTtsWatchdog();
            ttsStopRequested = true; speakLock = false;
            setTtsButtonsState('idle');
            updateTtsButtonLabel();
        }
        return;
    }
    if (!pdfDoc) {
        showTtsToast('Abra um PDF primeiro.');
        return;
    }
    if (isRendering) {
        showTtsToast('Aguarde a página terminar de carregar.');
        return;
    }

    if (tryResumePausedProxyTts()) return;

    if (ttsEngine === 'proxy') {
        if (ttsPageCache.pageNum === pageNum && (ttsPageCache.text || '').trim()) {
            startProxyTtsPlayback(ttsPageCache.text, ttsPageCache.ranges || [], pageNum);
            return;
        }
        speakLock = true;
        setTtsButtonsState('playing');
        ensureTtsPageCache(pageNum).then(function(cache) {
            speakLock = false;
            if (pageNum !== cache.pageNum) {
                isReading = false;
                setTtsButtonsState('idle');
                updateTtsButtonLabel();
                return;
            }
            if (!(cache.text || '').trim()) {
                isReading = false;
                setTtsButtonsState('idle');
                showTtsToast('Esta página não tem texto legível.');
                return;
            }
            startProxyTtsPlayback(cache.text, cache.ranges || [], pageNum);
        }).catch(function(e) {
            console.error(e);
            speakLock = false;
            isReading = false;
            setTtsButtonsState('idle');
            updateTtsButtonLabel();
            showTtsToast('Erro ao extrair texto da página.');
        });
        return;
    }

    /* ── Engine WebSpeech ── */
    if (ttsEngine === 'webspeech') {
        if (ttsPageCache.pageNum === pageNum && (ttsPageCache.text || '').trim()) {
            _executeSpeechWebSpeech(ttsPageCache.text, ttsPageCache.ranges || []); return;
        }
        speakLock = true;
        ['btn-tts', 'btn-tts-float'].forEach(function(id) {
            var b = document.getElementById(id);
            if (b) { b.disabled = true; b.title = 'A preparar leitura…'; }
        });
        var targetPage = pageNum;
        ensureTtsPageCache(targetPage).then(function(cache) {
            speakLock = false;
            ['btn-tts', 'btn-tts-float'].forEach(function(id) {
                var b = document.getElementById(id);
                if (b) b.disabled = false;
            });
            if (!(cache.text || '').trim()) {
                showTtsToast('Esta página não tem texto legível.');
                updateTtsButtonLabel();
                return;
            }
            if (pageNum === targetPage && !isReading) _executeSpeechWebSpeech(cache.text, cache.ranges || []);
            else { updateTtsButtonLabel(); }
        }).catch(function(e) {
            console.error(e); speakLock = false;
            ['btn-tts', 'btn-tts-float'].forEach(function(id) {
                var b = document.getElementById(id);
                if (b) b.disabled = false;
            });
            updateTtsButtonLabel();
        });
        return;
    }

    showTtsToast('TTS não disponível neste dispositivo.');
}

var btnTtsSkipBack = document.getElementById('btn-tts-skip-back');

var btnTtsSkipFwd = document.getElementById('btn-tts-skip-fwd');

/* ═══════════════════════════════════════════════════════════════
   ReadEdy · tts/audio-stream
   URL de streaming do TTS, cache de áudio, pré-busca.
   (script clássico: compartilha o escopo global com os demais módulos;
    a ordem de carregamento está em index.html)
   ══════════════════════════════════════════════════════════════ */

/* ── Arquitetura TTS Streaming (sem Blob URL) ────────────── */
/* Constrói a URL GET do Edge Function para uso direto em <audio src>.
   Não usa fetch() nem Blob — o elemento <audio> faz o HTTP internamente. */
function _getTtsStreamUrl(text, voice, rate) {
    var MAX = 4000;
    var sendText = text.length > MAX ? text.slice(0, MAX) : text;
    var cfg = window.READERA_SUPABASE;
    var url = ttsProxyUrl
        + '?text='  + encodeURIComponent(sendText)
        + '&voice=' + encodeURIComponent(voice || 'pt-BR-FranciscaNeural')
        + '&rate='  + TTS_SERVER_RATE;
    /* Supabase exige apikey na URL quando <audio src> não envia cabeçalhos */
    if (cfg && cfg.anonKey) {
        url += '&apikey=' + encodeURIComponent(cfg.anonKey);
    }
    if (window.ReadEdyAuth && ReadEdyAuth.getAccessToken()) {
        url += '&access_token=' + encodeURIComponent(ReadEdyAuth.getAccessToken());
    }
    return url;
}

/* POST só para URLs acima de 6000 chars — streaming GET é mais rápido (começa sem esperar MP3 completo).
   6000 chars é seguro em Chrome, Firefox, Safari, SmartTVs WebKit modernas. */
function _ttsUrlTooLongForGet(text, voice, rate) {
    var probe = _getTtsStreamUrl(text, voice, rate);
    return probe.length > 6000;
}

var _ttsBlobUrlCache = null;

/* Áudio completo da página, baixado em paralelo ao link. Os toques usam este arquivo. */
var ttsSeekBlob = null;

var ttsBlobDownloads = {};

var ttsAudioSwapLock = false;

function _revokeTtsBlobUrl() {
    if (_ttsBlobUrlCache) {
        try { URL.revokeObjectURL(_ttsBlobUrlCache); } catch(e) {}
        _ttsBlobUrlCache = null;
    }
}

function _revokeTtsSeekBlob() {
    ttsBlobDownloads = {};
    ttsAudioSwapLock = false;
    if (!ttsSeekBlob || !ttsSeekBlob.url) {
        ttsSeekBlob = null;
        return;
    }
    var src = ttsAudioEl ? (ttsAudioEl.src || '') : '';
    if (src !== ttsSeekBlob.url) {
        try { URL.revokeObjectURL(ttsSeekBlob.url); } catch (e) {}
    }
    ttsSeekBlob = null;
}

function _ttsSendText(text) {
    var MAX = 4000;
    return text.length > MAX ? text.slice(0, MAX) : text;
}

function _ttsCacheKey(pageNum, text, voice, rate) {
    var sendText = _ttsSendText(text);
    return String(pageNum) + '|' + (voice || 'pt-BR-FranciscaNeural') + '|' + String(TTS_SERVER_RATE)
        + '|' + sendText.length + '|' + sendText.slice(0, 80);
}

function invalidateTtsAudioCache() {
    ttsAudioCache = { pageNum: null, url: null, ready: false, error: false, key: null };
    ttsFetchInflight = null;
    _revokeTtsSeekBlob();
}

function _ensureMainTtsAudioEl() {
    if (!ttsAudioEl) {
        ttsAudioEl = document.createElement('audio');
        ttsAudioEl.preload = 'auto';
        ttsAudioEl.setAttribute('playsinline', '');
        ttsAudioEl.setAttribute('webkit-playsinline', '');
        document.body.appendChild(ttsAudioEl);
    }
    return ttsAudioEl;
}

function _warmTtsUrlInBackground(url) {
    if (!url) return;
    if (!ttsPrefetchAudioEl) {
        ttsPrefetchAudioEl = document.createElement('audio');
        ttsPrefetchAudioEl.preload = 'auto';
        ttsPrefetchAudioEl.setAttribute('playsinline', '');
        ttsPrefetchAudioEl.setAttribute('webkit-playsinline', '');
        ttsPrefetchAudioEl.style.position = 'absolute';
        ttsPrefetchAudioEl.style.width = '0';
        ttsPrefetchAudioEl.style.height = '0';
        ttsPrefetchAudioEl.style.opacity = '0';
        ttsPrefetchAudioEl.style.pointerEvents = 'none';
        document.body.appendChild(ttsPrefetchAudioEl);
    }
    if (ttsPrefetchAudioEl.src !== url) {
        ttsPrefetchAudioEl.src = url;
        try { ttsPrefetchAudioEl.load(); } catch (e) {}
    }
}

function _flushTtsFetchInflight(err, url, pageNum, key) {
    var batch = ttsFetchInflight;
    ttsFetchInflight = null;
    if (!batch) return;
    if (err) {
        if (batch.showBar) hideStatusBar(false);
        batch.callbacks.forEach(function(cb) { if (cb.onErr) cb.onErr(err); });
        return;
    }
    if (batch.showBar) hideStatusBar(true);
    ttsAudioCache = { pageNum: pageNum, url: url, ready: true, error: false, key: key };
    batch.callbacks.forEach(function(cb) { if (cb.onOk) cb.onOk(url); });
}

function _fetchTtsAudioUrl(text, voice, rate, onOk, onErr, targetPage, showBar) {
    var num = (targetPage != null && targetPage > 0) ? (targetPage | 0) : pageNum;
    var key = _ttsCacheKey(num, text, voice, rate);

    if (ttsAudioCache.pageNum === num && ttsAudioCache.ready && ttsAudioCache.url && ttsAudioCache.key === key) {
        onOk(ttsAudioCache.url);
        if (ttsAudioCache.url.indexOf('blob:') !== 0) _scheduleFullPageBlob(text, voice, num, key);
        return;
    }

    if (ttsFetchInflight && ttsFetchInflight.key === key) {
        ttsFetchInflight.callbacks.push({ onOk: onOk, onErr: onErr });
        return;
    }

    if (!_ttsUrlTooLongForGet(text, voice, rate)) {
        var streamUrl = _getTtsStreamUrl(text, voice, rate);
        ttsAudioCache = { pageNum: num, url: streamUrl, ready: true, error: false, key: key };
        onOk(streamUrl);
        _scheduleFullPageBlob(text, voice, num, key);
        return;
    }

    var cfg = window.READERA_SUPABASE;
    if (!ttsProxyUrl || !cfg || !cfg.anonKey) {
        onErr('Proxy TTS não configurado.');
        return;
    }
    if (!window.ReadEdyAuth || !ReadEdyAuth.getAccessToken()) {
        onErr('Faça login para usar TTS na nuvem.');
        return;
    }

    ttsFetchInflight = { key: key, pageNum: num, callbacks: [{ onOk: onOk, onErr: onErr }], showBar: !!showBar };
    var batch = ttsFetchInflight;
    if (showBar) showStatusBar('tts');
    var sendText = _ttsSendText(text);
    var postHeaders = ReadEdyAuth.authHeaders();
    postHeaders['Content-Type'] = 'application/json';
    fetch(ttsProxyUrl, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
            text: sendText,
            voice: voice || 'pt-BR-FranciscaNeural',
            rate: TTS_SERVER_RATE
        })
    }).then(function(resp) {
        if (ttsFetchInflight !== batch) return null;
        if (!resp.ok) {
            return resp.text().then(function(t) {
                throw new Error('TTS HTTP ' + resp.status + (t ? ': ' + t.slice(0, 120) : ''));
            });
        }
        return resp.blob();
    }).then(function(blob) {
        if (ttsFetchInflight !== batch) return;
        if (!blob || blob.size < 80) throw new Error('TTS: áudio vazio');
        _revokeTtsBlobUrl();
        _ttsBlobUrlCache = URL.createObjectURL(blob);
        _flushTtsFetchInflight(null, _ttsBlobUrlCache, num, key);
    }).catch(function(e) {
        if (ttsFetchInflight !== batch) return;
        var msg = e && e.message ? e.message : String(e);
        _flushTtsFetchInflight(msg, null, num, key);
    });
}

/* Pré-busca: grava URL em cache; não interrompe áudio da página em reprodução. */
function preFetchTtsAudio(num, text) {
    if (ttsEngine !== 'proxy' || !ttsProxyUrl || !text || !text.trim()) return;
    var voice = voiceSelect ? voiceSelect.value : 'pt-BR-FranciscaNeural';
    var rate  = Number(rateRange.value);
    var key = _ttsCacheKey(num, text, voice, rate);

    if (ttsAudioCache.pageNum === num && ttsAudioCache.ready && ttsAudioCache.key === key && ttsAudioCache.url) {
        return;
    }

    if (_ttsUrlTooLongForGet(text, voice, rate)) {
        _fetchTtsAudioUrl(text, voice, rate, function() {}, function() {}, num);
        return;
    }

    var url = _getTtsStreamUrl(text, voice, rate);
    ttsAudioCache = { pageNum: num, url: url, ready: true, error: false, key: key };

    var playbackOnThisPage = isReading && ttsAudioEl && !ttsAudioEl.paused && pageNum === num;
    if (playbackOnThisPage) {
        return;
    }

    if (isReading && pageNum !== num) {
        _warmTtsUrlInBackground(url);
        return;
    }

    var el = _ensureMainTtsAudioEl();
    if (el.src !== url) {
        el.src = url;
        try { el.load(); } catch (e) {}
    }
    _applyTtsPlaybackRate(el);
}

/* A página normal toca por link. Este download guarda o arquivo para o toque só mover o ponteiro. */
function _scheduleFullPageBlob(text, voice, num, key) {
    if (!text || !key || !ttsProxyUrl) return;
    if (!_isFullPageTtsText(num, text)) return;
    if (ttsSeekBlob && ttsSeekBlob.pageNum === num && ttsSeekBlob.key === key) return;
    if (ttsBlobDownloads[key]) return;
    if (!window.ReadEdyAuth || !ReadEdyAuth.getAccessToken()) return;
    var cfg = window.READERA_SUPABASE;
    if (!cfg || !cfg.anonKey) return;

    ttsBlobDownloads[key] = true;
    var sendText = _ttsSendText(text);
    var streamUrl = _getTtsStreamUrl(text, voice, TTS_SERVER_RATE);
    var postHeaders = ReadEdyAuth.authHeaders();
    postHeaders['Content-Type'] = 'application/json';
    fetch(ttsProxyUrl, {
        method: 'POST',
        headers: postHeaders,
        body: JSON.stringify({
            text: sendText,
            voice: voice || 'pt-BR-FranciscaNeural',
            rate: TTS_SERVER_RATE
        })
    }).then(function(resp) {
        if (!resp.ok) throw new Error('TTS blob HTTP ' + resp.status);
        return resp.blob();
    }).then(function(blob) {
        delete ttsBlobDownloads[key];
        if (!blob || blob.size < 80) return;
        if (pageNum !== num) return;
        _rememberSeekBlob(num, key, blob, streamUrl);
    }).catch(function() {
        delete ttsBlobDownloads[key];
    });
}

function _isFullPageTtsText(num, text) {
    var pageText = (ttsPageCache && ttsPageCache.pageNum === num && ttsPageCache.text) ? ttsPageCache.text : '';
    if (!pageText) return true;
    return _ttsSendText(text) === _ttsSendText(pageText);
}

function _rememberSeekBlob(num, key, blob, streamUrl) {
    if (ttsSeekBlob && ttsSeekBlob.pageNum === num && ttsSeekBlob.key !== key) {
        var oldLen = Number(String(ttsSeekBlob.key).split('|')[3]) || 0;
        var newLen = Number(String(key).split('|')[3]) || 0;
        if (newLen < oldLen) return;
    }
    var blobUrl = URL.createObjectURL(blob);
    if (ttsSeekBlob && ttsSeekBlob.url && ttsSeekBlob.url !== blobUrl) {
        var playing = ttsAudioEl ? (ttsAudioEl.src || '') : '';
        if (playing !== ttsSeekBlob.url) {
            try { URL.revokeObjectURL(ttsSeekBlob.url); } catch (e) {}
        }
    }
    ttsSeekBlob = { pageNum: num, key: key, url: blobUrl, streamUrl: streamUrl };
    if (ttsAudioCache && ttsAudioCache.key === key && ttsAudioCache.pageNum === num) {
        ttsAudioCache.url = blobUrl;
    }
}

/* Troca o link pelo arquivo baixado e posiciona na frase. */
function _usePageBlob(charIdx, text) {
    if (!ttsSeekBlob || !ttsAudioEl) return false;
    ttsProxyCharOffset = 0;
    var el = ttsAudioEl;
    var src = el.currentSrc || el.src || '';
    if (src === ttsSeekBlob.url && el.duration > 0) return _setBlobCurrentTime(el, charIdx, text);
    ttsAudioSwapLock = true;
    el.src = ttsSeekBlob.url;
    try { el.load(); } catch (e) {}
    var done = false;
    function finish() {
        if (done) return;
        done = true;
        el.removeEventListener('loadedmetadata', finish);
        ttsProxyCharOffset = 0;
        _setBlobCurrentTime(el, charIdx, text);
        ttsAudioSwapLock = false;
        _applyTtsPlaybackRate(el);
        if (isReading && !document.body.classList.contains('tts-paused')) {
            var p = el.play();
            if (p && typeof p.catch === 'function') p.catch(function() {});
        }
    }
    el.addEventListener('loadedmetadata', finish);
    setTimeout(function() {
        if (done) return;
        if (ttsAudioEl.readyState >= 1) finish();
        else ttsAudioSwapLock = false;
    }, 2500);
    return true;
}

function _setBlobCurrentTime(el, charIdx, text) {
    var duration = el.duration;
    if (!(duration > 0) || !isFinite(duration)) return false;
    var progress = _ttsProgressFromChar(charIdx, text);
    var t = progress * duration;
    if (t < 0) t = 0;
    if (t > duration - 0.05) t = Math.max(0, duration - 0.05);
    try { el.currentTime = t; } catch (e) { return false; }
    return true;
}

/* ═══════════════════════════════════════════════════════════════
   ReadEdy · offline/playback
   Velocidade, tarja e leitura seguida quando a voz é a do aparelho.
   Com a voz da nuvem, as funções originais seguem sozinhas.
   ══════════════════════════════════════════════════════════════ */

function offlinePrefetchPageText(fromPage) {
    if (!pdfDoc || ttsEngine === 'proxy' || typeof extractPageSpeech !== 'function') return;
    var next = (fromPage || pageNum) + 1;
    if (next > pdfDoc.numPages) return;
    if (ttsNextPageCache.pageNum === next && ttsNextPageCache.text) return;
    extractPageSpeech(next).then(function(result) {
        if (!result || !(result.text || '').trim()) return;
        if (ttsNextPageCache.pageNum === next && ttsNextPageCache.text) return;
        ttsNextPageCache = { pageNum: next, text: result.text, ranges: result.ranges || [] };
    }).catch(function() {});
}

function offlineRestartDeviceSpeech(pos) {
    if (ttsEngine !== 'webspeech') return;
    if (typeof androidCancelQueue === 'function' && typeof androidIsDevice === 'function' && androidIsDevice()) {
        androidCancelQueue();
    }
    ttsResumeCharOffset = pos || 0;
    ttsResumePageNum = pageNum;
    ttsAbsCharEnd = ttsResumeCharOffset;
    if (typeof restartTtsPlayback === 'function') restartTtsPlayback();
}

(function wireOfflinePlayback() {
    if (typeof _setTtsRate === 'function') {
        var origRate = _setTtsRate;
        _setTtsRate = function(val) {
            var before = rateRange ? String(rateRange.value) : '';
            var ok = origRate(val);
            if (!ok) return false;
            var after = rateRange ? String(rateRange.value) : '';
            if (ok && ttsEngine === 'webspeech' && isReading && before !== after) {
                offlineRestartDeviceSpeech(ttsAbsCharEnd || 0);
            }
            return ok;
        };
    }

    if (typeof restartTtsPlayback === 'function') {
        var origRestart = restartTtsPlayback;
        restartTtsPlayback = function() {
            if (typeof androidCancelQueue === 'function' && typeof androidIsDevice === 'function' && androidIsDevice()) {
                androidCancelQueue();
            }
            return origRestart();
        };
    }

    if (typeof prefetchNextPageForContinuous === 'function') {
        var origPrefetch = prefetchNextPageForContinuous;
        prefetchNextPageForContinuous = function(fromPage) {
            if (ttsEngine === 'proxy') return origPrefetch(fromPage);
            offlinePrefetchPageText(fromPage);
        };
    }

    if (typeof _executeSpeechWebSpeech === 'function') {
        var origSpeak = _executeSpeechWebSpeech;
        _executeSpeechWebSpeech = function(text, ranges) {
            var out = origSpeak(text, ranges);
            offlinePrefetchPageText(pageNum);
            return out;
        };
    }
})();

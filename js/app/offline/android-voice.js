/* ═══════════════════════════════════════════════════════════════
   ReadEdy · offline/android-voice
   Chrome no Android corta texto longo e não manda a posição da palavra.
   Aqui a leitura vai em frases curtas e a tarja anda pelo tempo.
   No Windows androidSpeakWebSpeech devolve false e não entra neste caminho.
   ══════════════════════════════════════════════════════════════ */

var androidSpeakGen = 0;
var androidHlTimer = null;
var androidKeepTimer = null;
var androidSawBoundary = false;

function androidIsDevice() {
    return /Android/i.test(navigator.userAgent || '');
}

function androidStopHighlight() {
    if (androidHlTimer) {
        clearInterval(androidHlTimer);
        androidHlTimer = null;
    }
}

function androidStopKeepAlive() {
    if (androidKeepTimer) {
        clearInterval(androidKeepTimer);
        androidKeepTimer = null;
    }
}

function androidCancelQueue() {
    androidSpeakGen++;
    androidStopHighlight();
    androidStopKeepAlive();
}

function androidSplitSpeech(text) {
    var max = 140;
    var parts = [];
    var starts = [];
    var i = 0;
    while (i < text.length) {
        var end = Math.min(text.length, i + max);
        if (end < text.length) {
            var slice = text.slice(i, end);
            var marks = ['. ', '! ', '? ', '\n', ', ', '; ', ' '];
            var cut = -1;
            for (var m = 0; m < marks.length; m++) {
                var at = slice.lastIndexOf(marks[m]);
                if (at > 40) { cut = at + marks[m].length; break; }
            }
            if (cut > 0) end = i + cut;
        }
        starts.push(i);
        parts.push(text.slice(i, end));
        i = end;
    }
    return { parts: parts, starts: starts };
}

/* Anda a tarja pela duração estimada. Se o Android mandar a palavra, este relógio para. */
function androidStartHighlight(speakText, charOffset, rate, gen) {
    androidStopHighlight();
    if (typeof _ttsGetTimeMap !== 'function' || typeof updateHighlight !== 'function') return;
    var cum = _ttsGetTimeMap(speakText);
    var total = cum[speakText.length] || speakText.length || 1;
    var progressUnits = 0;
    var lastTick = Date.now();
    androidHlTimer = setInterval(function() {
        if (gen !== androidSpeakGen) {
            androidStopHighlight();
            return;
        }
        var now = Date.now();
        var dt = (now - lastTick) / 1000;
        lastTick = now;
        if (dt > 0.5) dt = 0.5;
        var liveRate = typeof _ttsRate === 'function' ? _ttsRate() : (Number(rate) || 1);
        progressUnits += dt * 11 * liveRate;
        var target = progressUnits;
        if (target > total) target = total;
        var lo = 0;
        var hi = speakText.length;
        while (lo < hi) {
            var mid = (lo + hi) >> 1;
            if (cum[mid] <= target) lo = mid + 1;
            else hi = mid;
        }
        var idx = lo > 0 ? lo - 1 : 0;
        ttsAbsCharEnd = charOffset + idx + 1;
        updateHighlight(charOffset + idx, 4);
        if (target >= total) androidStopHighlight();
    }, 90);
}

function androidArmKeepAlive(gen) {
    androidStopKeepAlive();
    androidKeepTimer = setInterval(function() {
        if (gen !== androidSpeakGen || !_wsSynth || !_wsSynth.speaking) return;
        try { _wsSynth.pause(); _wsSynth.resume(); } catch (e) {}
    }, 8000);
}

function androidMarkStarted(speakText, charOffset, rate, gen) {
    isReading = true;
    speakLock = false;
    document.body.classList.remove('tts-paused');
    setTtsButtonsState('playing');
    if (!androidHlTimer) androidStartHighlight(speakText, charOffset, rate, gen);
}

function androidFinishPage(fullText, gen) {
    if (gen !== androidSpeakGen) return;
    androidStopHighlight();
    androidStopKeepAlive();
    isReading = false;
    currentUtterance = null;
    speakLock = false;
    ttsAbsCharEnd = fullText.length;
    var contEl = document.getElementById('continuous-read');
    var continuous = contEl && contEl.checked;
    var hasNext = pdfDoc && pageNum < pdfDoc.numPages;
    if (ttsRepeatPage) {
        resetTtsBookmark();
        setTtsButtonsState('idle');
        updateTtsButtonLabel();
        setTimeout(function() {
            if (gen !== androidSpeakGen) return;
            if (ttsRepeatPage && pdfDoc && !isReading && !speakLock) speakCurrentPage();
        }, 350);
    } else if (continuous && hasNext) {
        setTtsButtonsState('idle');
        ttsAfterPagePlaybackFinished(pageNum);
    } else {
        resetTtsBookmark();
        setTtsButtonsState('idle');
        updateTtsButtonLabel();
    }
}

function androidSpeakWebSpeech(speakText, ranges, fullText, utteranceCharOffset) {
    if (!androidIsDevice() || !_wsSynth) return false;
    var split = androidSplitSpeech(speakText);
    var parts = split.parts;
    var starts = split.starts;
    if (!parts.length) return false;
    var gen = ++androidSpeakGen;
    androidSawBoundary = false;
    speakLock = true;
    ttsStopRequested = false;
    ttsCharRanges = ranges || [];
    fullPageText = fullText;
    ttsLastFullTextLen = fullText.length;
    var voice = typeof _getSelectedWebSpeechVoice === 'function' ? _getSelectedWebSpeechVoice() : null;
    var rate = typeof _ttsRate === 'function' ? _ttsRate() : 1;
    var started = false;
    var ended = 0;
    try { if (_wsSynth.paused) _wsSynth.resume(); } catch (e) {}
    if (typeof offlinePrefetchPageText === 'function') offlinePrefetchPageText(pageNum);

    /* Todas as falas entram na fila ainda dentro do toque. O Android descarta fala pedida depois. */
    for (var i = 0; i < parts.length; i++) {
        (function(index) {
            var part = parts[index];
            var partOffset = utteranceCharOffset + starts[index];
            var utterance = new SpeechSynthesisUtterance(part);
            if (index === 0) currentUtterance = utterance;
            if (voice) { utterance.voice = voice; utterance.lang = voice.lang || 'pt-BR'; }
            else { utterance.lang = 'pt-BR'; }
            utterance.rate = rate;
            utterance.onstart = function() {
                if (gen !== androidSpeakGen) return;
                started = true;
                currentUtterance = utterance;
                androidMarkStarted(speakText, utteranceCharOffset, rate, gen);
            };
            utterance.onboundary = function(ev) {
                if (gen !== androidSpeakGen) return;
                if (!ev || ev.charIndex == null) return;
                var cl = (ev.charLength != null && ev.charLength > 0) ? ev.charLength : 1;
                ttsAbsCharEnd = partOffset + ev.charIndex + cl;
                updateHighlight(partOffset + ev.charIndex, cl);
            };
            utterance.onerror = function(ev) {
                var code = (ev && ev.error) ? String(ev.error).toLowerCase() : '';
                if (code === 'interrupted' || code === 'canceled' || code === 'cancelled') return;
            };
            utterance.onend = function() {
                if (gen !== androidSpeakGen) return;
                ended += 1;
                if (ended < parts.length) return;
                if (!started) {
                    speakLock = false;
                    isReading = false;
                    currentUtterance = null;
                    setTtsButtonsState('idle');
                    updateTtsButtonLabel();
                    showTtsToast('Toque em Ouvir para iniciar (requer interação com a página).');
                    return;
                }
                androidFinishPage(fullText, gen);
            };
            try { _wsSynth.speak(utterance); } catch (e) {}
        })(i);
    }

    var polls = 0;
    var poll = setInterval(function() {
        polls += 1;
        if (gen !== androidSpeakGen || started) {
            clearInterval(poll);
            return;
        }
        if (_wsSynth && (_wsSynth.speaking || _wsSynth.pending)) {
            started = true;
            clearInterval(poll);
            androidMarkStarted(speakText, utteranceCharOffset, rate, gen);
        } else if (polls > 30) {
            clearInterval(poll);
        }
    }, 100);
    return true;
}

(function wireAndroidVoiceStop() {
    if (typeof stopTTS === 'function') {
        var origStop = stopTTS;
        stopTTS = function(opts) {
            androidCancelQueue();
            return origStop(opts);
        };
    }
    if (typeof pauseTTS === 'function') {
        var origPause = pauseTTS;
        pauseTTS = function() {
            androidCancelQueue();
            return origPause();
        };
    }
})();

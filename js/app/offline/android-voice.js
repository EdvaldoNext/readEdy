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

/* Relógio da tarja da leitura em curso. */
var androidHl = null;
/* Ritmo da voz, em unidades do mapa de tempo por segundo a 1×. Começa no chute e
   passa a ser medido a cada frase que o Android avisa ter começado. */
var ANDROID_PACE_GUESS = 11;
var androidPace = ANDROID_PACE_GUESS;
var androidPaceVoice = '';
var androidPaceRate = 0;
/* Vira true quando o aparelho avisa o início de uma frase. Nem todo aparelho avisa. */
var androidStartEvents = false;

function androidIsDevice() {
    return /Android/i.test(navigator.userAgent || '');
}

function androidPauseClock() {
    if (androidHlTimer) {
        clearInterval(androidHlTimer);
        androidHlTimer = null;
    }
}

function androidStopHighlight() {
    androidPauseClock();
    androidHl = null;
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

/* Anda a tarja pela duração estimada. O relógio sozinho se perde: a voz real nunca tem
   exatamente o ritmo do chute. Por isso ele é acertado a cada frase que o Android avisa
   ter começado, e espera no fim da frase em vez de entrar na seguinte antes da voz.
   Se o aparelho não avisa nada, anda livre como sempre andou. */
function androidStartHighlight(speakText, charOffset, rate, gen, starts, voiceKey) {
    androidStopHighlight();
    if (typeof _ttsGetTimeMap !== 'function' || typeof updateHighlight !== 'function') return;
    var cum = _ttsGetTimeMap(speakText);
    var key = String(voiceKey || '');
    if (key !== androidPaceVoice) {
        androidPace = ANDROID_PACE_GUESS;
        androidPaceVoice = key;
        androidPaceRate = 0;
    }
    androidHl = {
        gen: gen,
        text: speakText,
        cum: cum,
        total: cum[speakText.length] || speakText.length || 1,
        charOffset: charOffset,
        rate: Number(rate) || 1,
        starts: starts && starts.length ? starts : [0],
        units: 0,
        lastTick: Date.now(),
        part: -1,
        partAt: 0,
        heldAt: 0,
        free: false,
        ignoreStarts: false,
        boundaryAt: 0
    };
    androidRunClock();
}

function androidRunClock() {
    if (androidHlTimer || !androidHl) return;
    androidHl.lastTick = Date.now();
    androidHlTimer = setInterval(androidTick, 90);
}

function androidLiveRate(st) {
    return typeof _ttsRate === 'function' ? _ttsRate() : st.rate;
}

/* Última letra da frase, sem os espaços do fim. A tarja espera nela pela frase seguinte. */
function androidPartLastChar(st, part) {
    var i = st.starts[part + 1] - 1;
    var floor = st.starts[part];
    while (i > floor && /\s/.test(st.text.charAt(i))) i--;
    return i < floor ? floor : i;
}

/* Não deixa o relógio passar do fim da frase antes de a voz chegar lá. A espera tem limite:
   passado ele, o relógio segue livre, para a tarja nunca ficar presa. */
function androidHoldClock(st, now) {
    if (st.free) return;
    var limit;
    var wait;
    if (st.part < 0) {
        /* Antes do primeiro aviso a voz pode ainda não ter saído. Só espera por ele
           o aparelho que já avisou alguma vez; os outros começam logo, como antes. */
        if (!androidStartEvents) {
            st.free = true;
            return;
        }
        limit = 0;
        wait = 2500;
    } else if (st.part + 1 < st.starts.length) {
        limit = st.cum[androidPartLastChar(st, st.part)];
        var partUnits = st.cum[st.starts[st.part + 1]] - st.cum[st.starts[st.part]];
        wait = (partUnits / (androidPace * androidLiveRate(st))) * 1000;
        if (wait < 3000) wait = 3000;
        if (wait > 15000) wait = 15000;
    } else {
        return;
    }
    if (st.units < limit) {
        st.heldAt = 0;
        return;
    }
    if (!st.heldAt) st.heldAt = now;
    if (now - st.heldAt > wait) {
        st.free = true;
        st.heldAt = 0;
        return;
    }
    st.units = limit;
}

function androidPaintClock(st) {
    var target = st.units > st.total ? st.total : st.units;
    var lo = 0;
    var hi = st.text.length;
    while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (st.cum[mid] <= target) lo = mid + 1;
        else hi = mid;
    }
    var idx = lo > 0 ? lo - 1 : 0;
    ttsAbsCharEnd = st.charOffset + idx + 1;
    updateHighlight(st.charOffset + idx, 4);
    return target >= st.total;
}

function androidTick() {
    var st = androidHl;
    if (!st || st.gen !== androidSpeakGen) {
        androidStopHighlight();
        return;
    }
    var now = Date.now();
    var dt = (now - st.lastTick) / 1000;
    st.lastTick = now;
    if (dt > 0.5) dt = 0.5;
    if (dt < 0) dt = 0;
    st.units += dt * androidPace * androidLiveRate(st);
    androidHoldClock(st, now);
    /* O aparelho acabou de informar a palavra exata: ela vale mais que o relógio. */
    if (now - st.boundaryAt < 900) return;
    if (androidPaintClock(st)) androidPauseClock();
}

/* Mede o ritmo real da voz pela frase que acabou e ajusta o relógio das próximas. */
function androidLearnPace(units, seconds, rate) {
    if (!(seconds >= 1.5) || !(units >= 25) || !(rate > 0)) return;
    var pace = units / seconds / rate;
    if (!(pace >= 4 && pace <= 40)) return;
    androidPace = androidPaceRate === rate ? (androidPace + pace) / 2 : pace;
    androidPaceRate = rate;
}

/* O Android avisou que a frase `index` começou: o relógio volta ao início dela. */
function androidAnchorPart(index) {
    var st = androidHl;
    if (!st || st.ignoreStarts || !(index > st.part) || index >= st.starts.length) return;
    var now = Date.now();
    var at = st.cum[st.starts[index]];
    if (st.part >= 0 && st.partAt > 0) {
        var seconds = (now - st.partAt) / 1000;
        var units = at - st.cum[st.starts[st.part]];
        var expected = units / (androidPace * st.rate);
        /* Aviso cedo demais para ser verdade (alguns aparelhos avisam tudo de uma vez):
           os avisos deixam de valer e o relógio segue livre, como antes. */
        if (seconds < expected * 0.15) {
            st.ignoreStarts = true;
            st.free = true;
            st.heldAt = 0;
            return;
        }
        if (index === st.part + 1 && androidLiveRate(st) === st.rate) androidLearnPace(units, seconds, st.rate);
    }
    androidStartEvents = true;
    st.part = index;
    st.partAt = now;
    st.units = at;
    st.heldAt = 0;
    st.free = false;
    st.lastTick = now;
    androidRunClock();
    androidPaintClock(st);
}

/* O aparelho informou a palavra exata (poucos informam): o relógio segue a partir dela. */
function androidAnchorWord(index, charIndex) {
    var st = androidHl;
    if (!st || !(charIndex > 0) || !(index >= 0) || index >= st.starts.length) return;
    var at = st.starts[index] + charIndex;
    if (at > st.text.length) at = st.text.length;
    if (index > st.part) {
        st.part = index;
        st.partAt = 0;
    }
    st.units = st.cum[at];
    st.heldAt = 0;
    st.boundaryAt = Date.now();
}

function androidArmKeepAlive(gen) {
    androidStopKeepAlive();
    androidKeepTimer = setInterval(function() {
        if (gen !== androidSpeakGen || !_wsSynth || !_wsSynth.speaking) return;
        try { _wsSynth.pause(); _wsSynth.resume(); } catch (e) {}
    }, 8000);
}

/* clock: frases da leitura e voz, para o relógio da tarja. part: frase que o Android avisou
   ter começado; fica de fora quando só se sabe que a fila andou. */
function androidMarkStarted(speakText, charOffset, rate, gen, clock, part) {
    isReading = true;
    speakLock = false;
    document.body.classList.remove('tts-paused');
    setTtsButtonsState('playing');
    if (!androidHl || androidHl.gen !== gen) {
        androidStartHighlight(speakText, charOffset, rate, gen, clock && clock.starts, clock && clock.voiceKey);
    }
    if (part != null) androidAnchorPart(part);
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
    var clock = { starts: starts, voiceKey: voice ? String(voice.voiceURI || voice.name || '') : '' };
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
                androidMarkStarted(speakText, utteranceCharOffset, rate, gen, clock, index);
            };
            utterance.onboundary = function(ev) {
                if (gen !== androidSpeakGen) return;
                if (!ev || ev.charIndex == null) return;
                var cl = (ev.charLength != null && ev.charLength > 0) ? ev.charLength : 1;
                androidAnchorWord(index, ev.charIndex);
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
            androidMarkStarted(speakText, utteranceCharOffset, rate, gen, clock);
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

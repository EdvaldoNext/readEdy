/* ═══════════════════════════════════════════════════════════════
   ReadEdy · tts/rate
   Velocidade da voz (playbackRate) e mapa tempo→texto usado pela tarja.
   (script clássico: compartilha o escopo global com os demais módulos;
    a ordem de carregamento está em index.html)
   ══════════════════════════════════════════════════════════════ */

/* Botões de velocidade — substituem o slider */
var _rateBtns = document.querySelectorAll('#rate-btn-group .rate-btn');

var _RATE_KEY = 'readera-speed';

var _VALID_RATES = ['0.5', '0.8', '1.0', '1.5', '2.0'];

/* Sobe a cada clique. Uma resposta antiga da nuvem não pode apagar um clique mais novo. */
var _ttsRateRev = 0;

function _canonicalTtsRate(val) {
    var n = parseFloat(val);
    if (!isFinite(n)) return null;
    var key = n.toFixed(1);
    if (_VALID_RATES.indexOf(key) === -1) return null;
    return key;
}

/* Grava a velocidade no campo, no navegador, no botão e no áudio que já está tocando. */
function _setTtsRate(val) {
    var rate = _canonicalTtsRate(val);
    if (!rate || !rateRange) return false;
    rateRange.value = rate;
    safeStorage.setItem(_RATE_KEY, rate);
    _applyRateBtn(rate);
    _applyTtsPlaybackRateAll();
    return true;
}

function _applyRateBtn(val) {
    var target = String(parseFloat(val || 1).toFixed(1));
    /* corrigir "1" → "1.0" etc para o match */
    _rateBtns.forEach(function(b) {
        var bVal = String(parseFloat(b.dataset.rate).toFixed(1));
        var active = bVal === target;
        b.classList.toggle('rate-active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (typeof updatePlayerSpeedLabel === 'function') updatePlayerSpeedLabel();
}

/* Carregar velocidade salva */
var _savedRate = safeStorage.getItem(_RATE_KEY);

function _ttsRate() {
    var r = rateRange ? Number(rateRange.value) : 1;
    return (isFinite(r) && r > 0) ? r : 1;
}

/* Velocidade da voz da nuvem aplicada NO PLAYER (playbackRate), igual para qualquer motor TTS.
   O servidor sempre sintetiza a 1.0×: Google Translate / StreamElements ignoram "rate", e assim
   o áudio fica idêntico em todas as velocidades (sem nova requisição ao trocar a velocidade).
   Nota: definir/alterar o src reseta playbackRate para defaultPlaybackRate — por isso ambos são definidos. */
var TTS_SERVER_RATE = 1;

function _applyTtsPlaybackRate(el) {
    if (!el) return;
    var r = _ttsRate();
    try { el.defaultPlaybackRate = r; } catch (e) {}
    try { el.playbackRate = r; } catch (e) {}
    try { el.preservesPitch = true; } catch (e) {}
    try { el.mozPreservesPitch = true; } catch (e) {}
    try { el.webkitPreservesPitch = true; } catch (e) {}
}

function _applyTtsPlaybackRateAll() {
    _applyTtsPlaybackRate(ttsAudioEl);
    _applyTtsPlaybackRate(ttsPrefetchAudioEl);
}

/* Mapa tempo→texto: a voz faz pausas em pontuação, então cada caractere pesa 1 e pontuação
   soma "caracteres equivalentes" de pausa. Muito mais fiel que a proporção linear simples. */
var _ttsTimeMapText = null;

var _ttsTimeMapCum = null;

function _ttsGetTimeMap(text) {
    if (_ttsTimeMapText === text && _ttsTimeMapCum) return _ttsTimeMapCum;
    var n = text.length;
    var cum = new Array(n + 1);
    var acc = 0;
    for (var i = 0; i < n; i++) {
        cum[i] = acc;
        var c = text.charAt(i);
        var w = 1;
        var nx = i + 1 < n ? text.charAt(i + 1) : ' ';
        var boundary = (nx === ' ' || nx === '\n' || nx === '\t');
        /* O espaço quase não soa. Se ele pesar como letra, a faixa atrasa no meio da frase. */
        if (c === ' ' || c === '\t') w = 0.3;
        else if (c === '\n' || c === '\r') w = 4;
        else if (boundary) {
            if ('.!?\u2026'.indexOf(c) !== -1) w += 8;
            else if (',;:'.indexOf(c) !== -1) w += 3;
        }
        acc += w;
    }
    cum[n] = acc;
    _ttsTimeMapText = text;
    _ttsTimeMapCum = cum;
    return cum;
}

/* Posição (índice de caractere) do texto da página para um progresso 0..1 do áudio atual.
   Áudio fatiado (ttsProxyCharOffset > 0) cobre só o trecho final do texto. */
function _ttsCharFromProgress(progress, text) {
    var n = text ? text.length : 0;
    if (n <= 0) return 0;
    var p = Number(progress);
    if (!(p > 0)) p = 0;
    if (p > 1) p = 1;
    var base = (ttsProxyCharOffset > 0 && ttsProxyCharOffset < n) ? (ttsProxyCharOffset | 0) : 0;
    var cum = _ttsGetTimeMap(text);
    var target = cum[base] + p * (cum[n] - cum[base]);
    var lo = base, hi = n - 1, res = base;
    while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (cum[mid] <= target) { res = mid; lo = mid + 1; }
        else hi = mid - 1;
    }
    return res;
}

/* Inverso de _ttsCharFromProgress: início do caractere → progresso 0..1 do áudio atual. */
function _ttsProgressFromChar(charIdx, text) {
    var n = text ? text.length : 0;
    if (n <= 0) return 0;
    var base = (ttsProxyCharOffset > 0 && ttsProxyCharOffset < n) ? (ttsProxyCharOffset | 0) : 0;
    var cum = _ttsGetTimeMap(text);
    var span = cum[n] - cum[base];
    if (span <= 0) return 0;
    var idx = charIdx | 0;
    if (idx < base) idx = base;
    if (idx > n) idx = n;
    var p = (cum[idx] - cum[base]) / span;
    if (p < 0) p = 0;
    if (p > 1) p = 1;
    return p;
}

function ttsHighlightWanted() {
    var el = document.getElementById('opt-tts-highlight');
    return !!(el && el.checked);
}

function ttsHighlightStyle() {
    return safeStorage.getItem('readera-tts-highlight-style') === 'line' ? 'line' : 'band';
}

function _setTtsWordMarks(marks, charOffset) {
    var base = charOffset > 0 ? (charOffset | 0) : 0;
    ttsWordMarksBase = base;
    if (!marks || !marks.length) {
        ttsWordMarks = null;
        return;
    }
    var out = [];
    for (var i = 0; i < marks.length; i++) {
        var m = marks[i];
        if (!m || !(m.t >= 0) || !(m.start >= 0)) continue;
        out.push({ t: Number(m.t), start: (m.start | 0) + base });
    }
    ttsWordMarks = out.length ? out : null;
}

/* A tarja usa um atraso curto, para não acender à frente do som.
   O atraso é de relógio de parede: no arquivo ele cresce com a velocidade do player,
   e o ouvido continua no mesmo ponto em 0,5×, 1× ou 2×.
   Pausa, continuar e pular frases usam o tempo sem este atraso. */
var TTS_HIGHLIGHT_LAG_SEC = 0.05;

/* Segundos do áudio atual → índice no texto. Com a lista da voz, ignora o chute por letra. */
function _ttsCharFromAudioTime(time, text, forHighlight) {
    var t = Number(time);
    if (!(t > 0)) t = 0;
    if (forHighlight) {
        var rate = ttsAudioEl && ttsAudioEl.playbackRate > 0 ? ttsAudioEl.playbackRate : _ttsRate();
        t = Math.max(0, t - TTS_HIGHLIGHT_LAG_SEC * rate);
    }
    var marks = ttsWordMarks;
    if (marks && marks.length) {
        var lo = 0;
        var hi = marks.length - 1;
        var res = 0;
        while (lo <= hi) {
            var mid = (lo + hi) >> 1;
            if (marks[mid].t <= t) { res = mid; lo = mid + 1; }
            else hi = mid - 1;
        }
        return marks[res].start;
    }
    var dur = ttsAudioEl && ttsAudioEl.duration;
    if (!(dur > 0)) return 0;
    var p = t / dur;
    if (!(p > 0)) p = 0;
    if (p > 1) p = 1;
    return _ttsCharFromProgress(p, text);
}

/* Índice no texto → segundos do áudio atual. Voltar frase usa o mesmo mapa da faixa. */
function _ttsAudioTimeFromChar(charIdx, text, duration) {
    var marks = ttsWordMarks;
    if (marks && marks.length) {
        var idx = charIdx | 0;
        var pick = marks[marks.length - 1];
        for (var i = 0; i < marks.length; i++) {
            if (marks[i].start >= idx) { pick = marks[i]; break; }
        }
        var at = pick.t;
        if (!(at > 0)) at = 0;
        if (duration > 0 && at > duration - 0.05) at = Math.max(0, duration - 0.05);
        return at;
    }
    if (!(duration > 0)) return 0;
    return _ttsProgressFromChar(charIdx, text) * duration;
}

var _ttsAlignCtx = null;

function _ttsAlignContext() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!_ttsAlignCtx) {
        try { _ttsAlignCtx = new AC(); } catch (e) { return null; }
    }
    if (_ttsAlignCtx.state === 'suspended' && _ttsAlignCtx.resume) {
        _ttsAlignCtx.resume().catch(function() {});
    }
    return _ttsAlignCtx;
}

/* Pontos em que o áudio e o texto se encontram com certeza: o início e cada trecho que o
   servidor informou. O tempo do servidor é ajustado à duração real do áudio decodificado.
   Se as durações não baterem, as âncoras são ignoradas e sobra só o início. */
function _alignCuts(pack, audioSec, textLen) {
    var cuts = [{ t: 0, start: 0 }];
    if (!pack || !pack.anchors || !pack.anchors.length || !(pack.dur > 0) || !(audioSec > 0)) return cuts;
    var scale = audioSec / pack.dur;
    if (scale < 0.92 || scale > 1.08) return cuts;
    var lastT = 0;
    var lastStart = 0;
    for (var i = 0; i < pack.anchors.length; i++) {
        var a = pack.anchors[i];
        if (!a) continue;
        var t = Number(a.t) * scale;
        var start = a.start | 0;
        if (!(t > lastT) || !(start > lastStart) || start >= textLen || t >= audioSec) continue;
        cuts.push({ t: t, start: start });
        lastT = t;
        lastStart = start;
    }
    return cuts;
}

/* Reparte as palavras só no trecho em que há voz, para a faixa não correr no silêncio.
   Com âncoras, a repartição recomeça a cada trecho e o erro não se acumula na página. */
function _alignWordsToEnergy(buffer, text, pack) {
    var src = String(text || '');
    var words = [];
    var re = /\S+/g;
    var found;
    while ((found = re.exec(src))) {
        var token = found[0];
        var weight = 0;
        for (var c = 0; c < token.length; c++) {
            var ch = token.charAt(c);
            if (ch === ' ' || ch === '\n' || ch === '\t') continue;
            weight += 1;
        }
        if (!(weight > 0)) weight = 1;
        words.push({ start: found.index, weight: weight });
    }
    if (!words.length || !buffer || !buffer.getChannelData) return [];
    var channel = buffer.getChannelData(0);
    var hop = Math.max(1, Math.round(buffer.sampleRate * 0.02));
    var energies = [];
    for (var i = 0; i < channel.length; i += hop) {
        var end = Math.min(channel.length, i + hop);
        var sum = 0;
        var n = 0;
        for (var s = i; s < end; s++) {
            var sample = channel[s];
            sum += sample * sample;
            n++;
        }
        energies.push(n ? Math.sqrt(sum / n) : 0);
    }
    if (!energies.length) return [];
    var sorted = energies.slice().sort(function(a, b) { return a - b; });
    var median = sorted[sorted.length >> 1] || 0;
    var thresh = median * 0.28;
    var step = hop / buffer.sampleRate;
    var frames = energies.length;
    var cuts = _alignCuts(pack, frames * step, src.length);
    var marks = [];
    var w = 0;
    for (var seg = 0; seg < cuts.length; seg++) {
        var last = seg + 1 >= cuts.length;
        var from = Math.min(frames, Math.max(0, Math.round(cuts[seg].t / step)));
        var to = last ? frames : Math.min(frames, Math.max(from, Math.round(cuts[seg + 1].t / step)));
        var charEnd = last ? src.length : cuts[seg + 1].start;
        var first = w;
        var total = 0;
        while (w < words.length && words[w].start < charEnd) {
            total += words[w].weight;
            w++;
        }
        if (w === first || !(total > 0)) continue;
        var speech = [];
        for (var f = from; f < to; f++) {
            if (energies[f] > thresh) speech.push(f);
        }
        if (speech.length < (to - from) * 0.15) {
            speech = [];
            for (var all = from; all < to; all++) speech.push(all);
        }
        if (!speech.length) speech.push(Math.min(frames - 1, from));
        var cursor = 0;
        for (var k = first; k < w; k++) {
            var at = speech[Math.min(speech.length - 1, Math.floor(cursor))];
            marks.push({ t: Math.round(at * step * 1000) / 1000, start: words[k].start });
            cursor += (words[k].weight / total) * speech.length;
        }
    }
    return marks;
}

function refineTtsMarksFromAudio(arrayBuffer, text, key, pack) {
    var ctx = _ttsAlignContext();
    if (!ctx || !text || !arrayBuffer) return;
    var copy = arrayBuffer.slice(0);
    var done = function(buffer) {
        var marks = _alignWordsToEnergy(buffer, text, pack);
        if (!marks || !marks.length) return;
        if (typeof _applyRefinedSpokenMarks === 'function') _applyRefinedSpokenMarks(key, marks);
    };
    try {
        var pending = ctx.decodeAudioData(copy, done, function() {});
        if (pending && typeof pending.catch === 'function') pending.catch(function() {});
    } catch (e) {}
}

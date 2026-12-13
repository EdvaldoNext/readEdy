/* ═══════════════════════════════════════════════════════════════
   ReadEdy · reader/marks
   Copiar um trecho e marcar com caneta. A tarja da voz não entra aqui.
   A conta é o lugar da marca. Este aparelho guarda uma cópia para
   aparecer na hora e também sem internet.
   (script clássico: compartilha o escopo global com os demais módulos;
    a ordem de carregamento está em index.html)
   ══════════════════════════════════════════════════════════════ */

var MARK_COLORS = ['yellow', 'green', 'blue', 'pink'];
var LS_MARKS = 'readedy-marks-cache-v1';
var LS_MARKS_QUEUE = 'readedy-marks-queue-v1';
var marksMemory = Object.create(null);
var markFlushing = false;
var markAwaitingSyncId = null;
var markModeHintShown = false;
var markNoTextHintShown = false;
var markPendingPiece = null;

function markStoreGet(key) {
    try {
        var raw = safeStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
}

function markStoreSet(key, value) {
    try { safeStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}

function loadMarksCache() {
    var all = markStoreGet(LS_MARKS);
    return all && typeof all === 'object' ? all : {};
}

function saveMarksCache(all) {
    markStoreSet(LS_MARKS, all || {});
}

function loadMarkQueue() {
    var list = markStoreGet(LS_MARKS_QUEUE);
    return Array.isArray(list) ? list : [];
}

function saveMarkQueue(list) {
    markStoreSet(LS_MARKS_QUEUE, list || []);
}

function normalizeMark(row) {
    if (!row) return null;
    var indexes = row.itemIndexes != null ? row.itemIndexes : row.item_indexes;
    if (typeof indexes === 'string') {
        try { indexes = JSON.parse(indexes); } catch (e) { indexes = []; }
    }
    if (!Array.isArray(indexes)) indexes = [];
    var clean = [];
    for (var i = 0; i < indexes.length && clean.length < 400; i++) {
        var slice = normalizeMarkSlice(indexes[i]);
        if (slice) clean.push(slice);
    }
    var color = MARK_COLORS.indexOf(row.color) !== -1 ? row.color : 'yellow';
    return {
        id: String(row.id || ''),
        documentId: String(row.documentId || row.document_id || ''),
        page: Number(row.page) || 1,
        color: color,
        quote: String(row.quote || '').slice(0, 2000),
        itemIndexes: clean,
        createdAt: row.createdAt || row.created_at || ''
    };
}

function marksForDoc(docId) {
    if (!docId) return [];
    if (!marksMemory[docId]) {
        var cached = loadMarksCache()[docId];
        marksMemory[docId] = Array.isArray(cached) ? cached.map(normalizeMark).filter(Boolean) : [];
    }
    return marksMemory[docId];
}

function setMarksForDoc(docId, list) {
    if (!docId) return;
    marksMemory[docId] = list || [];
    var all = loadMarksCache();
    all[docId] = marksMemory[docId];
    saveMarksCache(all);
}

function enqueueMark(job) {
    var queue = loadMarkQueue();
    queue.push(job);
    saveMarkQueue(queue);
    flushMarkQueue();
}

function shiftMarkQueue() {
    var queue = loadMarkQueue();
    queue.shift();
    saveMarkQueue(queue);
}

function cloudReady() {
    return !!(readeraSb && window.ReadEdyAuth && ReadEdyAuth.isLoggedIn() && navigator.onLine !== false);
}

function markJobId(job) {
    if (!job) return '';
    return String(job.id || (job.mark && job.mark.id) || '');
}

function markErrorIsDuplicate(msg) {
    return msg.indexOf('já existe') !== -1;
}

function markErrorIsPermanent(msg) {
    return msg.indexOf('inválid') !== -1
        || msg.indexOf('não encontrado') !== -1
        || msg.indexOf('não permitid') !== -1
        || msg.indexOf('Trecho vazio') !== -1;
}

function reportMarkSync(job, ok, message) {
    var id = markJobId(job);
    if (!markAwaitingSyncId || markAwaitingSyncId !== id) return;
    markAwaitingSyncId = null;
    if (ok) showTtsToast('Trecho marcado');
    else showTtsToast(message || 'A marca não subiu para a conta.');
}

function flushMarkQueue() {
    if (markFlushing || !cloudReady()) return;
    var queue = loadMarkQueue();
    if (!queue.length) return;
    var job = queue[0];
    var req;
    if (job.op === 'insert' && job.mark) {
        var mark = job.mark;
        req = readeraSb.from('highlights').insert({
            id: mark.id,
            document_id: mark.documentId,
            page: mark.page,
            color: mark.color,
            quote: mark.quote,
            item_indexes: JSON.stringify(mark.itemIndexes || [])
        });
    } else if (job.op === 'update') {
        req = readeraSb.from('highlights').update({ color: job.color }).eq('id', job.id);
    } else if (job.op === 'delete') {
        req = readeraSb.from('highlights').delete().eq('id', job.id);
    } else {
        shiftMarkQueue();
        flushMarkQueue();
        return;
    }
    markFlushing = true;
    req.then(function(r) {
        markFlushing = false;
        if (r && r.error) {
            var msg = String(r.error.message || 'A marca não subiu para a conta.');
            if (markErrorIsDuplicate(msg)) {
                reportMarkSync(job, true);
                shiftMarkQueue();
                flushMarkQueue();
                return;
            }
            if (markErrorIsPermanent(msg) && job.op !== 'delete') {
                reportMarkSync(job, false, msg);
                shiftMarkQueue();
                flushMarkQueue();
                return;
            }
            if (job.op === 'delete' && msg.indexOf('não encontrado') !== -1) {
                shiftMarkQueue();
                flushMarkQueue();
                return;
            }
            if (markAwaitingSyncId) {
                markAwaitingSyncId = null;
                showTtsToast('A marca não subiu para a conta. Tenta de novo quando a rede voltar.');
            }
            return;
        }
        reportMarkSync(job, true);
        shiftMarkQueue();
        flushMarkQueue();
    }).catch(function() {
        markFlushing = false;
        if (markAwaitingSyncId) {
            markAwaitingSyncId = null;
            showTtsToast('A marca não subiu para a conta. Tenta de novo quando a rede voltar.');
        }
    });
}

function mergeServerMarks(docId, serverRows) {
    var queue = loadMarkQueue();
    var deleted = Object.create(null);
    for (var i = 0; i < queue.length; i++) {
        if (queue[i].op === 'delete') deleted[queue[i].id] = true;
    }
    var byId = Object.create(null);
    for (var s = 0; s < serverRows.length; s++) {
        var row = normalizeMark(serverRows[s]);
        if (!row || !row.id || deleted[row.id]) continue;
        if (row.documentId && row.documentId !== docId) continue;
        row.documentId = docId;
        byId[row.id] = row;
    }
    for (var q = 0; q < queue.length; q++) {
        var job = queue[q];
        if (job.op === 'insert' && job.mark && job.mark.documentId === docId && !deleted[job.mark.id]) {
            byId[job.mark.id] = job.mark;
        }
        if (job.op === 'update' && byId[job.id]) byId[job.id].color = job.color;
    }
    var list = [];
    Object.keys(byId).forEach(function(id) { list.push(byId[id]); });
    list.sort(function(a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
    return list;
}

function refreshMarksFromCloud(docId) {
    if (!docId || !cloudReady()) return;
    readeraSb.from('highlights').select('*').eq('document_id', docId).order('created_at').limit(500)
        .then(function(r) {
            if (!r || r.error || cloudDocumentId !== docId) return;
            setMarksForDoc(docId, mergeServerMarks(docId, r.data || []));
            if (typeof paintPageMarks === 'function') paintPageMarks(pageNum);
        }).catch(function() {});
}

function refreshVisibleMarks() {
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (!cloudDocumentId) return;
    var pop = document.getElementById('mark-popover');
    if (pop && !pop.classList.contains('hidden')) return;
    refreshMarksFromCloud(cloudDocumentId);
}

function prepareMarksForDocument(docId) {
    hideMarkPopover();
    if (!docId) return;
    marksForDoc(docId);
    refreshMarksFromCloud(docId);
    flushMarkQueue();
}

function forgetMarksForDocument(docId) {
    if (!docId) return;
    delete marksMemory[docId];
    var all = loadMarksCache();
    delete all[docId];
    saveMarksCache(all);
    saveMarkQueue(loadMarkQueue().filter(function(job) {
        var id = job.mark ? job.mark.documentId : job.documentId;
        return id !== docId;
    }));
}

function exitMarkMode() {
    document.body.classList.remove('mark-mode');
    var btn = document.getElementById('btn-mark-text');
    if (btn) btn.classList.remove('is-on');
    if (btn) btn.setAttribute('aria-pressed', 'false');
    hideMarkPopover();
    var sel = window.getSelection && window.getSelection();
    if (sel && sel.removeAllRanges) {
        try { sel.removeAllRanges(); } catch (e) {}
    }
}

function hideMarkPopover() {
    markPendingPiece = null;
    var pop = document.getElementById('mark-popover');
    if (!pop) return;
    pop.classList.add('hidden');
    pop.setAttribute('aria-hidden', 'true');
}

function normalizeMarkSlice(item) {
    var n;
    var s = 0;
    var e = -1;
    if (Array.isArray(item)) {
        n = Number(item[0]);
        s = Number(item[1]);
        e = Number(item[2]);
    } else if (item && typeof item === 'object') {
        n = Number(item.i != null ? item.i : item.itemIndex);
        s = Number(item.s != null ? item.s : item.start);
        e = Number(item.e != null ? item.e : item.end);
    } else {
        n = Number(item);
    }
    if (!(n >= 0) || n !== Math.floor(n)) return null;
    if (!(s >= 0) || s !== Math.floor(s)) s = 0;
    if (!(e >= s) || e !== Math.floor(e)) e = -1;
    return [n, s, e];
}

function sliceKey(list) {
    return (list || []).map(function(item) {
        var slice = normalizeMarkSlice(item);
        if (!slice) return '';
        return slice[0] + ':' + slice[1] + ':' + slice[2];
    }).sort().join('|');
}

function sameIndexes(a, b) {
    return sliceKey(a) === sliceKey(b) && sliceKey(a) !== '';
}

function slicesHit(a, b) {
    var as = normalizeMarkSlice(a);
    var bs = normalizeMarkSlice(b);
    if (!as || !bs || as[0] !== bs[0]) return false;
    var a2 = as[2] >= 0 ? as[2] : 1000000;
    var b2 = bs[2] >= 0 ? bs[2] : 1000000;
    return a2 > bs[1] && b2 > as[1];
}

function charOffsetInSpan(range, span, edge) {
    var container = edge === 'start' ? range.startContainer : range.endContainer;
    var offset = edge === 'start' ? range.startOffset : range.endOffset;
    if (container !== span && !(span.contains && span.contains(container))) return null;
    if (container === span) {
        var len = (span.textContent || '').length;
        return offset <= 0 ? 0 : len;
    }
    if (container.nodeType !== 3) return null;
    var count = 0;
    var node = span.firstChild;
    while (node && node !== container) {
        count += node.textContent ? node.textContent.length : 0;
        node = node.nextSibling;
    }
    return count + offset;
}

function sliceOfSpan(range, span) {
    var len = (span.textContent || '').length;
    if (!len) return null;
    var startIn = charOffsetInSpan(range, span, 'start');
    var endIn = charOffsetInSpan(range, span, 'end');
    var start = startIn == null ? 0 : startIn;
    var end = endIn == null ? len : endIn;
    if (start < 0) start = 0;
    if (end > len) end = len;
    if (end < start) {
        var swap = start;
        start = end;
        end = swap;
    }
    if (end <= start) return null;
    return [Number(span.dataset.itemIndex), start, end];
}

function quoteFromSlices(layer, slices) {
    var parts = [];
    for (var i = 0; i < slices.length; i++) {
        var slice = slices[i];
        var span = layer.querySelector('span[data-item-index="' + slice[0] + '"]');
        if (!span) continue;
        var text = span.textContent || '';
        var end = slice[2] >= 0 ? slice[2] : text.length;
        var bit = text.slice(slice[1] || 0, end);
        if (!bit) continue;
        parts.push({
            text: bit,
            top: parseFloat(span.style.top) || 0,
            left: parseFloat(span.style.left) || 0,
            height: parseFloat(span.style.height) || parseFloat(span.style.fontSize) || 12
        });
    }
    parts.sort(function(a, b) {
        var dy = (a.top + a.height) - (b.top + b.height);
        if (Math.abs(dy) > Math.max(4, a.height * 0.45)) return a.top - b.top;
        return a.left - b.left;
    });
    var out = '';
    var prev = null;
    for (var p = 0; p < parts.length; p++) {
        var part = parts[p];
        if (!prev) {
            out = part.text;
            prev = part;
            continue;
        }
        var lineGap = Math.abs((part.top + part.height) - (prev.top + prev.height));
        var newLine = lineGap > Math.max(4, prev.height * 0.55);
        var last = prev.text.charAt(prev.text.length - 1);
        var first = part.text.charAt(0);
        if (newLine) out += '\n' + part.text;
        else if (/\s/.test(last) || /\s/.test(first) || last === '-' || last === '\u00AD') out += part.text;
        else out += ' ' + part.text;
        prev = part;
    }
    return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function selectedMarkPieces() {
    var sel = window.getSelection && window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    var range;
    try { range = sel.getRangeAt(0); } catch (e) { return null; }
    var layer = document.querySelector('#pdf-render-area .text-layer');
    if (!layer || !range.intersectsNode) return null;
    var spans = layer.querySelectorAll('span[data-item-index]');
    var indexes = [];
    for (var i = 0; i < spans.length; i++) {
        var hit = false;
        try { hit = range.intersectsNode(spans[i]); } catch (err) { hit = false; }
        if (!hit) continue;
        var slice = sliceOfSpan(range, spans[i]);
        if (slice) indexes.push(slice);
    }
    var quote = quoteFromSlices(layer, indexes);
    if (!quote) quote = String(sel.toString() || '').replace(/[ \t]+/g, ' ').trim();
    if (!quote || !indexes.length) return null;
    return { quote: quote, itemIndexes: indexes };
}

function paintPageMarks(pageNumber) {
    var layer = document.querySelector('#pdf-render-area .text-layer');
    if (!layer) return;
    var old = layer.querySelectorAll('.user-mark');
    for (var i = old.length - 1; i >= 0; i--) {
        if (old[i].parentNode) old[i].parentNode.removeChild(old[i]);
    }
    if (!cloudDocumentId) return;
    var pageMarks = marksForDoc(cloudDocumentId).filter(function(mark) {
        return mark.page === pageNumber && mark.itemIndexes && mark.itemIndexes.length;
    });
    pageMarks.sort(function(a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
    pageMarks.forEach(function(mark) {
        mark.itemIndexes.forEach(function(idx) {
            var slice = normalizeMarkSlice(idx);
            if (!slice) return;
            var span = layer.querySelector('span[data-item-index="' + slice[0] + '"]');
            if (!span) return;
            var text = span.textContent || '';
            var len = text.length;
            var start = slice[1] || 0;
            var end = slice[2] >= 0 ? slice[2] : len;
            if (end > len) end = len;
            if (start < 0) start = 0;
            if (end < start) end = start;
            var full = parseFloat(span.dataset.pdfWidth);
            if (!(full > 0)) full = parseFloat(span.style.width) || 0;
            var from = 0;
            var part = full;
            if (len > 0 && (start > 0 || end < len) && typeof speechSliceWeight === 'function') {
                var total = speechSliceWeight(text, 0, len);
                if (total > 0) {
                    from = speechSliceWeight(text, 0, start) / total * full;
                    part = speechSliceWeight(text, start, end) / total * full;
                }
            }
            if (!(part > 0.5)) return;
            var el = document.createElement('div');
            el.className = 'user-mark user-mark--' + mark.color;
            el.dataset.markId = mark.id;
            var origin = parseFloat(span.style.left) || 0;
            el.style.left = (origin + from) + 'px';
            el.style.top = span.style.top;
            el.style.width = part + 'px';
            el.style.height = span.style.height || span.style.fontSize;
            if (span.style.transform) el.style.transform = span.style.transform;
            var anchor = layer.querySelector('span[data-item-index]');
            if (anchor) layer.insertBefore(el, anchor);
            else layer.appendChild(el);
        });
    });
}

function copyMarkText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(text).catch(function() { return fallbackCopyMark(text); });
    }
    return fallbackCopyMark(text);
}

function fallbackCopyMark(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'readonly');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch (e) {}
    document.body.removeChild(ta);
    return Promise.resolve();
}

function showMarkPopoverFromSelection() {
    if (!document.body.classList.contains('mark-mode')) return;
    var piece = selectedMarkPieces();
    var pop = document.getElementById('mark-popover');
    if (!piece || !pop) {
        hideMarkPopover();
        return;
    }
    markPendingPiece = piece;
    var removeBtn = document.getElementById('mark-remove');
    var overlaps = false;
    if (cloudDocumentId) {
        var list = marksForDoc(cloudDocumentId);
        for (var i = 0; i < list.length; i++) {
            if (list[i].page !== pageNum) continue;
            for (var j = 0; j < piece.itemIndexes.length; j++) {
                for (var k = 0; k < list[i].itemIndexes.length; k++) {
                    if (slicesHit(piece.itemIndexes[j], list[i].itemIndexes[k])) overlaps = true;
                }
            }
        }
    }
    if (removeBtn) removeBtn.classList.toggle('hidden', !overlaps);
    pop.classList.remove('hidden');
    pop.setAttribute('aria-hidden', 'false');
    var sel = window.getSelection();
    var rect = null;
    try { rect = sel.getRangeAt(0).getBoundingClientRect(); } catch (e) { rect = null; }
    if (!rect) return;
    var width = pop.offsetWidth || 220;
    var height = pop.offsetHeight || 44;
    var left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    var top = rect.top - height - 8;
    if (top < 8) top = Math.min(window.innerHeight - height - 8, rect.bottom + 8);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
}

function saveMarkColor(color) {
    var piece = markPendingPiece || selectedMarkPieces();
    if (!piece) {
        showTtsToast('Selecione um trecho.');
        return;
    }
    if (!cloudDocumentId) {
        showTtsToast('Abra um livro da nuvem para a marca ficar na conta.');
        return;
    }
    var list = marksForDoc(cloudDocumentId).slice();
    var existing = null;
    for (var i = 0; i < list.length; i++) {
        if (list[i].page === pageNum && sameIndexes(list[i].itemIndexes, piece.itemIndexes)) existing = list[i];
    }
    var syncId = '';
    var ready = cloudReady();
    if (existing) {
        existing.color = color;
        setMarksForDoc(cloudDocumentId, list);
        syncId = existing.id;
        if (ready) markAwaitingSyncId = syncId;
        enqueueMark({ op: 'update', id: existing.id, documentId: cloudDocumentId, color: color });
    } else {
        var mark = {
            id: generateUUID(),
            documentId: cloudDocumentId,
            page: pageNum,
            color: color,
            quote: piece.quote.length > 2000 ? piece.quote.slice(0, 2000) : piece.quote,
            itemIndexes: piece.itemIndexes,
            createdAt: new Date().toISOString()
        };
        list.push(mark);
        setMarksForDoc(cloudDocumentId, list);
        syncId = mark.id;
        if (ready) markAwaitingSyncId = syncId;
        enqueueMark({ op: 'insert', id: mark.id, documentId: cloudDocumentId, mark: mark });
    }
    paintPageMarks(pageNum);
    hideMarkPopover();
    exitSelectionOnly();
    if (!ready) showTtsToast('Marca guardada neste aparelho. Sobe para a conta quando a rede voltar.');
}

function exitSelectionOnly() {
    var sel = window.getSelection && window.getSelection();
    if (sel && sel.removeAllRanges) {
        try { sel.removeAllRanges(); } catch (e) {}
    }
}

function removeMarksInSelection() {
    var piece = markPendingPiece || selectedMarkPieces();
    if (!piece || !cloudDocumentId) return;
    var list = marksForDoc(cloudDocumentId);
    var keep = [];
    var removed = 0;
    for (var i = 0; i < list.length; i++) {
        var mark = list[i];
        var hit = mark.page === pageNum;
        if (hit) {
            hit = false;
            for (var j = 0; j < piece.itemIndexes.length; j++) {
                for (var k = 0; k < mark.itemIndexes.length; k++) {
                    if (slicesHit(piece.itemIndexes[j], mark.itemIndexes[k])) hit = true;
                }
            }
        }
        if (!hit) keep.push(mark);
        else {
            removed++;
            enqueueMark({ op: 'delete', id: mark.id, documentId: cloudDocumentId });
        }
    }
    if (!removed) return;
    setMarksForDoc(cloudDocumentId, keep);
    paintPageMarks(pageNum);
    hideMarkPopover();
    exitSelectionOnly();
    showTtsToast(removed > 1 ? 'Marcas removidas' : 'Marca removida');
}

function toggleMarkMode() {
    if (!pdfDoc) return;
    var on = !document.body.classList.contains('mark-mode');
    document.body.classList.toggle('mark-mode', on);
    var btn = document.getElementById('btn-mark-text');
    if (btn) {
        btn.classList.toggle('is-on', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (!on) {
        hideMarkPopover();
        exitSelectionOnly();
        return;
    }
    if (!markModeHintShown) {
        markModeHintShown = true;
        showTtsToast('Arraste para selecionar. Toque de novo em Marcar para rolar a página.');
    }
}

function wireMarkUi() {
    var btn = document.getElementById('btn-mark-text');
    if (btn) btn.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        toggleMarkMode();
    });
    var pop = document.getElementById('mark-popover');
    if (pop) {
        pop.addEventListener('mousedown', function(e) { e.preventDefault(); });
    }
    var copyBtn = document.getElementById('mark-copy');
    if (copyBtn) copyBtn.addEventListener('click', function() {
        var piece = markPendingPiece || selectedMarkPieces();
        if (!piece) return;
        copyMarkText(piece.quote).then(function() {
            showTtsToast('Trecho copiado');
            hideMarkPopover();
        });
    });
    var colors = document.querySelectorAll('#mark-popover .mark-color');
    for (var i = 0; i < colors.length; i++) {
        colors[i].addEventListener('click', function() {
            saveMarkColor(this.getAttribute('data-color'));
        });
    }
    var removeBtn = document.getElementById('mark-remove');
    if (removeBtn) removeBtn.addEventListener('click', removeMarksInSelection);
    document.addEventListener('pointerup', function(e) {
        if (!document.body.classList.contains('mark-mode')) return;
        if (e.target && e.target.closest && e.target.closest('#mark-popover, #btn-mark-text')) return;
        setTimeout(function() {
            var piece = selectedMarkPieces();
            if (piece) {
                showMarkPopoverFromSelection();
                return;
            }
            var layer = document.querySelector('#pdf-render-area .text-layer');
            var spans = layer ? layer.querySelectorAll('span[data-item-index]') : null;
            if (layer && (!spans || !spans.length) && !markNoTextHintShown) {
                markNoTextHintShown = true;
                showTtsToast('Esta página não tem texto para copiar.');
            }
        }, 40);
    });
    window.addEventListener('online', function() {
        flushMarkQueue();
        refreshVisibleMarks();
    });
    document.addEventListener('visibilitychange', refreshVisibleMarks);
}

wireMarkUi();

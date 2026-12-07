/* ═══════════════════════════════════════════════════════════════
   ReadEdy · offline/library
   Botão "Usar offline" e abertura da cópia local.
   Com internet, abrir livro continua na função que já existia.
   ══════════════════════════════════════════════════════════════ */

function offlineBytesOf(buf) {
    if (!buf) return null;
    if (buf instanceof ArrayBuffer) return buf;
    if (buf.buffer && buf.byteLength != null) {
        return buf.buffer.slice(buf.byteOffset || 0, (buf.byteOffset || 0) + buf.byteLength);
    }
    return null;
}

function offlineSaveRow(row, btn) {
    if (!row || !row.id) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        showNotification('Ligue a internet para salvar o livro no aparelho.', true);
        return;
    }
    if (!row.storage_path) {
        showNotification('Este livro não está na nuvem.', true);
        return;
    }
    if (typeof requirePaidAccess === 'function' && !requirePaidAccess()) return;
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Salvando…';
    }
    setAppLoading(true, 'Salvando para usar offline…', 'pdf');
    downloadPdfFromStoragePath(row.storage_path).then(function(buf) {
        var bytes = offlineBytesOf(buf);
        if (!bytes || !bytes.byteLength) throw new Error('Arquivo PDF vazio');
        var stamp = new Date().toISOString();
        return offlinePdfPut({
            id: row.id,
            title: row.title || 'PDF',
            last_page: row.last_page || 1,
            num_pages: row.num_pages || null,
            saved_at: stamp,
            bytes: new Blob([bytes], { type: 'application/pdf' })
        });
    }).then(function() {
        if (navigator.storage && navigator.storage.persist) {
            navigator.storage.persist().catch(function() {});
        }
        if (btn) offlineMarkButton(btn, true);
        showNotification('Salvo neste aparelho. Dá para ler sem internet.', false);
    }).catch(function(err) {
        if (btn) offlineMarkButton(btn, false);
        var msg = String((err && err.message) || err || 'Erro ao salvar');
        showNotification('Não salvou offline: ' + msg.slice(0, 120), true);
    }).then(function() {
        if (btn) btn.disabled = false;
        setAppLoading(false);
    });
}

function offlineMarkButton(btn, saved) {
    if (!btn) return;
    btn.classList.toggle('is-saved', !!saved);
    btn.setAttribute('data-state', saved ? 'saved' : 'empty');
    btn.textContent = saved ? 'Salvo' : 'Usar offline';
    btn.title = saved ? 'Cópia neste aparelho. Toque para tirar.' : 'Guardar este PDF neste aparelho';
}

function offlineAttachButton(item, row, saved) {
    if (!item || !row || !row.id) return;
    if (item.querySelector('.home-library-offline')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'home-library-offline';
    offlineMarkButton(btn, saved);
    btn.addEventListener('click', function(e) {
        e.preventDefault();
        e.stopPropagation();
        if (btn.getAttribute('data-state') === 'saved') {
            if (!window.confirm('Tirar este livro do aparelho? Ele continua na nuvem.')) return;
            btn.disabled = true;
            offlinePdfRemove(row.id).then(function() {
                offlineMarkButton(btn, false);
                showNotification('Cópia local removida.', false);
            }).catch(function() {
                showNotification('Não removeu a cópia local.', true);
            }).then(function() { btn.disabled = false; });
            return;
        }
        offlineSaveRow(row, btn);
    });
    var openBtn = item.querySelector('.home-library-open');
    if (openBtn) item.insertBefore(btn, openBtn);
    else item.appendChild(btn);
}

function offlineDecorateLibrary(rows) {
    var list = document.getElementById('home-library-list');
    if (!list || typeof offlinePdfHas !== 'function') return;
    var viewRows = typeof filterRowsForLibraryView === 'function'
        ? filterRowsForLibraryView(rows || [])
        : (rows || []);
    var filtered = typeof filterRowsBySearch === 'function'
        ? filterRowsBySearch(viewRows)
        : viewRows;
    var items = list.querySelectorAll('.home-library-item');
    if (!items.length || !filtered.length) return;
    var stamp = String(Date.now()) + ':' + filtered.length;
    list.setAttribute('data-offline-stamp', stamp);
    var pending = [];
    for (var i = 0; i < items.length && i < filtered.length; i++) {
        pending.push(offlinePdfHas(filtered[i].id).catch(function() { return false; }));
    }
    Promise.all(pending).then(function(flags) {
        if (list.getAttribute('data-offline-stamp') !== stamp) return;
        var again = list.querySelectorAll('.home-library-item');
        for (var j = 0; j < again.length && j < filtered.length; j++) {
            offlineAttachButton(again[j], filtered[j], !!flags[j]);
        }
    });
}

function offlineShowLibrary() {
    if (typeof offlinePdfList !== 'function') return Promise.resolve();
    return offlinePdfList().then(function(rows) {
        if (typeof renderCloudLibraryList === 'function') renderCloudLibraryList(rows);
        else if (typeof renderHomeFromCloudLibrary === 'function') renderHomeFromCloudLibrary(rows);
    }).catch(function(err) {
        console.warn('offlineShowLibrary', err);
    });
}

function openOfflineDocument(id, opts) {
    opts = opts || {};
    if (typeof requirePaidAccess === 'function' && !requirePaidAccess()) return Promise.resolve();
    return offlinePdfGet(id).then(function(rec) {
        if (!rec || !rec.bytes) {
            if (!opts.silent) showNotification('Este livro não está salvo neste aparelho.', true);
            return;
        }
        var bytes = offlineBytesOf(rec.bytes) || rec.bytes;
        var gen = ++cloudLoadGen;
        lastOpenedFileName = rec.title || 'documento.pdf';
        currentBookTitle = lastOpenedFileName;
        var page = opts.jumpPage || rec.last_page || 1;
        return loadPdfFromArrayBuffer(bytes, {
            documentId: rec.id,
            initialPage: page,
            startInHome: !!opts.keepHome
        }, gen).then(function() {
            if (opts.autoPlay && typeof startTtsWhenReady === 'function') startTtsWhenReady(0);
        });
    }).catch(function(err) {
        if (!opts.silent) {
            var msg = String((err && err.message) || err || 'Erro ao abrir');
            showNotification('Não abriu offline: ' + msg.slice(0, 120), true);
        }
    });
}

(function wireOfflineLibrary() {
    if (typeof renderHomeLibraryList === 'function') {
        var origRender = renderHomeLibraryList;
        renderHomeLibraryList = function(rows) {
            origRender(rows);
            offlineDecorateLibrary(rows);
        };
    }

    if (typeof openCloudDocumentById === 'function') {
        var origOpen = openCloudDocumentById;
        openCloudDocumentById = function(id, opts) {
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                return openOfflineDocument(id, opts);
            }
            return origOpen(id, opts);
        };
    }

    if (typeof refreshCloudLibrary === 'function') {
        var origRefresh = refreshCloudLibrary;
        refreshCloudLibrary = function() {
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                return offlineShowLibrary();
            }
            return origRefresh();
        };
    }

    if (typeof tryResumeLastCloudDocument === 'function') {
        var origResume = tryResumeLastCloudDocument;
        tryResumeLastCloudDocument = function() {
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                var id = safeStorage.getItem(LS_LAST_CLOUD_DOC);
                if (!id) return Promise.resolve();
                return openOfflineDocument(id, { keepHome: true, silent: true });
            }
            return origResume();
        };
    }

    if (typeof scheduleCloudProgress === 'function') {
        var origProgress = scheduleCloudProgress;
        scheduleCloudProgress = function() {
            origProgress();
            if (typeof navigator !== 'undefined' && navigator.onLine === false && cloudDocumentId && pdfDoc) {
                offlineRememberPage(cloudDocumentId, pageNum, pdfDoc.numPages);
            }
        };
    }
})();

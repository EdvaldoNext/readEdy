/* ═══════════════════════════════════════════════════════════════
   ReadEdy · offline/store
   Cópia local dos PDFs (IndexedDB) e a página em que a leitura parou.
   Não fala com a nuvem. Quem baixa o arquivo é offline/library.js.
   ══════════════════════════════════════════════════════════════ */

var OFFLINE_DB_NAME = 'readedy-offline';
var OFFLINE_DB_STORE = 'pdfs';
var OFFLINE_PAGE_KEY = 'readedy-offline-pages';

function offlineOpenDb() {
    return new Promise(function(resolve, reject) {
        if (!window.indexedDB) {
            reject(new Error('Este navegador não guarda arquivos offline'));
            return;
        }
        var req = indexedDB.open(OFFLINE_DB_NAME, 1);
        req.onupgradeneeded = function() {
            var db = req.result;
            if (!db.objectStoreNames.contains(OFFLINE_DB_STORE)) {
                db.createObjectStore(OFFLINE_DB_STORE, { keyPath: 'id' });
            }
        };
        req.onsuccess = function() { resolve(req.result); };
        req.onerror = function() { reject(req.error || new Error('Não abriu o armazenamento offline')); };
    });
}

function offlineReadPages() {
    try {
        var raw = safeStorage.getItem(OFFLINE_PAGE_KEY);
        var map = raw ? JSON.parse(raw) : {};
        return map && typeof map === 'object' ? map : {};
    } catch (e) {
        return {};
    }
}

function offlineWritePages(map) {
    try { safeStorage.setItem(OFFLINE_PAGE_KEY, JSON.stringify(map || {})); } catch (e) {}
}

function offlineRememberPage(id, lastPage, numPages) {
    if (!id) return;
    var map = offlineReadPages();
    map[id] = {
        last_page: lastPage || 1,
        num_pages: numPages || null
    };
    offlineWritePages(map);
}

function offlinePageOf(id) {
    if (!id) return null;
    return offlineReadPages()[id] || null;
}

function offlineApplyPage(row) {
    if (!row) return row;
    var saved = offlinePageOf(row.id);
    if (!saved) return row;
    if (saved.last_page) row.last_page = saved.last_page;
    if (saved.num_pages) row.num_pages = saved.num_pages;
    return row;
}

function offlinePdfPut(record) {
    return offlineOpenDb().then(function(db) {
        return new Promise(function(resolve, reject) {
            var tx = db.transaction(OFFLINE_DB_STORE, 'readwrite');
            tx.oncomplete = function() { resolve(record); };
            tx.onerror = function() { reject(tx.error || new Error('Não salvou o PDF offline')); };
            tx.objectStore(OFFLINE_DB_STORE).put(record);
        });
    });
}

function offlinePdfGet(id) {
    if (!id) return Promise.resolve(null);
        return offlineOpenDb().then(function(db) {
        return new Promise(function(resolve, reject) {
            var tx = db.transaction(OFFLINE_DB_STORE, 'readonly');
            var req = tx.objectStore(OFFLINE_DB_STORE).get(id);
            req.onsuccess = function() { resolve(req.result || null); };
            req.onerror = function() { reject(req.error || new Error('Não leu o PDF offline')); };
        });
    }).then(function(rec) {
        if (!rec) return null;
        offlineApplyPage(rec);
        if (!rec.bytes || rec.bytes instanceof ArrayBuffer) return rec;
        return _blobToArrayBuffer(rec.bytes).then(function(buf) {
            rec.bytes = buf;
            return rec;
        });
    });
}

function offlinePdfRemove(id) {
    if (!id) return Promise.resolve();
    var map = offlineReadPages();
    if (map[id]) {
        delete map[id];
        offlineWritePages(map);
    }
    return offlineOpenDb().then(function(db) {
        return new Promise(function(resolve, reject) {
            var tx = db.transaction(OFFLINE_DB_STORE, 'readwrite');
            tx.oncomplete = function() { resolve(); };
            tx.onerror = function() { reject(tx.error || new Error('Não removeu o PDF offline')); };
            tx.objectStore(OFFLINE_DB_STORE).delete(id);
        });
    });
}

function offlinePdfList() {
    return offlineOpenDb().then(function(db) {
        return new Promise(function(resolve, reject) {
            var tx = db.transaction(OFFLINE_DB_STORE, 'readonly');
            var out = [];
            var req = tx.objectStore(OFFLINE_DB_STORE).openCursor();
            req.onsuccess = function() {
                var cursor = req.result;
                if (!cursor) { resolve(out); return; }
                var v = cursor.value || {};
                out.push(offlineApplyPage({
                    id: v.id,
                    title: v.title || 'PDF',
                    last_page: v.last_page || 1,
                    num_pages: v.num_pages || null,
                    updated_at: v.saved_at || null,
                    offline: true
                }));
                cursor.continue();
            };
            req.onerror = function() { reject(req.error || new Error('Não listou os PDFs offline')); };
        });
    });
}

function offlinePdfHas(id) {
    if (!id) return Promise.resolve(false);
    return offlineOpenDb().then(function(db) {
        return new Promise(function(resolve, reject) {
            var tx = db.transaction(OFFLINE_DB_STORE, 'readonly');
            var req = tx.objectStore(OFFLINE_DB_STORE).getKey(id);
            req.onsuccess = function() { resolve(req.result != null); };
            req.onerror = function() { reject(req.error); };
        });
    });
}

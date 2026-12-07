/* ═══════════════════════════════════════════════════════════════
   ReadEdy · ui/layout
   Layout (paisagem virtual), zoom do PDF e visibilidade dos botões de layout.
   (script clássico: compartilha o escopo global com os demais módulos;
    a ordem de carregamento está em index.html)
   ══════════════════════════════════════════════════════════════ */

var readeraResizeTimer = null;

function updateLayoutToggleVisible() {
    applyShellState();
}

/* true enquanto o app entrou em tela cheia para travar a orientação em paisagem */
var landscapeLockActive = false;

function isTouchDevice() {
    return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
}

function isFullscreenNow() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
}

function requestAppFullscreen() {
    var el = document.documentElement;
    try {
        if (el.requestFullscreen) return Promise.resolve(el.requestFullscreen({ navigationUI: 'hide' }));
        if (el.webkitRequestFullscreen) {
            el.webkitRequestFullscreen();
            return Promise.resolve();
        }
    } catch (e) {
        return Promise.reject(e);
    }
    return Promise.reject(new Error('fullscreen indisponível'));
}

function exitAppFullscreen() {
    try {
        if (!isFullscreenNow()) return;
        if (document.exitFullscreen) document.exitFullscreen().catch(function() {});
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch (e) {}
}

/* Gira a tela sozinho (Android/Chrome). O navegador só permite travar em tela cheia;
   iPhone não suporta — devolve false e o modo largo continua como antes. */
function lockLandscapeOrientation() {
    var so = window.screen && window.screen.orientation;
    if (!isTouchDevice() || !so || typeof so.lock !== 'function') return Promise.resolve(false);
    var enteredFs = !isFullscreenNow();
    return requestAppFullscreen().then(function() {
        return so.lock('landscape');
    }).then(function() {
        landscapeLockActive = true;
        return true;
    }).catch(function() {
        if (enteredFs) exitAppFullscreen();
        return false;
    });
}

function unlockLandscapeOrientation() {
    if (!landscapeLockActive) return;
    landscapeLockActive = false;
    try {
        if (window.screen && window.screen.orientation && window.screen.orientation.unlock) {
            window.screen.orientation.unlock();
        }
    } catch (e) {}
    exitAppFullscreen();
}

function isPortraitNow() {
    var w = window.innerWidth || 0;
    var h = window.innerHeight || 0;
    return h > w;
}

/* Modo leitura larga: PDF usa o lado longo do ecrã, texto permanece horizontal */
function toggleVirtualLandscape() {
    var appContainer = document.getElementById('app-container');
    var btnLayout = document.getElementById('btn-toggle-layout');
    if (!appContainer) return;

    var ativar = !appContainer.classList.contains('forced-landscape');
    if (ativar) {
        lockLandscapeOrientation().then(function(locked) {
            if (locked) {
                schedulePdfRelayout();
                setTimeout(schedulePdfRelayout, 500);
            } else if (isTouchDevice() && isPortraitNow()) {
                showTtsToast('Gire o celular para ler em paisagem.');
            }
        });
    } else {
        unlockLandscapeOrientation();
    }
    if (ativar) {
        appContainer.classList.add('forced-landscape');
        if (btnLayout) {
            btnLayout.textContent = '↩';
            btnLayout.title = 'Voltar ao tamanho normal da página';
            btnLayout.setAttribute('aria-label', 'Voltar ao tamanho normal');
        }
    } else {
        appContainer.classList.remove('forced-landscape');
        if (btnLayout) {
            btnLayout.textContent = '↔';
            btnLayout.title = 'Modo leitura larga (página em tela cheia)';
            btnLayout.setAttribute('aria-label', 'Modo leitura larga');
        }
    }

    if (typeof renderPage !== 'function' || !pdfDoc) return;

    function relayoutPdf() {
        renderPage(currentPageNum, isReading);
    }

    if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(function() {
            requestAnimationFrame(function() {
                setTimeout(relayoutPdf, 50);
                setTimeout(relayoutPdf, 250);
            });
        });
    } else {
        setTimeout(relayoutPdf, 100);
        setTimeout(relayoutPdf, 350);
    }
}

/* Saiu da tela cheia pelo botão voltar do celular: a trava de rotação cai junto,
   então desligar também o modo largo para a interface não ficar dessincronizada. */
function onLandscapeFullscreenChange() {
    if (!landscapeLockActive || isFullscreenNow()) return;
    landscapeLockActive = false;
    var appContainer = document.getElementById('app-container');
    if (appContainer && appContainer.classList.contains('forced-landscape')) toggleVirtualLandscape();
}
document.addEventListener('fullscreenchange', onLandscapeFullscreenChange);
document.addEventListener('webkitfullscreenchange', onLandscapeFullscreenChange);

var btnToggleLayout = document.getElementById('btn-toggle-layout');

function applyPdfZoom(delta) {
    var next = Math.round((pdfZoom + delta) * 10) / 10;
    next = Math.max(PDF_ZOOM_MIN, Math.min(PDF_ZOOM_MAX, next));
    if (next === pdfZoom) return;
    var viewer = document.getElementById('viewer-container');
    if (viewer && viewer.scrollHeight > 0) {
        pdfZoomScrollAnchor = {
            page: pageNum,
            until: Date.now() + 1500,
            x: viewer.scrollWidth > viewer.clientWidth ? (viewer.scrollLeft + viewer.clientWidth / 2) / viewer.scrollWidth : -1,
            y: viewer.scrollTop / viewer.scrollHeight
        };
    }
    pdfZoom = next;
    safeStorage.setItem(LS_PDF_ZOOM, String(pdfZoom));
    var btnOut = document.getElementById('btn-zoom-out');
    var btnIn  = document.getElementById('btn-zoom-in');
    if (btnOut) btnOut.disabled = pdfZoom <= PDF_ZOOM_MIN;
    if (btnIn)  btnIn.disabled  = pdfZoom >= PDF_ZOOM_MAX;
    schedulePdfRelayout();
}

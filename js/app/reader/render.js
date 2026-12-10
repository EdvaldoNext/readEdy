/* ═══════════════════════════════════════════════════════════════
   ReadEdy · reader/render
   Renderização das páginas, ajuste de largura, salto de página e navegação.
   (script clássico: compartilha o escopo global com os demais módulos;
    a ordem de carregamento está em index.html)
   ══════════════════════════════════════════════════════════════ */

/* Largura útil do PDF: em paisagem virtual usa o lado longo do ecrã (não clientWidth pré-giro) */
function isMobileViewport() {
    var w = window.visualViewport ? window.visualViewport.width
        : (typeof window.innerWidth === 'number' ? window.innerWidth : 0);
    return w > 0 && w <= 768;
}

function isMobileFullBleedPdf() {
    if (!isMobileViewport() || !document.body.classList.contains('pdf-is-open')) return false;
    return document.body.classList.contains('reading-mode')
        || document.body.classList.contains('ui-chrome-hidden');
}

function schedulePdfRelayout() {
    if (!pdfDoc || typeof renderPage !== 'function') return;
    setTimeout(function() {
        if (!isRendering) renderPage(pageNum, isReading);
    }, 50);
    setTimeout(function() {
        if (!isRendering) renderPage(pageNum, isReading);
    }, 280);
}

function getPdfFitMaxWidth(viewer) {
    var appEl = document.getElementById('app-container');
    if (appEl && appEl.classList.contains('forced-landscape')) {
        var iw = typeof window.innerWidth === 'number' ? window.innerWidth : 0;
        var ih = typeof window.innerHeight === 'number' ? window.innerHeight : 0;
        if (window.visualViewport) {
            iw = window.visualViewport.width || iw;
            ih = window.visualViewport.height || ih;
        }
        var longEdge = Math.max(iw, ih);
        return Math.max(280, longEdge - 8);
    }
    /* Mobile imersivo: largura total da viewport (zoom aplicado via CSS transform). */
    if (isMobileFullBleedPdf()) {
        var vv = window.visualViewport;
        var fullW = vv ? vv.width : (typeof window.innerWidth === 'number' ? window.innerWidth : 0);
        return Math.max(280, Math.floor(fullW));
    }
    var rect = viewer.getBoundingClientRect();
    var innerW = typeof window.innerWidth === 'number' ? window.innerWidth : rect.width;
    var useW = viewer.clientWidth > 80 ? viewer.clientWidth : Math.max(Math.floor(rect.width), Math.floor(innerW * 0.96));
    return Math.max(280, Math.min(useW, innerW) - 32);
}

/* Zoom só existe no mobile imersivo (onde os botões A− A+ aparecem). */
function isPdfZoomActive() {
    return pdfZoom > PDF_ZOOM_MIN && isMobileFullBleedPdf();
}

/* Retângulo com conteúdo (texto, tabelas, imagens) numa miniatura renderizada. */
function scanPdfContentBox(ctx, w, h) {
    var data;
    try { data = ctx.getImageData(0, 0, w, h).data; } catch (e) { return null; }
    var minX = w, minY = h, maxX = -1, maxY = -1;
    for (var y = 0; y < h; y++) {
        var row = y * w * 4;
        for (var x = 0; x < w; x++) {
            var i = row + x * 4;
            if (data[i + 3] < 16) continue;
            if (data[i] < 230 || data[i + 1] < 230 || data[i + 2] < 230) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            }
        }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/* Área útil da página em coordenadas de escala 1 (sem as margens brancas).
   Em falha ou página vazia devolve a página inteira. */
function getPdfContentBox(page, num) {
    if (pdfContentBoxCache.doc !== pdfDoc) pdfContentBoxCache = { doc: pdfDoc, boxes: {} };
    var cached = pdfContentBoxCache.boxes[num];
    if (cached) return Promise.resolve(cached);
    var vp1 = page.getViewport({ scale: 1 });
    var full = { x: 0, y: 0, w: vp1.width, h: vp1.height };
    var s = 240 / vp1.width;
    var vp = page.getViewport({ scale: s });
    var canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    var ctx = canvas.getContext('2d');
    if (!ctx) return Promise.resolve(full);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    var docAtStart = pdfDoc;
    return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function() {
        var px = scanPdfContentBox(ctx, canvas.width, canvas.height);
        var box = full;
        if (px) {
            var pad = vp1.width * 0.02;
            var x0 = Math.max(0, (px.x - 1) / s - pad);
            var y0 = Math.max(0, (px.y - 1) / s - pad);
            var x1 = Math.min(vp1.width, (px.x + px.w + 1) / s + pad);
            var y1 = Math.min(vp1.height, (px.y + px.h + 1) / s + pad);
            box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
        }
        if (pdfContentBoxCache.doc === docAtStart) pdfContentBoxCache.boxes[num] = box;
        return box;
    }).catch(function() {
        return full;
    });
}

/* Após redesenhar: manter o ponto de leitura se foi só o zoom que mudou. */
function restorePdfScroll(viewer, num) {
    var a = pdfZoomScrollAnchor;
    if (a && a.page === num && Date.now() < a.until) {
        viewer.scrollTop = a.y * viewer.scrollHeight;
        if (a.x >= 0) viewer.scrollLeft = a.x * viewer.scrollWidth - viewer.clientWidth / 2;
        else viewer.scrollLeft = 0;
        return;
    }
    pdfZoomScrollAnchor = null;
    viewer.scrollTop = 0;
    viewer.scrollLeft = 0;
}

function renderPage(num, skipStopTts) {
    if (!pdfjsLib || !pdfDoc) return Promise.resolve();
    if (isReading && !skipStopTts) stopTTS();
    var myRender = ++renderGen;
    isRendering = true;
    /* Watchdog para TVs/dispositivos lentos: se o render travar por mais de 12 s,
       força o reset e executa qualquer salto pendente para não deixar o app preso. */
    if (_renderingWatchdog) clearTimeout(_renderingWatchdog);
    _renderingWatchdog = setTimeout(function() {
        _renderingWatchdog = null;
        if (!isRendering) return;
        isRendering = false;
        var jump = _pendingPageJump;
        _pendingPageJump = null;
        if (jump !== null) setTimeout(function() { goToPage(jump); }, 50);
    }, 12000);
    ttsPageCache = { pageNum: null, text: '', ranges: [] };
    if (ttsAudioCache.pageNum !== num) {
        ttsAudioCache = { pageNum: null, url: null, ready: false, error: false, key: null };
    }
    ['btn-tts', 'btn-tts-float'].forEach(function(id) {
        var b = document.getElementById(id);
        if (b) b.disabled = true;
    });
    clearPdfHighlight();
    ttsCharRanges = [];
    pdfTextLayerSpans = null;

    return pdfDoc.getPage(num).then(function(page) {
        if (myRender !== renderGen) return null;
        if (!isPdfZoomActive()) return { page: page, box: null };
        return getPdfContentBox(page, num).then(function(box) {
            return { page: page, box: box };
        });
    }).then(function(res) {
        if (!res || myRender !== renderGen) return Promise.resolve();
        var page = res.page;
        var box = res.box;
        var viewer = document.getElementById('viewer-container');
        var maxW = getPdfFitMaxWidth(viewer);
        var vp1 = page.getViewport({ scale: 1 });
        var fit = maxW / vp1.width;
        var viewport, drawW, drawH, k;
        if (box) {
            /* 1º passo do A+ encaixa só o conteúdo na largura (sem cortar);
               os passos seguintes ampliam a partir daí, com rolagem lateral. */
            var contentFit = maxW / box.w;
            var zScale = Math.max(fit * pdfZoom, contentFit * (1 + pdfZoom - PDF_ZOOM_MIN - PDF_ZOOM_STEP));
            var renderScale = zScale;
            var px = box.w * box.h * renderScale * renderScale;
            if (px > PDF_MAX_CANVAS_PIXELS) renderScale *= Math.sqrt(PDF_MAX_CANVAS_PIXELS / px);
            viewport = page.getViewport({
                scale: renderScale,
                offsetX: -box.x * renderScale,
                offsetY: -box.y * renderScale
            });
            drawW = Math.ceil(box.w * renderScale);
            drawH = Math.ceil(box.h * renderScale);
            k = zScale / renderScale;
        } else {
            var sharpen = window.devicePixelRatio > 1 ? 1.22 : 1;
            var scale = fit * sharpen;
            viewport = page.getViewport({ scale: scale });
            if (viewport.width > maxW + 0.5) {
                scale = fit;
                viewport = page.getViewport({ scale: scale });
            }
            drawW = viewport.width;
            drawH = viewport.height;
            k = Math.min(1, maxW / viewport.width);
        }

        var renderArea = document.getElementById('pdf-render-area');
        renderArea.innerHTML = '';
        ttsPdfHighlightLast = { start: -1, end: -1 };
        renderArea.style.transform = '';
        renderArea.style.transformOrigin = '';
        if (box) document.body.classList.add('pdf-zoomed');
        else document.body.classList.remove('pdf-zoomed');

        var wrap = document.createElement('div');
        wrap.className = 'pdf-page-wrap';
        var inner = document.createElement('div');
        inner.className = 'pdf-page-inner';
        inner.style.position = 'relative';
        inner.style.width = drawW + 'px';
        inner.style.height = drawH + 'px';

        var canvas = document.createElement('canvas');
        var context = canvas.getContext('2d');
        canvas.height = drawH;
        canvas.width = drawW;

        var textLayer = document.createElement('div');
        textLayer.className = 'text-layer';
        textLayer.setAttribute('aria-hidden', 'true');
        textLayer.style.width = drawW + 'px';
        textLayer.style.height = drawH + 'px';

        inner.appendChild(canvas);
        inner.appendChild(textLayer);
        wrap.appendChild(inner);
        renderArea.appendChild(wrap);

        if (box) {
            /* O CSS imersivo força largura 100% com !important; inline !important vence. */
            wrap.style.setProperty('width', (drawW * k) + 'px', 'important');
            wrap.style.setProperty('max-width', 'none', 'important');
        } else {
            wrap.style.width = (drawW * k) + 'px';
        }
        wrap.style.height = (drawH * k) + 'px';
        inner.style.transform = 'scale(' + k + ')';
        inner.style.transformOrigin = 'top left';

        return page.render({ canvasContext: context, viewport: viewport }).promise.then(function() {
            if (myRender !== renderGen) return Promise.resolve();
            return page.getTextContent();
        }).then(function(textContent) {
            if (myRender !== renderGen) return Promise.resolve();
            pdfTextLayerSpans = buildPdfTextLayer(viewport, textContent, textLayer);
            if (typeof hideMarkPopover === 'function') hideMarkPopover();
            if (typeof paintPageMarks === 'function') paintPageMarks(num);
            var ttsBuilt = buildTtsTextAndRanges(textContent.items || []);
            var readable = isSpeechReadable(ttsBuilt.text);
            if (readable) {
                ttsPageCache = { pageNum: num, text: ttsBuilt.text, ranges: ttsBuilt.ranges };
            } else if (!(ttsPageCache.pageNum === num && (ttsPageCache.text || '').trim())) {
                /* Não guardar o lixo da fonte simbólica — a leitura usa OCR. */
                ttsPageCache = { pageNum: num, text: '', ranges: [] };
            }
            /* O início do render zera ttsCharRanges; na leitura contínua o áudio da página nova já
               começou antes do render terminar — restaurar as faixas para a tarja continuar. */
            if (pageNum === num && (isReading || document.body.classList.contains('tts-paused')) && ttsPageCache.pageNum === num) {
                ttsCharRanges = ttsPageCache.ranges || [];
                if (!fullPageText) fullPageText = ttsPageCache.text || '';
                ttsLastFullTextLen = fullPageText.length;
                ttsPdfHighlightLast = { start: -1, end: -1 };
            }
            updateTtsSeekButtonsVisible();

            document.getElementById('page-info').textContent = num + ' / ' + pdfDoc.numPages;
            /* A Home partilha o scroller: só reposicionar no leitor */
            if (!homeView) restorePdfScroll(viewer, num);
            scheduleCloudProgress();
            updateTtsButtonLabel();
            syncPageJumpInput(true);
            refreshHomeHero();

            if (readable && ttsBuilt.text && ttsBuilt.text.trim()) {
                preFetchTtsAudio(num, ttsBuilt.text);
            }
            var contPrefetch = document.getElementById('continuous-read');
            if (contPrefetch && contPrefetch.checked && num < pdfDoc.numPages) {
                prefetchNextPageForContinuous(num);
            }
        });
    }).catch(function(err) {
        if (myRender === renderGen) {
            showNotification('Erro ao renderizar página: ' + (err && err.message || String(err)));
        }
    }).then(function() {
        if (myRender !== renderGen) return;
        if (_renderingWatchdog) { clearTimeout(_renderingWatchdog); _renderingWatchdog = null; }
        isRendering = false;
        ['btn-tts', 'btn-tts-float'].forEach(function(id) {
            var b = document.getElementById(id);
            if (b) b.disabled = false;
        });
        updateLayoutToggleVisible();
        if (window._refreshReaderScrollNav) {
            setTimeout(window._refreshReaderScrollNav, 50);
        }
        /* Executa salto de página enfileirado (ex.: clique em "Ir" durante renderização na TV). */
        var jump = _pendingPageJump;
        _pendingPageJump = null;
        if (jump !== null) setTimeout(function() { goToPage(jump); }, 50);
    });
}

function capturePageJumpDraft(el) {
    if (!el) return;
    var v = String(el.value || '').replace(/\D/g, '');
    if (v !== el.value) el.value = v;
    _pageJumpDraft = v;
}

function readPageJumpValue(el) {
    if (!el) return '';
    capturePageJumpDraft(el);
    return String(_pageJumpDraft || el.value || '').trim();
}

function syncPageJumpInput(force) {
    const el = document.getElementById('page-jump-input');
    if (!el || !pdfDoc) return;
    /* Não apagar o que o utilizador está a digitar (teclado virtual da TV). */
    if (!force && (_pageJumpInputFocused || _pageJumpDraft !== '')) return;
    _pageJumpDraft = '';
    el.value = String(pageNum);
}

function goToPage(target) {
    if (!pdfDoc) return;
    const n = Math.floor(Number(target));
    if (!Number.isFinite(n)) {
        showTtsToast('Digite um número de página válido.');
        return;
    }
    if (n < 1 || n > pdfDoc.numPages) {
        showTtsToast('Fora do intervalo: 1 a ' + pdfDoc.numPages + ' páginas.');
        return;
    }
    /* Se a renderização ainda está em curso (TVs lentas), enfileira o salto
       em vez de descartar silenciosamente — o salto será executado ao final do render atual. */
    if (isRendering) {
        _pendingPageJump = n;
        showTtsToast('Aguardando renderização…');
        return;
    }
    if (n === pageNum) return;
    _pendingPageJump = null;
    _pageJumpDraft = '';
    resetTtsBookmark();
    pageNum = n;
    currentPageNum = pageNum;
    renderPage(pageNum);
}

function goToPageFromInput() {
    const el = document.getElementById('page-jump-input');
    if (!el || !pdfDoc) return;
    const raw = readPageJumpValue(el);
    if (raw === '') {
        syncPageJumpInput(true);
        return;
    }
    _pageJumpDraft = '';
    goToPage(parseInt(raw, 10));
}

function activatePageJumpFromInput() {
    var el = document.getElementById('page-jump-input');
    if (el && document.activeElement === el) el.blur();
    /* TVs demoram a gravar o valor no DOM após fechar o teclado virtual. */
    setTimeout(goToPageFromInput, 80);
}

function changePage(delta) {
    if (!pdfDoc || isRendering) return;
    const next = pageNum + delta;
    if (next > 0 && next <= pdfDoc.numPages) {
        resetTtsBookmark();
        pageNum = next;
        currentPageNum = pageNum;
        renderPage(pageNum);
    }
}

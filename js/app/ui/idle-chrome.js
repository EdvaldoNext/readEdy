/* ═══════════════════════════════════════════════════════════════
   ReadEdy · ui/idle-chrome
   Botões sobre o PDF esmaecem após 10 s sem toque; tocar, mexer o mouse
   ou usar o teclado/comando traz de volta. Só muda a opacidade (CSS
   body.chrome-idle) — não redesenha a página nem mexe no layout.
   (script clássico: compartilha o escopo global com os demais módulos;
    a ordem de carregamento está em index.html)
   ══════════════════════════════════════════════════════════════ */

var CHROME_IDLE_MS = 10000;
var chromeIdleTimer = null;
var chromeIdleLastMove = 0;

function isAutoHideChromeOn() {
    return safeStorage.getItem(LS_AUTO_HIDE_CHROME) !== '0';
}

function canChromeGoIdle() {
    var b = document.body;
    if (!isAutoHideChromeOn() || !pdfDoc || homeView || document.hidden) return false;
    if (!b.classList.contains('pdf-is-open') || b.classList.contains('mobile-nav-open')) return false;
    var settings = document.getElementById('settings-screen');
    if (settings && settings.classList.contains('open')) return false;
    var note = document.getElementById('note-modal');
    if (note && !note.classList.contains('hidden')) return false;
    if (b.classList.contains('mark-mode')) return false;
    var markPop = document.getElementById('mark-popover');
    if (markPop && !markPop.classList.contains('hidden')) return false;
    var ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName)) return false;
    return true;
}

function armChromeIdle() {
    if (chromeIdleTimer) clearTimeout(chromeIdleTimer);
    chromeIdleTimer = setTimeout(function() {
        chromeIdleTimer = null;
        if (canChromeGoIdle()) document.body.classList.add('chrome-idle');
        else armChromeIdle();
    }, CHROME_IDLE_MS);
}

/* Com os botões invisíveis o toque passa para o PDF (pointer-events: none),
   então o primeiro toque só os faz voltar — nada é acionado sem querer. */
function wakeChrome() {
    document.body.classList.remove('chrome-idle');
    armChromeIdle();
}

(function wireIdleChrome() {
    var opts = { passive: true, capture: true };
    ['pointerdown', 'touchstart', 'wheel', 'keydown'].forEach(function(ev) {
        document.addEventListener(ev, wakeChrome, opts);
    });
    document.addEventListener('mousemove', function() {
        var now = Date.now();
        if (now - chromeIdleLastMove < 300 && !document.body.classList.contains('chrome-idle')) return;
        chromeIdleLastMove = now;
        wakeChrome();
    }, opts);
    document.addEventListener('visibilitychange', function() {
        if (!document.hidden) wakeChrome();
    });

    var cb = document.getElementById('opt-auto-hide-chrome');
    if (cb) {
        cb.checked = isAutoHideChromeOn();
        cb.addEventListener('change', function() {
            safeStorage.setItem(LS_AUTO_HIDE_CHROME, cb.checked ? '1' : '0');
            wakeChrome();
        });
    }
    armChromeIdle();
}());

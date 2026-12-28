/* ═══════════════════════════════════════════════════════════════
   ReadEdy · core/routes
   Cada tela tem um endereço próprio, em português, igual ao menu.
   O botão voltar do navegador acompanha a navegação.
   ══════════════════════════════════════════════════════════════ */

var APP_ROUTE_TITLES = {
    inicio: 'ReadEdy',
    biblioteca: 'Biblioteca · ReadEdy',
    favoritos: 'Favoritos · ReadEdy',
    anotacoes: 'Anotações · ReadEdy',
    estatisticas: 'Estatísticas · ReadEdy',
    conta: 'Conta · ReadEdy',
    lixeira: 'Lixeira · ReadEdy',
    leitura: 'Leitura · ReadEdy'
};

var APP_LIBRARY_VIEWS = {
    recentes: 'recent',
    nuvem: 'cloud'
};

var appRouterReady = false;
var appRouteSilent = false;

function appPathname() {
    var path = '/';
    try { path = window.location.pathname || '/'; } catch (e) {}
    if (path.length > 1 && path.charAt(path.length - 1) === '/') {
        path = path.slice(0, -1);
    }
    if (path === '/index.html') path = '/';
    return path;
}

function parseAppRoute(pathname) {
    var path = pathname || appPathname();
    var searchTab = '';
    try { searchTab = new URL(window.location.href).searchParams.get('tab') || ''; } catch (e) {}
    if (searchTab === 'conta' && (path === '/' || path === '')) {
        return { view: 'home', tab: 'conta', libraryView: 'all', docId: null };
    }
    if (path === '/' || path === '/inicio') {
        return { view: 'home', tab: 'inicio', libraryView: 'all', docId: null };
    }
    if (path === '/biblioteca') {
        return { view: 'home', tab: 'biblioteca', libraryView: 'all', docId: null };
    }
    if (path.indexOf('/biblioteca/') === 0) {
        var sub = path.slice('/biblioteca/'.length);
        return {
            view: 'home',
            tab: 'biblioteca',
            libraryView: APP_LIBRARY_VIEWS[sub] || 'all',
            docId: null
        };
    }
    if (path === '/favoritos') return { view: 'home', tab: 'favoritos', libraryView: 'all', docId: null };
    if (path === '/anotacoes') return { view: 'home', tab: 'anotacoes', libraryView: 'all', docId: null };
    if (path === '/estatisticas') return { view: 'home', tab: 'estatisticas', libraryView: 'all', docId: null };
    if (path === '/conta') return { view: 'home', tab: 'conta', libraryView: 'all', docId: null };
    if (path === '/lixeira') return { view: 'home', tab: 'lixeira', libraryView: 'all', docId: null };
    if (path === '/leitura') return { view: 'leitura', tab: homeActiveTab || 'inicio', libraryView: libraryViewMode || 'all', docId: null };
    if (path.indexOf('/leitura/') === 0) {
        var id = decodeURIComponent(path.slice('/leitura/'.length));
        return { view: 'leitura', tab: homeActiveTab || 'inicio', libraryView: libraryViewMode || 'all', docId: id || null };
    }
    return { view: 'home', tab: 'inicio', libraryView: 'all', docId: null, unknown: true };
}

function currentReaderPath() {
    if (cloudDocumentId) return '/leitura/' + encodeURIComponent(cloudDocumentId);
    return '/leitura';
}

function currentHomePath() {
    var tab = homeActiveTab || 'inicio';
    if (tab === 'inicio') return '/';
    if (tab === 'biblioteca') {
        if (libraryViewMode === 'recent') return '/biblioteca/recentes';
        if (libraryViewMode === 'cloud') return '/biblioteca/nuvem';
        return '/biblioteca';
    }
    if (tab === 'favoritos') return '/favoritos';
    if (tab === 'anotacoes') return '/anotacoes';
    if (tab === 'estatisticas') return '/estatisticas';
    if (tab === 'conta') return '/conta';
    if (tab === 'lixeira') return '/lixeira';
    return '/';
}

function currentAppPath() {
    var showHome = homeView || !pdfDoc;
    return showHome ? currentHomePath() : currentReaderPath();
}

function appRouteTitle() {
    var showHome = homeView || !pdfDoc;
    if (!showHome) {
        var book = currentBookTitle || 'Leitura';
        return book + ' · ReadEdy';
    }
    if (homeActiveTab === 'biblioteca' && libraryViewMode === 'recent') return 'Recentes · ReadEdy';
    if (homeActiveTab === 'biblioteca' && libraryViewMode === 'cloud') return 'Na nuvem · ReadEdy';
    return APP_ROUTE_TITLES[homeActiveTab] || APP_ROUTE_TITLES.inicio;
}

function preservedAppSearch() {
    try {
        var u = new URL(window.location.href);
        u.searchParams.delete('tab');
        var qs = u.searchParams.toString();
        return qs ? '?' + qs : '';
    } catch (e) {
        return window.location.search || '';
    }
}

function preservedAppHash() {
    var hash = window.location.hash || '';
    if (hash.indexOf('access_token=') >= 0) return hash;
    return '';
}

function buildAppUrl(path) {
    return path + preservedAppSearch() + preservedAppHash();
}

function syncAppRoute(opts) {
    if (!appRouterReady || appRouteSilent) return;
    opts = opts || {};
    var path = currentAppPath();
    var next = buildAppUrl(path);
    var now = appPathname() + (window.location.search || '') + (preservedAppHash() ? window.location.hash : '');
    try { document.title = appRouteTitle(); } catch (e) {}
    var currentSearch = '';
    try { currentSearch = window.location.search || ''; } catch (eSearch) {}
    if (appPathname() === path && currentSearch.indexOf('tab=') < 0) {
        var expectedSearch = preservedAppSearch();
        if (currentSearch === expectedSearch) return;
    }
    try {
        if (opts.replace) window.history.replaceState({ readedy: true }, document.title, next);
        else window.history.pushState({ readedy: true }, document.title, next);
    } catch (e) {}
}

function applyAppRouteFromLocation(opts) {
    opts = opts || {};
    var rawPath = '/';
    try { rawPath = window.location.pathname || '/'; } catch (e) {}
    if (rawPath.length > 1 && rawPath.charAt(rawPath.length - 1) === '/') {
        try {
            window.history.replaceState({ readedy: true }, document.title, rawPath.slice(0, -1) + (window.location.search || '') + preservedAppHash());
        } catch (e) {}
    }
    var route = parseAppRoute();
    appRouteSilent = true;
    try {
        if (route.view === 'leitura') {
            if (pdfDoc) {
                homeView = false;
                if (typeof applyShellState === 'function') applyShellState();
                if (typeof schedulePdfRelayout === 'function') schedulePdfRelayout();
            } else if (!opts.waitForDoc) {
                homeView = true;
                if (typeof setHomeTab === 'function') setHomeTab(route.tab || 'inicio');
                if (typeof applyShellState === 'function') applyShellState();
            }
        } else {
            if (route.tab === 'biblioteca' && route.libraryView) libraryViewMode = route.libraryView;
            homeView = true;
            if (typeof setHomeTab === 'function') setHomeTab(route.tab || 'inicio');
            if (typeof applyShellState === 'function') applyShellState();
            if (route.tab === 'biblioteca' && typeof updateLibraryHeader === 'function') updateLibraryHeader();
        }
    } finally {
        appRouteSilent = false;
    }
    appRouterReady = true;
    var replace = true;
    if (route.unknown) {
        try { window.history.replaceState({ readedy: true }, document.title, buildAppUrl('/')); } catch (e) {}
        try { document.title = APP_ROUTE_TITLES.inicio; } catch (e2) {}
        return route;
    }
    if (route.view === 'leitura' && !pdfDoc && opts.waitForDoc) {
        try { document.title = APP_ROUTE_TITLES.leitura; } catch (e3) {}
        return route;
    }
    syncAppRoute({ replace: replace });
    return route;
}

function appRouteWantsReader() {
    var route = parseAppRoute();
    return route.view === 'leitura';
}

function appRouteReaderDocId() {
    var route = parseAppRoute();
    return route.view === 'leitura' ? route.docId : null;
}

function wireAppRouter() {
    if (window._appRouterBound) return;
    window._appRouterBound = true;
    window.addEventListener('popstate', function() {
        applyAppRouteFromLocation({ waitForDoc: true });
        var route = parseAppRoute();
        if (route.view === 'leitura' && !pdfDoc) {
            var id = route.docId;
            if (id && typeof openCloudDocumentById === 'function') {
                openCloudDocumentById(id);
            } else {
                appRouteSilent = true;
                homeView = true;
                if (typeof setHomeTab === 'function') setHomeTab('inicio');
                if (typeof applyShellState === 'function') applyShellState();
                appRouteSilent = false;
                syncAppRoute({ replace: true });
            }
        }
    });
}

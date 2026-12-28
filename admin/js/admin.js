/* ReadEdy Admin dashboard (ES5) */
(function() {
    var client = null;
    var accountRows = [];
    var activeFilter = 'all';
    var emailsRevealed = false;
    var GRACE_MS = 3 * 86400000;
    var PANEL_EMAIL = 'edvaldomil@gmail.com';
    var pendingDelete = null;
    var deleteBusy = false;

    function $(id) { return document.getElementById(id); }

    function show(el, on) {
        if (!el) return;
        if (on) el.classList.remove('hidden');
        else el.classList.add('hidden');
    }

    function isAdminUser(user) {
        if (!user) return false;
        var email = String(user.email || '').trim().toLowerCase();
        return email === PANEL_EMAIL && (user.app_metadata || {}).role === 'admin';
    }

    function shownEmail(row) {
        if (!emailsRevealed) return '••••••••';
        return row.email || row.display_name || '—';
    }

    function shownName(row) {
        if (!emailsRevealed) return '';
        var name = row.display_name || '';
        if (!name || name === row.email) return '';
        return name;
    }

    function setRevealUi() {
        var btn = $('admin-reveal-toggle');
        if (!btn) return;
        btn.classList.toggle('is-open', emailsRevealed);
        btn.setAttribute('aria-pressed', emailsRevealed ? 'true' : 'false');
        btn.setAttribute('aria-label', emailsRevealed ? 'Ocultar e-mails' : 'Mostrar e-mails');
    }

    function revealRequest(path, body) {
        var cfg = window.READERA_SUPABASE || {};
        var headers = {
            apikey: cfg.anonKey || '',
            Authorization: 'Bearer ' + (ReadEdyAuth.getAccessToken() || ''),
            'Content-Type': 'application/json'
        };
        if (window.ReadEdyAdminReveal) headers['X-Admin-Reveal'] = window.ReadEdyAdminReveal;
        return fetch(String(cfg.url || '').replace(/\/$/, '') + path, {
            method: 'POST',
            headers: headers,
            body: body || '{}'
        }).then(function(res) {
            return res.json().catch(function() { return {}; }).then(function(data) {
                if (!res.ok) {
                    var message = data && (data.error && data.error.message || data.error);
                    throw new Error(typeof message === 'string' ? message : 'Não consegui conferir a senha.');
                }
                return data;
            });
        });
    }

    function setMsg(text) {
        var el = $('admin-login-msg');
        if (el) el.textContent = text || '';
    }

    function setLoadError(text) {
        var el = $('admin-load-error');
        if (el) el.textContent = text || '';
    }

    function formatMb(bytes) {
        return (Number(bytes || 0) / (1024 * 1024)).toFixed(1);
    }

    function textCell(value) {
        var td = document.createElement('td');
        td.textContent = value == null || value === '' ? '—' : String(value);
        return td;
    }

    function parseTime(value) {
        if (!value) return null;
        var time = Date.parse(value);
        return isNaN(time) ? null : time;
    }

    function formatDate(value) {
        var time = parseTime(value);
        if (time == null) return '—';
        return new Date(time).toLocaleDateString('pt-BR');
    }

    function planFamily(slug) {
        slug = String(slug || '');
        if (slug.indexOf('premium') !== -1) return 'premium';
        if (slug.indexOf('basic') !== -1 || slug.indexOf('basico') !== -1) return 'basic';
        return '';
    }

    function periodEnd(row) {
        var status = row.subscription_status || 'none';
        if (status === 'trialing' && row.trial_ends_at) return row.trial_ends_at;
        return row.period_end || row.current_period_end || null;
    }

    function isLive(row, now) {
        var status = row.subscription_status || 'none';
        if (status !== 'active' && status !== 'past_due' && status !== 'trialing') return false;
        var end = parseTime(periodEnd(row));
        if (end == null) return true;
        var grace = status === 'past_due' ? GRACE_MS : 0;
        return end + grace > now;
    }

    function bucketOf(row, now) {
        if (isLive(row, now)) {
            var family = planFamily(row.plan_slug);
            if (family === 'premium' || family === 'basic') return family;
            return 'active';
        }
        var status = row.subscription_status || 'none';
        if (status === 'pending') return 'pending';
        if (status === 'none' || status === '') return 'never';
        return 'ended';
    }

    function matchesFilter(bucket, filter) {
        if (filter === 'all') return true;
        if (filter === 'active') return bucket === 'active' || bucket === 'basic' || bucket === 'premium';
        if (filter === 'never') return bucket === 'never' || bucket === 'pending';
        return bucket === filter;
    }

    function planLabel(row) {
        var family = planFamily(row.plan_slug);
        if (family === 'premium') return 'Premium';
        if (family === 'basic') return 'Básico';
        if (row.plan_name && row.plan_name !== 'Sem plano') return row.plan_name;
        return 'Sem plano';
    }

    function statusInfo(row, now) {
        var bucket = bucketOf(row, now);
        var status = row.subscription_status || 'none';
        if (isLive(row, now)) {
            if (status === 'past_due') return { text: 'Pagamento atrasado', kind: 'warn' };
            if (status === 'trialing') return { text: 'Período de teste', kind: 'ok' };
            if (bucket === 'premium') return { text: 'Premium ativo', kind: 'ok' };
            if (bucket === 'basic') return { text: 'Básico ativo', kind: 'ok' };
            return { text: 'Ativo', kind: 'ok' };
        }
        if (status === 'canceled' || status === 'cancelled') return { text: 'Cancelou', kind: 'ended' };
        if (status === 'pending') return { text: 'Aguardando pagamento', kind: 'wait' };
        if (bucket === 'ended') return { text: 'Expirou', kind: 'ended' };
        return { text: 'Sem plano', kind: 'wait' };
    }

    function statusLabelPt(status) {
        var map = {
            active: 'Ativo',
            past_due: 'Pagamento atrasado',
            pending: 'Aguardando pagamento',
            trialing: 'Teste',
            canceled: 'Cancelado',
            cancelled: 'Cancelado',
            expired: 'Expirado',
            none: 'Sem plano'
        };
        return map[status] || status || '—';
    }

    function initClient() {
        var cfg = window.READERA_SUPABASE;
        if (!cfg || !cfg.url || !cfg.anonKey || !window.ReadEdyCloud) {
            setMsg('config.js ou cliente da nuvem ausente.');
            return null;
        }
        return window.ReadEdyCloud.createClient(cfg.url, cfg.anonKey, {
            auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
        });
    }

    function renderVisitsChart(rows) {
        var chart = $('admin-visits-chart');
        var tbody = $('admin-visits-table').querySelector('tbody');
        if (!chart || !tbody) return;
        chart.innerHTML = '';
        tbody.innerHTML = '';
        var list = (rows || []).slice().sort(function(a, b) {
            return String(a.day) < String(b.day) ? 1 : -1;
        }).slice(0, 14);
        var maxVisits = 1;
        list.forEach(function(r) {
            if (Number(r.visits) > maxVisits) maxVisits = Number(r.visits);
        });
        list.forEach(function(r) {
            var visits = Number(r.visits) || 0;
            var pct = Math.round((visits / maxVisits) * 100);
            var row = document.createElement('div');
            row.className = 'admin-bar-row';
            var day = document.createElement('span');
            day.textContent = r.day;
            var track = document.createElement('div');
            track.className = 'admin-bar-track';
            var fill = document.createElement('div');
            fill.className = 'admin-bar-fill';
            fill.style.width = pct + '%';
            track.appendChild(fill);
            var count = document.createElement('span');
            count.textContent = String(visits);
            row.appendChild(day);
            row.appendChild(track);
            row.appendChild(count);
            chart.appendChild(row);
            var tr = document.createElement('tr');
            tr.appendChild(textCell(r.day));
            tr.appendChild(textCell(visits));
            tr.appendChild(textCell(r.unique_visitors || 0));
            tbody.appendChild(tr);
        });
    }

    function renderGeo(rows) {
        var tbody = $('admin-geo-table').querySelector('tbody');
        tbody.innerHTML = '';
        (rows || []).slice(0, 20).forEach(function(r) {
            var tr = document.createElement('tr');
            tr.appendChild(textCell(r.country || '—'));
            tr.appendChild(textCell(r.city || '—'));
            tr.appendChild(textCell(r.visits || 0));
            tr.appendChild(textCell(r.unique_visitors || 0));
            tbody.appendChild(tr);
        });
    }

    function renderStorage(rows) {
        var tbody = $('admin-clients-table').querySelector('tbody');
        tbody.innerHTML = '';
        (rows || []).forEach(function(r) {
            var tr = document.createElement('tr');
            tr.appendChild(textCell(shownEmail(r)));
            tr.appendChild(textCell(planLabel(r)));
            tr.appendChild(textCell((r.pdf_count || 0) + '/' + (r.max_pdfs_limit || '—')));
            tr.appendChild(textCell(formatMb(r.bytes_used)));
            tr.appendChild(textCell((r.storage_mb_limit || '—') + ' MB'));
            tbody.appendChild(tr);
        });
    }

    function renderSubs(rows) {
        var tbody = $('admin-subs-table').querySelector('tbody');
        tbody.innerHTML = '';
        var mrr = 0;
        (rows || []).forEach(function(r) {
            var tr = document.createElement('tr');
            tr.appendChild(textCell(planLabel({ plan_slug: r.plan_slug, plan_name: r.plan_name })));
            tr.appendChild(textCell(statusLabelPt(r.status)));
            tr.appendChild(textCell(r.total));
            tr.appendChild(textCell('R$ ' + Number(r.price_brl || 0).toFixed(2)));
            tbody.appendChild(tr);
            if (r.status === 'active') {
                if (r.billing_interval === 'month') mrr += Number(r.price_brl || 0) * Number(r.total || 0);
                else mrr += (Number(r.price_brl || 0) / 12) * Number(r.total || 0);
            }
        });
        $('stat-mrr').textContent = mrr.toFixed(2);
    }

    function renderDailyLegacy(rows) {
        var tbody = $('admin-daily-table').querySelector('tbody');
        tbody.innerHTML = '';
        (rows || []).slice(0, 14).forEach(function(r) {
            var tr = document.createElement('tr');
            tr.appendChild(textCell(r.day));
            tr.appendChild(textCell(r.dau || 0));
            tr.appendChild(textCell(r.sessions || 0));
            tr.appendChild(textCell(r.tts_requests || 0));
            tbody.appendChild(tr);
        });
    }

    function setFilter(filter, scroll) {
        activeFilter = filter || 'all';
        var buttons = document.querySelectorAll('[data-filter]');
        for (var i = 0; i < buttons.length; i++) {
            var on = buttons[i].getAttribute('data-filter') === activeFilter;
            buttons[i].classList.toggle('is-selected', on);
            buttons[i].setAttribute('aria-pressed', on ? 'true' : 'false');
        }
        renderPeople();
        if (scroll) {
            var list = $('admin-people');
            if (list && list.scrollIntoView) list.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }

    function renderPeople() {
        var tbody = $('admin-people-table').querySelector('tbody');
        var empty = $('admin-people-empty');
        var countEl = $('admin-people-count');
        if (!tbody) return;
        var now = Date.now();
        var query = ($('admin-people-search').value || '').trim().toLowerCase();
        var shown = [];
        accountRows.forEach(function(row) {
            var bucket = bucketOf(row, now);
            if (!matchesFilter(bucket, activeFilter)) return;
            var email = String(row.email || '');
            var name = String(row.display_name || '');
            if (query && !emailsRevealed) return;
            if (query && email.toLowerCase().indexOf(query) === -1 && name.toLowerCase().indexOf(query) === -1) return;
            shown.push(row);
        });
        shown.sort(function(a, b) {
            var left = String(a.joined_at || '');
            var right = String(b.joined_at || '');
            if (left === right) return 0;
            return left < right ? 1 : -1;
        });
        tbody.innerHTML = '';
        shown.forEach(function(row) {
            var info = statusInfo(row, now);
            var tr = document.createElement('tr');
            var person = document.createElement('td');
            var email = document.createElement('div');
            email.className = 'admin-person-email';
            email.textContent = shownEmail(row);
            person.appendChild(email);
            var personName = shownName(row);
            if (personName) {
                var name = document.createElement('div');
                name.className = 'admin-person-name';
                name.textContent = personName;
                person.appendChild(name);
            }
            var badge = document.createElement('td');
            var pill = document.createElement('span');
            pill.className = 'admin-status admin-status--' + info.kind;
            pill.textContent = info.text;
            badge.appendChild(pill);
            tr.appendChild(person);
            tr.appendChild(textCell(planLabel(row)));
            tr.appendChild(badge);
            tr.appendChild(textCell(formatDate(row.subscription_started || row.joined_at)));
            tr.appendChild(textCell(formatDate(periodEnd(row))));
            tr.appendChild(actionCell(row));
            tbody.appendChild(tr);
        });
        if (countEl) countEl.textContent = shown.length + (shown.length === 1 ? ' pessoa' : ' pessoas');
        show(empty, shown.length === 0);
    }

    function isPanelRow(row) {
        var email = String(row && row.email || '').trim().toLowerCase();
        var userId = window.ReadEdyAuth && ReadEdyAuth.getUserId ? ReadEdyAuth.getUserId() : '';
        return email === PANEL_EMAIL || (userId && row && row.user_id === userId);
    }

    function actionCell(row) {
        var td = document.createElement('td');
        if (!row || !row.user_id || isPanelRow(row)) {
            td.textContent = '—';
            return td;
        }
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'admin-delete-btn';
        btn.textContent = 'Excluir';
        btn.setAttribute('aria-label', 'Excluir conta ' + shownEmail(row));
        btn.addEventListener('click', function() { openDeleteModal(row); });
        td.appendChild(btn);
        return td;
    }

    function setDeleteMsg(text) {
        var el = $('admin-delete-msg');
        if (el) el.textContent = text || '';
    }

    function openDeleteModal(row) {
        pendingDelete = row;
        var modal = $('admin-delete-modal');
        var who = $('admin-delete-who');
        if (who) who.textContent = shownEmail(row);
        setDeleteMsg('');
        var confirmBtn = $('admin-delete-confirm');
        var keep = $('admin-delete-keep');
        if (confirmBtn) confirmBtn.disabled = false;
        if (keep) keep.disabled = false;
        if (modal) {
            modal.classList.remove('hidden');
            modal.setAttribute('aria-hidden', 'false');
        }
        if (keep) keep.focus();
    }

    function closeDeleteModal() {
        if (deleteBusy) return;
        pendingDelete = null;
        var modal = $('admin-delete-modal');
        if (modal) {
            modal.classList.add('hidden');
            modal.setAttribute('aria-hidden', 'true');
        }
        setDeleteMsg('');
    }

    function confirmDeleteAccount() {
        if (!pendingDelete || !pendingDelete.user_id || deleteBusy) return;
        var confirmBtn = $('admin-delete-confirm');
        var keepBtn = $('admin-delete-keep');
        deleteBusy = true;
        if (confirmBtn) confirmBtn.disabled = true;
        if (keepBtn) keepBtn.disabled = true;
        setDeleteMsg('Apagando...');
        var cfg = window.READERA_SUPABASE || {};
        var payload = { user_id: pendingDelete.user_id };
        var email = String(pendingDelete.email || '');
        if (email.indexOf('@') > 0) payload.email = email;
        var ready = client && client.auth && client.auth.getSession
            ? client.auth.getSession()
            : Promise.resolve();
        ready.then(function() {
            return fetch(String(cfg.url || '').replace(/\/$/, '') + '/v1/admin/delete-account', {
                method: 'POST',
                headers: {
                    apikey: cfg.anonKey || '',
                    Authorization: 'Bearer ' + (ReadEdyAuth.getAccessToken() || ''),
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });
        }).then(function(res) {
            return res.json().catch(function() { return {}; }).then(function(data) {
                if (!res.ok) {
                    var message = data && (data.error && data.error.message || data.error);
                    if (message === 'Not found') message = 'A exclusão não chegou na API. Atualize a página e tente de novo.';
                    throw new Error(typeof message === 'string' ? message : 'Não foi possível apagar a conta.');
                }
                return data;
            });
        }).then(function() {
            deleteBusy = false;
            closeDeleteModal();
            return loadDashboard();
        }).catch(function(err) {
            deleteBusy = false;
            if (confirmBtn) confirmBtn.disabled = false;
            if (keepBtn) keepBtn.disabled = false;
            setDeleteMsg(err.message || 'Não foi possível apagar a conta.');
        });
    }

    function renderAccountCards() {
        var now = Date.now();
        var counts = { active: 0, basic: 0, premium: 0, never: 0, ended: 0 };
        accountRows.forEach(function(row) {
            var bucket = bucketOf(row, now);
            if (bucket === 'basic' || bucket === 'premium' || bucket === 'active') counts.active += 1;
            if (bucket === 'basic') counts.basic += 1;
            if (bucket === 'premium') counts.premium += 1;
            if (bucket === 'never' || bucket === 'pending') counts.never += 1;
            if (bucket === 'ended') counts.ended += 1;
        });
        $('stat-active-clients').textContent = String(counts.active);
        $('stat-basic').textContent = String(counts.basic);
        $('stat-premium').textContent = String(counts.premium);
        $('stat-never').textContent = String(counts.never);
        $('stat-ended').textContent = String(counts.ended);
        var total = $('admin-account-total');
        if (total) total.textContent = accountRows.length + (accountRows.length === 1 ? ' conta' : ' contas');
        renderPeople();
    }

    function sumVisitsForPeriod(rows, daysBack) {
        var cutoff = new Date();
        cutoff.setDate(cutoff.getDate() - daysBack);
        var cutoffStr = cutoff.toISOString().slice(0, 10);
        var total = 0;
        var uniques = 0;
        (rows || []).forEach(function(r) {
            if (String(r.day) >= cutoffStr) {
                total += Number(r.visits) || 0;
                uniques += Number(r.unique_visitors) || 0;
            }
        });
        return { total: total, uniques: uniques };
    }

    function loadStorageStats() {
        var cfg = window.READERA_SUPABASE || {};
        var token = ReadEdyAuth.getAccessToken();
        var url = cfg.url.replace(/\/$/, '') + '/functions/v1/admin-storage-stats';
        return fetch(url, {
            headers: { 'apikey': cfg.anonKey, 'Authorization': 'Bearer ' + token }
        }).then(function(r) { return r.json(); }).catch(function() { return null; });
    }

    function resultError(result) {
        return result && result.error && result.error.message ? result.error.message : '';
    }

    function loadDashboard() {
        var today = new Date().toISOString().slice(0, 10);
        var monthStart = today.slice(0, 8) + '01';
        setLoadError('');

        return Promise.all([
            client.from('admin_visits_daily').select('*').limit(60),
            client.from('admin_visits_geo').select('*').limit(30),
            client.from('admin_clients_summary').select('*').maybeSingle(),
            client.from('admin_user_storage').select('*').limit(500),
            client.from('admin_subscriptions_summary').select('*'),
            client.from('admin_dashboard_daily').select('*').limit(14),
            client.from('admin_project_storage').select('*').maybeSingle(),
            loadStorageStats()
        ]).then(function(results) {
            var visits = results[0].data || [];
            var geo = results[1].data || [];
            var summary = results[2].data || {};
            accountRows = results[3].data || [];
            var subs = results[4].data || [];
            var legacy = results[5].data || [];
            var projectStorage = results[6].data || {};
            var storageApi = results[7];
            var accountError = resultError(results[3]);
            if (accountError) setLoadError('Não consegui carregar as contas. ' + accountError);

            var visitsToday = 0;
            var visitsMonth = 0;
            visits.forEach(function(r) {
                if (String(r.day) === today) visitsToday = Number(r.visits) || 0;
                if (String(r.day) >= monthStart) visitsMonth += Number(r.visits) || 0;
            });
            var week = sumVisitsForPeriod(visits, 7);

            $('stat-visits-today').textContent = String(visitsToday);
            $('stat-visits-month').textContent = String(visitsMonth);
            $('stat-unique-7d').textContent = String(week.uniques);
            $('stat-new-clients').textContent = String(summary.new_clients_7d || 0);

            var usedBytes = storageApi && storageApi.used_bytes != null
                ? storageApi.used_bytes
                : (projectStorage.used_bytes || 0);
            var limitBytes = storageApi && storageApi.limit_bytes != null
                ? storageApi.limit_bytes
                : (projectStorage.limit_bytes || 1073741824);
            $('stat-storage').textContent = formatMb(usedBytes) + ' / ' + formatMb(limitBytes) + ' MB';

            renderAccountCards();
            renderVisitsChart(visits);
            renderGeo(geo);
            renderStorage(accountRows);
            renderSubs(subs);
            renderDailyLegacy(legacy);
        }).catch(function(err) {
            console.error(err);
            setLoadError('Não consegui carregar o painel. ' + (err.message || err));
        });
    }

    function onSession(session) {
        var user = session && session.user;
        if (!user) {
            show($('admin-login'), true);
            show($('admin-dashboard'), false);
            show($('admin-user-bar'), false);
            show($('admin-denied'), false);
            return;
        }
        if (!isAdminUser(user)) {
            show($('admin-login'), false);
            show($('admin-dashboard'), false);
            show($('admin-user-bar'), true);
            show($('admin-denied'), true);
            $('admin-user-email').textContent = user.email || user.id;
            return;
        }
        show($('admin-login'), false);
        show($('admin-denied'), false);
        show($('admin-dashboard'), true);
        show($('admin-user-bar'), true);
        $('admin-user-email').textContent = user.email || user.id;
        loadDashboard();
    }

    function openMobileNav() {
        if (window.innerWidth > 1023) return;
        document.body.classList.add('mobile-nav-open');
        var btn = $('admin-menu-open');
        if (btn) btn.setAttribute('aria-expanded', 'true');
        var backdrop = $('admin-nav-backdrop');
        if (backdrop) backdrop.setAttribute('aria-hidden', 'false');
    }

    function closeMobileNav() {
        document.body.classList.remove('mobile-nav-open');
        var btn = $('admin-menu-open');
        if (btn) btn.setAttribute('aria-expanded', 'false');
        var backdrop = $('admin-nav-backdrop');
        if (backdrop) backdrop.setAttribute('aria-hidden', 'true');
    }

    function bindUi() {
        $('admin-btn-google').addEventListener('click', function() {
            ReadEdyAuth.signInWithGoogle().catch(function(e) { setMsg(e.message || String(e)); });
        });
        $('admin-email-form').addEventListener('submit', function(e) {
            e.preventDefault();
            ReadEdyAuth.signInWithEmail($('admin-email').value.trim())
                .then(function() { setMsg('Verifique seu e-mail para o link de acesso.'); })
                .catch(function(err) { setMsg(err.message || String(err)); });
        });
        $('admin-btn-signout').addEventListener('click', function() {
            window.ReadEdyAdminReveal = '';
            emailsRevealed = false;
            ReadEdyAuth.signOut();
        });
        $('admin-reveal-toggle').addEventListener('click', function() {
            if (emailsRevealed) {
                concealEmails();
                return;
            }
            var box = $('admin-reveal-box');
            var opening = box.classList.contains('hidden');
            show(box, opening);
            $('admin-reveal-msg').textContent = '';
            if (opening) $('admin-reveal-password').focus();
        });
        $('admin-reveal-box').addEventListener('submit', function(e) {
            e.preventDefault();
            var input = $('admin-reveal-password');
            var msg = $('admin-reveal-msg');
            msg.textContent = 'Conferindo...';
            revealRequest('/v1/admin/reveal', JSON.stringify({ password: input.value }))
                .then(function(data) {
                    input.value = '';
                    msg.textContent = '';
                    window.ReadEdyAdminReveal = data.token || '';
                    emailsRevealed = true;
                    setRevealUi();
                    show($('admin-reveal-box'), false);
                    loadDashboard();
                })
                .catch(function(err) {
                    input.value = '';
                    msg.textContent = err.message || 'Senha incorreta';
                });
        });
        $('admin-people-search').addEventListener('input', renderPeople);
        $('admin-delete-keep').addEventListener('click', closeDeleteModal);
        $('admin-delete-confirm').addEventListener('click', confirmDeleteAccount);
        $('admin-delete-modal').addEventListener('click', function(e) {
            if (e.target === $('admin-delete-modal')) closeDeleteModal();
        });
        var filters = document.querySelectorAll('#admin-dashboard [data-filter]');
        for (var i = 0; i < filters.length; i++) {
            filters[i].addEventListener('click', function() {
                var isCard = this.classList.contains('admin-stat');
                setFilter(this.getAttribute('data-filter'), isCard);
            });
        }
        var menuBtn = $('admin-menu-open');
        var closeBtn = $('admin-menu-close');
        var backdrop = $('admin-nav-backdrop');
        if (menuBtn) {
            menuBtn.addEventListener('click', function() {
                if (document.body.classList.contains('mobile-nav-open')) closeMobileNav();
                else openMobileNav();
            });
        }
        if (closeBtn) closeBtn.addEventListener('click', closeMobileNav);
        if (backdrop) backdrop.addEventListener('click', closeMobileNav);
        document.addEventListener('keydown', function(e) {
            if (e.key !== 'Escape') return;
            var del = $('admin-delete-modal');
            if (del && !del.classList.contains('hidden')) {
                closeDeleteModal();
                return;
            }
            var box = $('admin-reveal-box');
            if (box && !box.classList.contains('hidden')) {
                show(box, false);
                return;
            }
            if (document.body.classList.contains('mobile-nav-open')) closeMobileNav();
        });
    }

    function concealEmails() {
        var pending = window.ReadEdyAdminReveal
            ? revealRequest('/v1/admin/conceal', '{}').catch(function() {})
            : Promise.resolve();
        window.ReadEdyAdminReveal = '';
        emailsRevealed = false;
        setRevealUi();
        show($('admin-reveal-box'), false);
        pending.then(function() { loadDashboard(); });
    }

    window.ReadEdyAdminMask = '1';
    client = initClient();
    if (!client) return;
    bindUi();
    ReadEdyAuth.init(client).then(function() {
        ReadEdyAuth.onAuthStateChange(onSession);
    });
})();

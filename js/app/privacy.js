/* ═══════════════════════════════════════════════════════════════
   ReadEdy · privacy
   Aviso de visita, texto de privacidade e exclusão da conta.
   ══════════════════════════════════════════════════════════════ */

var VISIT_CONSENT_KEY = 'readedy_visit_consent';

function readVisitConsent() {
    try { return localStorage.getItem(VISIT_CONSENT_KEY); } catch (e) { return null; }
}

function saveVisitConsent(value) {
    try { localStorage.setItem(VISIT_CONSENT_KEY, value); } catch (e) {}
}

function privacyModal() {
    return document.getElementById('privacy-modal');
}

function setPrivacyView(view) {
    var modal = privacyModal();
    if (!modal) return;
    var notice = document.getElementById('privacy-notice');
    var full = document.getElementById('privacy-full');
    var contact = document.getElementById('privacy-contact');
    if (notice) notice.classList.toggle('hidden', view !== 'notice');
    if (full) full.classList.toggle('hidden', view !== 'full');
    if (contact) contact.classList.toggle('hidden', view !== 'contact');
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
}

function closePrivacyModal() {
    var modal = privacyModal();
    if (!modal) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
}

function openPrivacyFull() {
    setPrivacyView('full');
}

function openPrivacyContact() {
    var emailInput = document.getElementById('privacy-contact-email');
    var status = document.getElementById('privacy-contact-status');
    if (status) {
        status.textContent = '';
        status.classList.add('hidden');
    }
    if (emailInput && !emailInput.value && window.ReadEdyAuth && ReadEdyAuth.isLoggedIn()) {
        var user = ReadEdyAuth.getUser && ReadEdyAuth.getUser();
        if (user && user.email) emailInput.value = user.email;
    }
    setPrivacyView('contact');
}

function sendPrivacyContact(event) {
    event.preventDefault();
    var cfg = window.READERA_SUPABASE;
    var emailInput = document.getElementById('privacy-contact-email');
    var messageInput = document.getElementById('privacy-contact-message');
    var status = document.getElementById('privacy-contact-status');
    var sendBtn = document.getElementById('privacy-contact-send');
    var email = emailInput ? String(emailInput.value || '').trim() : '';
    var message = messageInput ? String(messageInput.value || '').trim() : '';
    if (!cfg || !cfg.url) {
        if (status) {
            status.textContent = 'Não foi possível enviar agora.';
            status.classList.remove('hidden');
        }
        return;
    }
    if (sendBtn) sendBtn.disabled = true;
    fetch(cfg.url.replace(/\/$/, '') + '/functions/v1/privacy-contact', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'apikey': cfg.anonKey || ''
        },
        body: JSON.stringify({ email: email, message: message })
    }).then(function(res) {
        return res.json().catch(function() { return {}; }).then(function(body) {
            if (!res.ok) throw new Error(body.error && body.error !== 'Not found' ? body.error : 'Não foi possível enviar o pedido.');
            if (messageInput) messageInput.value = '';
            if (status) {
                status.textContent = 'Seu pedido foi enviado ao ReadEdy.';
                status.classList.remove('hidden');
            }
        });
    }).catch(function(err) {
        if (status) {
            status.textContent = err.message || String(err);
            status.classList.remove('hidden');
        }
    }).then(function() {
        if (sendBtn) sendBtn.disabled = false;
    });
}

function maybeShowVisitNotice() {
    if (readVisitConsent()) return;
    setPrivacyView('notice');
}

function acceptVisitMeasure() {
    saveVisitConsent('yes');
    closePrivacyModal();
    if (typeof trackSiteVisit === 'function') trackSiteVisit();
}

function refuseVisitMeasure() {
    saveVisitConsent('no');
    closePrivacyModal();
}

function syncPrivacyAccountButtons() {
    var del = document.getElementById('btn-delete-account');
    if (!del) return;
    var loggedIn = window.ReadEdyAuth && ReadEdyAuth.isLoggedIn();
    del.classList.toggle('hidden', !loggedIn);
}

function deleteAccountModal() {
    return document.getElementById('delete-account-modal');
}

function selectedDeleteReason() {
    var picked = document.querySelector('input[name="delete-reason"]:checked');
    if (!picked) return '';
    if (picked.value !== 'Outro motivo') return picked.value;
    var extra = document.getElementById('delete-reason-other');
    var text = extra ? String(extra.value || '').trim() : '';
    return text ? ('Outro motivo: ' + text) : '';
}

function syncDeleteContinue() {
    var btn = document.getElementById('delete-account-continue');
    var picked = document.querySelector('input[name="delete-reason"]:checked');
    var otherWrap = document.getElementById('delete-reason-other-wrap');
    var other = document.getElementById('delete-reason-other');
    var isOther = picked && picked.value === 'Outro motivo';
    if (otherWrap) otherWrap.classList.toggle('hidden', !isOther);
    if (other) other.classList.toggle('hidden', !isOther);
    if (btn) btn.disabled = !selectedDeleteReason();
}

function openDeleteAccountModal() {
    if (!window.ReadEdyAuth || !ReadEdyAuth.isLoggedIn()) return;
    var modal = deleteAccountModal();
    var stepReason = document.getElementById('delete-account-step-reason');
    var stepConfirm = document.getElementById('delete-account-step-confirm');
    document.querySelectorAll('input[name="delete-reason"]').forEach(function(input) { input.checked = false; });
    var other = document.getElementById('delete-reason-other');
    if (other) other.value = '';
    if (stepReason) stepReason.classList.remove('hidden');
    if (stepConfirm) stepConfirm.classList.add('hidden');
    syncDeleteContinue();
    if (!modal) return;
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
    modal.setAttribute('aria-labelledby', 'delete-account-title');
    var keep = document.getElementById('delete-account-keep');
    if (keep) keep.focus();
}

function closeDeleteAccountModal() {
    var modal = deleteAccountModal();
    if (!modal) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
}

function showDeleteConfirmStep() {
    var reason = selectedDeleteReason();
    if (!reason) return;
    var stepReason = document.getElementById('delete-account-step-reason');
    var stepConfirm = document.getElementById('delete-account-step-confirm');
    var summary = document.getElementById('delete-account-reason-summary');
    if (summary) summary.textContent = 'Motivo informado: ' + reason;
    if (stepReason) stepReason.classList.add('hidden');
    if (stepConfirm) stepConfirm.classList.remove('hidden');
    var modal = deleteAccountModal();
    if (modal) modal.setAttribute('aria-labelledby', 'delete-account-confirm-title');
    var keepFinal = document.getElementById('delete-account-keep-final');
    if (keepFinal) keepFinal.focus();
}

function showDeleteReasonStep() {
    var stepReason = document.getElementById('delete-account-step-reason');
    var stepConfirm = document.getElementById('delete-account-step-confirm');
    if (stepReason) stepReason.classList.remove('hidden');
    if (stepConfirm) stepConfirm.classList.add('hidden');
    var modal = deleteAccountModal();
    if (modal) modal.setAttribute('aria-labelledby', 'delete-account-title');
    var keep = document.getElementById('delete-account-keep');
    if (keep) keep.focus();
}

function deleteOwnAccount() {
    if (!window.ReadEdyAuth || !ReadEdyAuth.isLoggedIn()) return;
    var reason = selectedDeleteReason();
    if (!reason) return;
    var cfg = window.READERA_SUPABASE;
    var token = ReadEdyAuth.getAccessToken && ReadEdyAuth.getAccessToken();
    if (!cfg || !cfg.url || !token) {
        showNotification('Não foi possível apagar a conta agora.', true);
        return;
    }
    var btn = document.getElementById('btn-delete-account');
    var confirmBtn = document.getElementById('delete-account-confirm');
    if (btn) btn.disabled = true;
    if (confirmBtn) confirmBtn.disabled = true;
    fetch(cfg.url.replace(/\/$/, '') + '/auth/v1/delete-account', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'apikey': cfg.anonKey,
            'Authorization': 'Bearer ' + token
        },
        body: JSON.stringify({ reason: reason })
    }).then(function(res) {
        return res.json().catch(function() { return {}; }).then(function(body) {
            if (!res.ok) throw new Error(body.error && body.error !== 'Not found' ? body.error : 'Não foi possível apagar a conta.');
            return ReadEdyAuth.signOut();
        });
    }).then(function() {
        closeDeleteAccountModal();
        showNotification('Conta apagada.');
        syncPrivacyAccountButtons();
        if (typeof updateAccountUi === 'function') updateAccountUi();
    }).catch(function(err) {
        showNotification(err.message || String(err), true);
    }).then(function() {
        if (btn) btn.disabled = false;
        if (confirmBtn) confirmBtn.disabled = false;
    });
}

function wirePrivacyUi() {
    var accept = document.getElementById('privacy-accept');
    var refuse = document.getElementById('privacy-refuse');
    var read = document.getElementById('privacy-read');
    var close = document.getElementById('privacy-close');
    var contactOpen = document.getElementById('privacy-contact-open');
    var contactBack = document.getElementById('privacy-contact-back');
    var contactForm = document.getElementById('privacy-contact-form');
    var openers = document.querySelectorAll('[data-open-privacy]');
    var del = document.getElementById('btn-delete-account');
    if (accept) accept.addEventListener('click', acceptVisitMeasure);
    if (refuse) refuse.addEventListener('click', refuseVisitMeasure);
    if (read) read.addEventListener('click', openPrivacyFull);
    if (close) close.addEventListener('click', function() {
        if (!readVisitConsent()) setPrivacyView('notice');
        else closePrivacyModal();
    });
    if (contactOpen) contactOpen.addEventListener('click', openPrivacyContact);
    if (contactBack) contactBack.addEventListener('click', openPrivacyFull);
    if (contactForm) contactForm.addEventListener('submit', sendPrivacyContact);
    openers.forEach(function(btn) {
        btn.addEventListener('click', openPrivacyFull);
    });
    if (del) del.addEventListener('click', openDeleteAccountModal);
    var keep = document.getElementById('delete-account-keep');
    var keepFinal = document.getElementById('delete-account-keep-final');
    var cont = document.getElementById('delete-account-continue');
    var confirmBtn = document.getElementById('delete-account-confirm');
    var back = document.getElementById('delete-account-back');
    var other = document.getElementById('delete-reason-other');
    if (keep) keep.addEventListener('click', closeDeleteAccountModal);
    if (keepFinal) keepFinal.addEventListener('click', closeDeleteAccountModal);
    if (cont) cont.addEventListener('click', showDeleteConfirmStep);
    if (back) back.addEventListener('click', showDeleteReasonStep);
    if (confirmBtn) confirmBtn.addEventListener('click', deleteOwnAccount);
    document.addEventListener('keydown', function(event) {
        if (event.key !== 'Escape') return;
        var modal = deleteAccountModal();
        if (modal && !modal.classList.contains('hidden')) closeDeleteAccountModal();
    });
    document.querySelectorAll('input[name="delete-reason"]').forEach(function(input) {
        input.addEventListener('change', syncDeleteContinue);
    });
    if (other) other.addEventListener('input', syncDeleteContinue);
    if (window.ReadEdyAuth && ReadEdyAuth.onAuthStateChange) {
        ReadEdyAuth.onAuthStateChange(syncPrivacyAccountButtons);
    }
    syncPrivacyAccountButtons();
    maybeShowVisitNotice();
}

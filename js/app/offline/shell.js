/* ═══════════════════════════════════════════════════════════════
   ReadEdy · offline/shell
   Guarda a página no aparelho e, sem internet, respeita o plano já confirmado.
   Com internet, o plano continua vindo da nuvem como hoje.
   ══════════════════════════════════════════════════════════════ */

var OFFLINE_PLAN_KEY = 'readedy-offline-plan';

function offlineSavePlan(status) {
    if (!status || !status.status) return;
    try {
        safeStorage.setItem(OFFLINE_PLAN_KEY, JSON.stringify({
            status: status.status,
            current_period_end: status.current_period_end || null,
            trial_ends_at: status.trial_ends_at || null
        }));
    } catch (e) {}
}

function offlineLoadPlan() {
    try {
        var raw = safeStorage.getItem(OFFLINE_PLAN_KEY);
        return raw ? JSON.parse(raw) : null;
    } catch (e) {
        return null;
    }
}

function offlinePlanStillValid(status) {
    if (!status) return false;
    if (status.status === 'trialing') {
        var trialEnd = status.trial_ends_at || status.current_period_end;
        return !!trialEnd && new Date(trialEnd).getTime() > Date.now();
    }
    if (status.status !== 'active' && status.status !== 'past_due') return false;
    var end = status.current_period_end;
    if (!end) return status.status === 'active';
    var graceMs = status.status === 'past_due' ? 3 * 86400000 : 0;
    return new Date(end).getTime() + graceMs > Date.now();
}

function offlineRegisterShell() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol === 'file:') return;
    window.addEventListener('load', function() {
        navigator.serviceWorker.register('./sw.js').catch(function(err) {
            console.warn('service worker', err);
        });
    });
}

(function wireOfflineShell() {
    offlineRegisterShell();

    if (typeof canUsePremiumFeatures === 'function') {
        var origCan = canUsePremiumFeatures;
        canUsePremiumFeatures = function() {
            if (origCan()) return true;
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                return offlinePlanStillValid(offlineLoadPlan());
            }
            return false;
        };
    }

    if (window.ReadEdyBilling && typeof ReadEdyBilling.refresh === 'function') {
        var origBillingRefresh = ReadEdyBilling.refresh;
        ReadEdyBilling.refresh = function(sb) {
            return origBillingRefresh.call(ReadEdyBilling, sb).then(function(status) {
                if (status) offlineSavePlan(status);
                return status;
            });
        };
    }

    window.addEventListener('offline', function() {
        if (typeof applyAccessLock === 'function') applyAccessLock();
        if (typeof offlineShowLibrary === 'function') offlineShowLibrary();
    });

    window.addEventListener('online', function() {
        var billing = window.ReadEdyBilling && readeraSb
            ? ReadEdyBilling.refresh(readeraSb)
            : Promise.resolve();
        billing.then(function() {
            if (typeof applyAccessLock === 'function') applyAccessLock();
            if (typeof updateAccountUi === 'function') updateAccountUi();
            if (typeof applyTtsEngineFromPreference === 'function') {
                applyTtsEngineFromPreference({ invalidateCache: false });
            }
        }).catch(function() {});
        if (typeof refreshCloudLibrary === 'function') {
            refreshCloudLibrary().catch(function() {});
        }
    });
})();

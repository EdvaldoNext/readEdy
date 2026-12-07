/* ═══════════════════════════════════════════════════════════════
   ReadEdy · offline/voice
   Sem internet, a leitura usa a voz do aparelho.
   A preferência guardada não muda: com internet volta a voz da nuvem.
   ══════════════════════════════════════════════════════════════ */

var offlineVoiceTold = false;

function offlineLocalVoices() {
    if (!_wsSynth || !_wsSynth.getVoices) return [];
    return _wsSynth.getVoices().filter(function(v) {
        return v && v.lang && v.localService === true;
    });
}

function offlineDeviceVoice() {
    var voices = offlineLocalVoices();
    /* No Android a voz instalada muitas vezes não vem marcada como local. */
    if (!voices.length && /Android/i.test(navigator.userAgent || '') && _wsSynth && _wsSynth.getVoices) {
        voices = _wsSynth.getVoices().filter(function(v) { return v && v.lang; });
    }
    var pt = voices.filter(function(v) { return /^pt/i.test(v.lang); })[0];
    return pt || voices[0] || null;
}

(function wireOfflineVoice() {
    if (typeof _getSelectedWebSpeechVoice === 'function') {
        var origVoice = _getSelectedWebSpeechVoice;
        _getSelectedWebSpeechVoice = function() {
            if (typeof navigator !== 'undefined' && navigator.onLine === false) {
                return offlineDeviceVoice();
            }
            return origVoice();
        };
    }

    if (typeof applyTtsEngineFromPreference === 'function') {
        var origApply = applyTtsEngineFromPreference;
        applyTtsEngineFromPreference = function(opts) {
            var resolved = origApply(opts);
            if (typeof navigator === 'undefined' || navigator.onLine !== false) return resolved;
            if (!_wsSynth) return resolved;
            if (resolved === 'webspeech') {
                var local = offlineDeviceVoice();
                if (local && voiceSelect && typeof voiceKey === 'function') voiceSelect.value = voiceKey(local);
                return resolved;
            }
            ttsEngine = 'webspeech';
            setTtsButtonsAvailability(true);
            _initWebSpeechVoices();
            var picked = offlineDeviceVoice();
            if (picked && voiceSelect && typeof voiceKey === 'function') voiceSelect.value = voiceKey(picked);
            if (!offlineVoiceTold && typeof showTtsToast === 'function') {
                offlineVoiceTold = true;
                showTtsToast('Sem internet — voz do aparelho.');
            }
            return 'webspeech';
        };
    }

    window.addEventListener('offline', function() {
        offlineVoiceTold = false;
        if (typeof isReading !== 'undefined' && isReading && typeof stopTTS === 'function') {
            try { stopTTS({ resetBookmark: false }); } catch (e) {}
        }
        if (typeof applyTtsEngineFromPreference === 'function') {
            applyTtsEngineFromPreference({ invalidateCache: false });
        }
    });

    window.addEventListener('online', function() {
        offlineVoiceTold = false;
    });
})();

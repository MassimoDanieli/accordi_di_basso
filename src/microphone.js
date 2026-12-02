(function initManicoMicrophone(root) {
  'use strict';

  // Play along: listens to the microphone and scores the notes played against the transcription.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const {
      $, Core, currentTime, selected, state, t, togglePlay
    } = app;

    function renderPerformance(result = state.mic?.lastResult || null) {
      const active = Boolean(state.mic);
      const card = $('performanceCard');
      card.className = `performance-card ${result?.timingStatus || (active ? 'listening' : 'idle')}`;
      const expected = result?.event || selected();
      $('performanceExpected').textContent = expected ? Core.noteName(expected.midi) : '—';
      $('performanceDetected').textContent = result ? `${t('detected')} ${Core.noteName(Math.round(result.detectedMidi))}` : '—';
      if (result) {
        const timing = result.correct ? ` · ${result.timing >= 0 ? '+' : ''}${Math.round(result.timing * 1000)} ms` : '';
        $('performanceStatus').textContent = `${t(result.timingStatus)}${timing}`;
      } else $('performanceStatus').textContent = active ? t('micListening') : t('micReady');
      const hits = state.mic?.hits?.size || 0;
      const attempts = state.mic?.attempts?.size || 0;
      $('performanceScore').textContent = `${t('score')}: ${hits} / ${attempts}`;
      $('microphoneButton').textContent = active ? t('micStop') : t('micStart');
      $('microphoneButton').classList.toggle('active', active);
    }

    function sampleMicrophone() {
      const mic = state.mic;
      if (!mic || !state.track) return;
      mic.analyser.getFloatTimeDomainData(mic.buffer);
      const pitch = Core.estimatePitch(mic.buffer, mic.context.sampleRate);
      if (pitch) {
        const result = Core.assessPerformance(state.track.events, currentTime(), pitch.midi);
        if (result) {
          mic.attempts.add(result.event.id);
          if (result.correct) {
            mic.hits.add(result.event.id);
            const onset = mic.onsets.get(result.event.id);
            if (onset) Object.assign(result, onset);
            else mic.onsets.set(result.event.id, { timing: result.timing, timingStatus: result.timingStatus });
          }
          mic.lastResult = result;
          renderPerformance(result);
        }
      }
      mic.timer = setTimeout(sampleMicrophone, 80);
    }

    async function startMicrophone() {
      if (state.mic) { stopMicrophone(false); return; }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        const context = new AudioContext();
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser();
        analyser.fftSize = 4096;
        analyser.smoothingTimeConstant = 0;
        source.connect(analyser);
        state.mic = {
          stream, context, source, analyser, buffer: new Float32Array(analyser.fftSize),
          timer: 0, hits: new Set(), attempts: new Set(), onsets: new Map(), lastResult: null
        };
        renderPerformance();
        sampleMicrophone();
        if (!state.playing) await togglePlay();
      } catch (error) {
        $('performanceStatus').textContent = t('micDenied');
        $('performanceCard').className = 'performance-card wrong';
      }
    }

    function stopMicrophone(reset = false) {
      const mic = state.mic;
      if (!mic) {
        if (reset && $('performanceCard')) renderPerformance(null);
        return;
      }
      clearTimeout(mic.timer);
      mic.stream.getTracks().forEach(track => track.stop());
      mic.context.close().catch(() => {});
      const summary = reset ? null : { hits: mic.hits, attempts: mic.attempts, lastResult: mic.lastResult };
      state.mic = null;
      renderPerformance(summary?.lastResult || null);
      if (summary) $('performanceScore').textContent = `${t('score')}: ${summary.hits.size} / ${summary.attempts.size}`;
    }

    return {
      renderPerformance, startMicrophone, stopMicrophone
    };
  }

  root.ManicoMicrophone = { create };
})(globalThis);

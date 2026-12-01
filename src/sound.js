(function initManicoSound(root) {
  'use strict';

  // The sounds the app makes itself: the plucked notes of a piece with no recording, the metronome
  // and the count-in bar.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const {
      audio, currentTime, renderStudio, Rhythm, rhythmOf, selected, state, synthetic
    } = app;

    function pluck(midi, duration = 0.5) {
      state.synth ||= new (window.AudioContext || window.webkitAudioContext)();
      if (state.synth.state === 'suspended') state.synth.resume();
      const now = state.synth.currentTime;
      const frequency = 440 * Math.pow(2, (midi - 69) / 12);
      const oscillator = state.synth.createOscillator();
      const gain = state.synth.createGain();
      const filter = state.synth.createBiquadFilter();
      oscillator.type = 'triangle';
      oscillator.frequency.value = frequency;
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1200, now);
      filter.frequency.exponentialRampToValueAtTime(260, now + duration);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.28, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      oscillator.connect(filter);
      filter.connect(gain);
      gain.connect(state.synth.destination);
      oscillator.start(now);
      oscillator.stop(now + duration + 0.04);
    }

    function scheduleDemo() {
      clearTimeout(state.demoTimer);
      if (!state.playing || !synthetic(state.track)) return;
      const event = selected();
      if (!event) return;
      state.demoClock = event.start;
      pluck(event.midi, Math.min(0.8, (event.end - event.start) / state.track.settings.speed));
      state.demoTimer = setTimeout(() => {
        if (!state.playing) return;
        if (state.currentIndex >= state.track.events.length - 1) {
          state.playing = false;
          state.currentIndex = 0;
          state.demoClock = 0;
          renderStudio(true);
          return;
        }
        state.currentIndex += 1;
        state.demoClock = state.track.events[state.currentIndex].start;
        renderStudio(true);
        scheduleDemo();
      }, Math.max(70, (event.end - event.start) * 1000 / state.track.settings.speed));
    }

    /** A click of the metronome, at a moment on the clock of the synthesiser: higher on the first beat of a bar. */
    function click(when, strong) {
      const context = state.synth;
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'square';
      oscillator.frequency.value = strong ? 1650 : 1100;
      gain.gain.setValueAtTime(0.0001, when);
      gain.gain.exponentialRampToValueAtTime(strong ? 0.2 : 0.13, when + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(when);
      oscillator.stop(when + 0.07);
    }

    function wakeSynth() {
      state.synth ||= new (window.AudioContext || window.webkitAudioContext)();
      if (state.synth.state === 'suspended') state.synth.resume();
      return state.synth;
    }

    /** Whether a beat of the pulse, counted from its first, opens a bar. */
    function opensBar(rhythm, beat) {
      const onPage = beat - rhythm.downbeat;
      return Rhythm.barStart(rhythm, Rhythm.barAt(rhythm, onPage)) === onPage;
    }

    /**
     * While the track plays, the beats about to come are given their clicks a little ahead, on
     * the clock of the synthesiser, which keeps time better than a frame of animation does.
     */
    function tickMetronome() {
      const track = state.track;
      if (!state.metronome || !state.playing || state.counting || !track || synthetic(track) || audio.paused) { state.nextClick = null; return; }
      const beats = rhythmOf(track).beats;
      const time = currentTime();
      const rate = track.settings.speed || 1; // seconds of the track in a second of the clock
      const context = wakeSynth();
      // When, on the clock of the synthesiser, the track was at its start. The player tells its
      // place only roughly from one frame to the next: the answer is steadied over many frames.
      const origin = context.currentTime - time / rate;
      if (state.nextClick === null || Math.abs(time - state.clickedAt) > 0.5 || Math.abs(origin - state.origin) > 0.05) {
        state.nextClick = beats.findIndex(beat => beat >= time - 0.01);
        if (state.nextClick < 0) state.nextClick = beats.length;
        state.origin = origin;
      } else state.origin += (origin - state.origin) * 0.08;
      state.clickedAt = time;
      while (state.nextClick < beats.length && beats[state.nextClick] < time + 0.15 * rate) {
        const when = state.origin + beats[state.nextClick] / rate;
        if (when > context.currentTime - 0.03) click(Math.max(context.currentTime, when), opensBar(rhythmOf(track), state.nextClick));
        state.nextClick += 1;
      }
    }

    function cancelCount() {
      clearTimeout(state.countTimer);
      state.counting = false;
    }

    /** One bar of clicks at the tempo of the place the track is about to start from; resolves when they are over. */
    function countBar() {
      const track = state.track;
      const rhythm = rhythmOf(track);
      const context = wakeSynth();
      const position = Rhythm.positionOf(rhythm, currentTime());
      const length = Math.max(0.12, (Rhythm.timeOf(rhythm, position + 1) - Rhythm.timeOf(rhythm, position)) / (track.settings.speed || 1));
      for (let beat = 0; beat < rhythm.perBar; beat += 1) click(context.currentTime + 0.06 + beat * length, beat === 0);
      state.counting = true;
      return new Promise(resolve => {
        state.countTimer = setTimeout(() => { state.counting = false; resolve(); }, (0.06 + rhythm.perBar * length) * 1000);
      });
    }

    return {
      scheduleDemo, wakeSynth, tickMetronome, cancelCount, countBar
    };
  }

  root.ManicoSound = { create };
})(globalThis);

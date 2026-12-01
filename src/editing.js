(function initManicoEditing(root) {
  'use strict';

  // Corrections to the notes (pitch, position, timing, split, merge, add, delete), the loop and
  // the playback speed.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const {
      $, audio, Core, currentTime, renderLoop, renderSide, renderStudio, scheduleSave, selected, state,
      tuning
    } = app;

    function recalc(selectedId = selected()?.id) {
      state.track.events = Core.optimiseFingering(state.track.events, tuning().open, state.track.settings.frets);
      if (selectedId) {
        const index = state.track.events.findIndex(event => event.id === selectedId);
        if (index >= 0) state.currentIndex = index;
      }
      scheduleSave();
      renderStudio(true);
    }

    function changeMidi(value, absolute = false) {
      const event = selected();
      if (!event) return;
      event.midi = Core.clamp(absolute ? Number(value) : event.midi + value, 23, 76);
      event.rawMidi = event.midi;
      event.confidence = 1;
      event.edited = true;
      event.lockedPosition = false;
      event.string = null;
      event.fret = null;
      recalc();
    }

    function changePosition(value) {
      const event = selected();
      if (!event) return;
      if (value === 'auto') {
        event.lockedPosition = false;
        event.string = null;
        event.fret = null;
      } else {
        const [string, fret] = value.split(':').map(Number);
        const candidate = Core.candidatePositions(event.midi, tuning().open, state.track.settings.frets)
          .find(position => position.string === string && position.fret === fret);
        if (!candidate) return;
        event.string = string;
        event.fret = fret;
        event.lockedPosition = true;
        event.edited = true;
      }
      recalc();
    }

    function deleteCurrent() {
      if (!state.track || state.track.events.length <= 1) return;
      state.track.events.splice(state.currentIndex, 1);
      state.currentIndex = Core.clamp(state.currentIndex, 0, state.track.events.length - 1);
      recalc();
    }

    function splitCurrent() {
      const event = selected();
      if (!event || event.end - event.start < 0.12) return;
      const middle = (event.start + event.end) / 2;
      const second = { ...event, id: `${event.id}-b-${Date.now()}`, start: middle };
      event.end = middle;
      state.track.events.splice(state.currentIndex + 1, 0, second);
      recalc();
    }

    function changeTiming() {
      const event = selected();
      if (!event) return;
      const start = Number($('noteStart').value);
      const end = Number($('noteEnd').value);
      if ($('noteStart').value === '' || $('noteEnd').value === '' || !Number.isFinite(start) || !Number.isFinite(end)) {
        renderSide();
        return;
      }
      Core.updateEventTiming(state.track.events, state.currentIndex, start, end, state.track.duration);
      recalc(event.id);
    }

    function mergeCurrent() {
      const event = selected();
      if (!event || state.currentIndex >= state.track.events.length - 1) return;
      Core.mergeWithNext(state.track.events, state.currentIndex);
      recalc(event.id);
    }

    function addAtCursor() {
      if (!state.track) return;
      const start = Core.clamp(currentTime(), 0, Math.max(0, state.track.duration - 0.04));
      const next = state.track.events.find(event => event.start > start + 0.01);
      const end = Math.min(state.track.duration, next ? next.start : start + 0.25);
      const midi = selected()?.midi ?? 40;
      const event = {
        id: `added-${Date.now()}`,
        start,
        end: Math.max(start + 0.04, end),
        midi,
        rawMidi: midi,
        confidence: 1,
        string: null,
        fret: null,
        lockedPosition: false,
        edited: true
      };
      state.track.events.push(event);
      state.track.events.sort((left, right) => left.start - right.start);
      recalc(event.id);
    }

    function setLoop(which) {
      const time = currentTime();
      if (which === 'A') state.track.settings.loopA = Math.min(time, state.track.settings.loopB ?? time);
      else state.track.settings.loopB = Math.max(time, state.track.settings.loopA ?? 0);
      if (state.track.settings.loopA !== null && state.track.settings.loopB !== null
        && state.track.settings.loopB - state.track.settings.loopA < 0.15) {
        state.track.settings.loopB = Math.min(state.track.duration, state.track.settings.loopA + 0.15);
      }
      scheduleSave();
      renderLoop();
    }

    function clearLoop() {
      state.track.settings.loopA = null;
      state.track.settings.loopB = null;
      scheduleSave();
      renderLoop();
    }

    function setAudioSpeed(speed) {
      // a recording made shorter to raise its key is played slower by as much, and the other way round
      const rate = speed / state.stretch;
      audio.defaultPlaybackRate = rate;
      audio.preservesPitch = true;
      audio.webkitPreservesPitch = true;
      audio.mozPreservesPitch = true;
      audio.playbackRate = rate;
    }

    return {
      recalc, changeMidi, changePosition, deleteCurrent, splitCurrent, changeTiming, mergeCurrent,
      addAtCursor, setLoop, clearLoop, setAudioSpeed
    };
  }

  root.ManicoEditing = { create };
})(globalThis);

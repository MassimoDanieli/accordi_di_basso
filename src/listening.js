(function initManicoListening(root) {
  'use strict';

  // Playback of a track: which recording is heard (the whole, without the bass, the bass alone),
  // in which key, and the recordings of the included pieces.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const {
      showStatus,
      audio, cancelCount, Core, currentTime, Pitch, renderStudio, scheduleSave, selected,
      setAudioSpeed, state, stopMicrophone, synthetic, t, Transcriber, tuning
    } = app;

    function stopAudio() {
      stopMicrophone(true);
      cancelAnimationFrame(state.animation);
      clearTimeout(state.demoTimer);
      clearTimeout(state.countTimer);
      state.counting = false;
      state.loading += 1;
      state.stretch = 1;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
      state.audioUrl = null;
      state.playing = false;
    }

    /** The audio for a listening mode: the track as imported, without its bass, or the bass alone. */
    function listenBlob(mode) {
      const track = state.track;
      if (mode === 'backing') return track.stems?.backing || null;
      if (mode === 'bass') return track.stems?.bass || null;
      return track.audioBlob || null;
    }

    const shiftOf = track => (track?.audioBlob ? Core.clamp(Math.round(track.transpose || 0), -Pitch.RANGE, Pitch.RANGE) : 0);

    /**
     * A recording in another key: made shorter or longer once, then played slower or faster by
     * as much. The last one made is kept, since going back and forth between two ways of
     * listening is common and making it takes a moment.
     */
    async function inKey(track, mode, blob, semitones) {
      const key = `${track.id}|${mode}|${semitones}`;
      if (state.keyCache?.key === key) return state.keyCache.blob;
      const buffer = await Transcriber.decode(blob);
      const factor = Pitch.factorOf(semitones);
      const channels = [];
      for (let channel = 0; channel < Math.min(2, buffer.numberOfChannels); channel += 1) {
        await new Promise(resolve => setTimeout(resolve, 0));
        channels.push(Pitch.repitch(buffer.getChannelData(channel), factor));
      }
      const made = new Blob([Pitch.wavOf(channels, buffer.sampleRate)], { type: 'audio/wav' });
      state.keyCache = { key, blob: made };
      return made;
    }

    /** Points the player at one of the three recordings, keeping the place, the speed and whether it was playing. */
    async function loadAudio(mode, time = 0, play = false) {
      const track = state.track;
      const wanted = listenBlob(mode) ? mode : 'mix';
      let blob = listenBlob(wanted);
      state.listen = wanted;
      if (!blob) return;
      const token = ++state.loading;
      const semitones = shiftOf(track);
      let stretch = 1;
      if (semitones) {
        state.switching = play;
        audio.pause();
        showStatus(t('changingKey'));
        try {
          blob = await inKey(track, wanted, blob, semitones);
          stretch = Pitch.factorOf(semitones);
        } catch (error) {
          console.warn('Manico: the key could not be changed', error);
        }
        if (token !== state.loading || state.track !== track) return;
        showStatus(t(stretch === 1 ? 'keyFailed' : track.demo ? 'demo' : 'saved'));
      }
      state.stretch = stretch;
      if (state.audioUrl) URL.revokeObjectURL(state.audioUrl);
      state.audioUrl = URL.createObjectURL(blob);
      state.switching = play;
      audio.src = state.audioUrl;
      audio.preload = play || time ? 'auto' : 'metadata';
      setAudioSpeed(track.settings.speed || 1);
      if (time) audio.currentTime = time / stretch;
      state.nextClick = null;
      if (play) {
        audio.play()
          .catch(() => { state.playing = false; })
          .finally(() => { state.switching = false; renderStudio(false); });
      } else {
        state.switching = false;
        if (state.playing) { state.playing = false; renderStudio(false); }
      }
    }

    function setListen(mode) {
      if (!state.track || synthetic(state.track) || mode === state.listen || !listenBlob(mode)) return;
      state.track.settings.listen = mode;
      loadAudio(mode, currentTime(), state.playing);
      scheduleSave();
      renderStudio(false);
    }

    /** Moves the piece by semitones, or back to where it was recorded with 0: the notes, the chords and what is heard. */
    function moveKey(delta) {
      const track = state.track;
      if (!track?.audioBlob) return;
      const from = shiftOf(track);
      const to = delta === 0 ? 0 : Core.clamp(from + delta, -Pitch.RANGE, Pitch.RANGE);
      if (to === from) return;
      const time = currentTime();
      const playing = state.playing && !state.counting;
      cancelCount();
      const open = tuning().open;
      const id = selected()?.id;
      track.events = Core.optimiseFingering(Pitch.shiftEvents(track.events, to - from, open, track.settings.frets), open, track.settings.frets);
      if (track.chords) track.chords = Pitch.shiftChords(track.chords, to - from);
      track.transpose = to;
      const index = track.events.findIndex(event => event.id === id);
      if (index >= 0) state.currentIndex = index;
      scheduleSave();
      renderStudio(true);
      loadAudio(state.listen, time, playing);
    }

    // The recordings of the pieces that come with the app, once fetched: the piece whole, without its bass, the bass alone.
    const pieceAudio = new Map();

    /**
     * Gives a piece that comes with the app its recording. Until it has arrived, or where it
     * cannot be fetched (the app opened from a single file, with no network), the notes are
     * played one by one as they always were.
     */
    async function loadPiece(track) {
      if (location.protocol === 'file:') return; // the app in a single file: there is nothing beside it to fetch
      try {
        let made = pieceAudio.get(track.id);
        if (!made) {
          showStatus(t('loadingPiece'));
          const fetched = async name => {
            const response = await fetch(`assets/pieces/${track.id}-${name}.mp3`);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return Transcriber.decode(await response.blob());
          };
          const [backing, bass] = await Promise.all([fetched('backing'), fetched('bass')]);
          const frames = Math.min(backing.length, bass.length);
          const low = bass.getChannelData(0).subarray(0, frames);
          const rest = [0, 1].map(channel => backing.getChannelData(Math.min(channel, backing.numberOfChannels - 1)).subarray(0, frames));
          const mix = rest.map(channel => { const sum = new Float32Array(frames); for (let i = 0; i < frames; i += 1) sum[i] = channel[i] + low[i]; return sum; });
          let peak = 0;
          for (const channel of mix) for (let i = 0; i < frames; i += 1) peak = Math.max(peak, Math.abs(channel[i]));
          if (peak > 0.98) for (const channel of mix) for (let i = 0; i < frames; i += 1) channel[i] *= 0.98 / peak;
          const wav = channels => new Blob([Pitch.wavOf(channels, backing.sampleRate)], { type: 'audio/wav' });
          made = { mix: wav(mix), backing: wav(rest), bass: wav([low]) };
          pieceAudio.set(track.id, made);
        }
        if (state.track !== track) return;
        const time = state.demoClock;
        clearTimeout(state.demoTimer);
        state.playing = false;
        track.audioBlob = made.mix;
        track.stems = { backing: made.backing, bass: made.bass };
        await loadAudio('mix', time);
        if (state.track === track) renderStudio(true);
      } catch (error) {
        console.warn('Manico: the recording of the piece could not be fetched', error);
        if (state.track === track) showStatus(t('demo'));
      }
    }

    return {
      stopAudio, shiftOf, loadAudio, setListen, moveKey, loadPiece
    };
  }

  root.ManicoListening = { create };
})(globalThis);

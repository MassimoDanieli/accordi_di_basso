(function initManicoAnalysis(root) {
  'use strict';

  // Readings that catch up when a saved track is opened: notes by a newer reader, the beat, and
  // the chords.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const {
      showStatus,
      Chords, Core, persist, Pitch, READER, renderStudio, Rhythm, scheduleSave, state, t, Transcriber
    } = app;

    /**
     * A track whose bass was isolated and read by an earlier reader is read again, from that bass,
     * the first time it is opened. One with notes corrected by hand is left as it is: what a
     * person wrote is not read over.
     */
    async function ensureReader(track) {
      if (track.demo || !track.stems?.bass || !track.audioBlob || Number(track.analysisVersion || 0) >= READER) return;
      if ((track.events || []).some(event => event.edited)) return;
      try {
        const open = (Core.TUNINGS[track.settings.tuning] || Core.TUNINGS['4']).open;
        const events = await Transcriber.transcribe(await Transcriber.decode(track.stems.bass), {
          isolated: true,
          mix: await Transcriber.decode(track.audioBlob),
          lowest: open[0]
        });
        if (!events.length || (track.events || []).some(event => event.edited)) return;
        const moved = track.transpose ? Pitch.shiftEvents(events, track.transpose, open, track.settings.frets) : events;
        track.events = Core.optimiseFingering(moved, open, track.settings.frets);
        track.analysisVersion = READER;
        track.source = 'bass';
        const kept = await persist(track);
        if (state.track === track) {
          state.currentIndex = 0;
          renderStudio(true);
          if (kept) showStatus(t('reread'));
        }
      } catch (error) {
        console.warn('Manico: the notes could not be read again', error);
      }
    }

    /** A track imported before bars existed gets its pulse the first time it is opened. */
    async function ensureRhythm(track) {
      if (track.demo || track.rhythm || !track.audioBlob) return;
      try {
        const rhythm = Rhythm.analyse(await Transcriber.decode(track.audioBlob));
        if (!rhythm || track.rhythm) return;
        track.rhythm = rhythm;
        await persist(track);
        if (state.track === track) renderStudio(true);
      } catch (error) {
        console.warn('Manico: the beat could not be found', error);
      }
    }

    /**
     * Reads the chords of a track from what is left of it without the bass. With `firstBeat` the
     * harmony is also asked where the bars start, which it knows better than the drums do.
     */
    async function readChords(track, firstBeat = false) {
      if (!track.stems?.backing || !track.rhythm) return false;
      const backing = await Transcriber.decode(track.stems.backing);
      const frames = Chords.chroma(backing);
      const shift = track.transpose || 0;
      // the line as it sounds in the recording, whatever key it is being read in now
      const bass = shift ? track.events.map(event => ({ ...event, midi: event.midi - shift })) : track.events;
      if (firstBeat) track.rhythm = { ...track.rhythm, downbeat: Chords.firstBeat(backing, track.rhythm, bass, frames) };
      track.chords = Pitch.shiftChords(Chords.find(backing, track.rhythm, bass, frames), shift);
      return true;
    }

    /** A track separated before chords existed gets them the first time it is opened. */
    async function ensureChords(track) {
      if (track.demo || track.chords || !track.stems?.backing || !track.rhythm) return;
      try {
        if (!await readChords(track, false)) return;
        await persist(track);
        if (state.track === track) renderStudio(true);
      } catch (error) {
        console.warn('Manico: the chords could not be read', error);
      }
    }

    async function rereadChords() {
      const track = state.track;
      if (!track?.stems?.backing || !track.rhythm) return;
      showStatus(t('readingChords'));
      await new Promise(resolve => setTimeout(resolve, 30));
      try {
        await readChords(track, false);
        if (state.track !== track) return;
        scheduleSave();
        renderStudio(true);
        showStatus(t('chordsDone'));
      } catch (error) {
        console.warn('Manico: the chords could not be read', error);
        showStatus(t('chordsFailed'));
      }
    }

    return {
      ensureReader, ensureRhythm, readChords, ensureChords, rereadChords
    };
  }

  root.ManicoAnalysis = { create };
})(globalThis);

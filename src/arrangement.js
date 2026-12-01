(function initManicoArrangement(root) {
  'use strict';

  // Where the playhead is in bars and beats, and the edits to chords, sections and beat that a
  // person makes; plus the delayed save of every edit.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const {
      showStatus,
      Chords, Core, currentTime, loadLibrary, persist, renderStudio, Rhythm, rhythmOf, scoreOf,
      SECTION_KINDS, setTime, state, t
    } = app;

    /** Where the playhead is on the page: the bar, and the place in beats from the first bar line. */
    function place(track = state.track) {
      const score = scoreOf(track);
      const beats = Rhythm.positionOf(score.rhythm, currentTime() + 0.01) - score.shift + 1e-6;
      return { score, beats, bar: Rhythm.barAt(score.rhythm, beats) };
    }

    /** The moment a place on the page is heard. */
    const momentOf = (score, beats) => Core.clamp(Rhythm.timeOf(score.rhythm, beats + score.shift), 0, state.track.duration || Infinity);

    const chordIndex = () => Chords.indexAt(state.track?.chords, currentTime() + 0.005);

    function changed() {
      scheduleSave();
      renderStudio(true);
    }

    /** Corrections to the chord under the playhead: its root, its kind, or away with it. */
    function editChord(change) {
      const track = state.track;
      if (!track) return;
      const chords = (track.chords || []).map(chord => ({ ...chord }));
      const index = Chords.indexAt(chords, currentTime() + 0.005);
      if (change === 'add') {
        const { score, beats } = place(track);
        const start = Math.round(momentOf(score, Math.floor(beats)) * 1000) / 1000;
        const over = Chords.indexAt(chords, start + 0.005);
        const sounding = track.events.find(event => event.start <= start + 0.06 && event.end > start + 0.06);
        if (over >= 0) {
          const old = chords[over];
          if (start - old.start < 0.05) return;
          chords.splice(over + 1, 0, { start, end: old.end, root: sounding ? ((sounding.midi % 12) + 12) % 12 : old.root, quality: sounding ? '' : old.quality });
          old.end = start;
        } else {
          const next = chords.find(chord => chord.start > start);
          const barEnd = momentOf(score, Rhythm.barStart(score.rhythm, Rhythm.barAt(score.rhythm, beats) + 1));
          const end = Math.min(next ? next.start : Infinity, Math.max(barEnd, start + 0.2));
          chords.push({ start, end, root: sounding ? ((sounding.midi % 12) + 12) % 12 : 0, quality: '' });
          chords.sort((left, right) => left.start - right.start);
        }
      } else {
        if (index < 0) return;
        const chord = chords[index];
        if (change === 'up' || change === 'down') chord.root = (chord.root + (change === 'up' ? 1 : 11)) % 12;
        else if (change === 'kind') chord.quality = Chords.QUALITIES[(Chords.QUALITIES.indexOf(chord.quality) + 1) % Chords.QUALITIES.length];
        else if (change === 'remove') {
          // the chord before carries on over the gap
          if (index > 0 && Math.abs(chords[index - 1].end - chord.start) < 0.05) chords[index - 1].end = chord.end;
          chords.splice(index, 1);
        }
      }
      track.chords = chords;
      changed();
    }

    /** The section the playhead is in, as its place in the list; -1 before the first. */
    function sectionIndex(track = state.track) {
      const sections = track?.sections || [];
      const time = currentTime() + 0.02;
      let found = -1;
      sections.forEach((section, index) => { if (section.start <= time) found = index; });
      return found;
    }

    function editSection(change) {
      const track = state.track;
      if (!track) return;
      const sections = (track.sections || []).map(section => ({ ...section }));
      const index = sectionIndex(track);
      if (change === 'add') {
        const { score, bar } = place(track);
        const start = Math.round(momentOf(score, Rhythm.barStart(score.rhythm, Math.max(bar, score.firstBar))) * 1000) / 1000;
        if (sections.some(section => Math.abs(section.start - start) < 0.05)) return;
        const before = index >= 0 ? sections[index].kind : null;
        const kind = before === null ? (sections.length ? 'verse' : 'intro') : SECTION_KINDS[(SECTION_KINDS.indexOf(before) + 1) % SECTION_KINDS.length];
        sections.push({ start, kind });
        sections.sort((left, right) => left.start - right.start);
      } else {
        if (index < 0) return;
        if (change === 'kind') sections[index].kind = SECTION_KINDS[(SECTION_KINDS.indexOf(sections[index].kind) + 1) % SECTION_KINDS.length];
        else if (change === 'remove') sections.splice(index, 1);
        else if (change === 'loop') {
          const end = index + 1 < sections.length ? sections[index + 1].start : (track.duration || 0);
          if (end - sections[index].start < 0.15) return;
          track.settings.loopA = sections[index].start;
          track.settings.loopB = end;
          setTime(sections[index].start);
        }
      }
      track.sections = sections;
      changed();
    }

    /** The track as it goes on paper: its sections called by name, in the language of the page. */
    const printable = track => ({ ...track, sections: (track.sections || []).map(section => ({ ...section, name: t(`kind_${section.kind}`) })) });

    /** Corrections to the pulse that only a listener can make: where the bar starts, the level of the beat, the meter. */
    function adjustRhythm(change) {
      const track = state.track;
      if (!track) return;
      let rhythm = { ...rhythmOf(track) };
      if (change === 'earlier') rhythm.downbeat = (rhythm.downbeat + rhythm.perBar - 1) % rhythm.perBar;
      else if (change === 'later') rhythm.downbeat = (rhythm.downbeat + 1) % rhythm.perBar;
      else if (change === 'half' || change === 'double') Object.assign(rhythm, Rhythm.rescale(rhythm, change === 'double' ? 2 : 0.5));
      else if (change === 'meter') { rhythm.perBar = rhythm.perBar === 4 ? 3 : 4; rhythm.downbeat %= rhythm.perBar; rhythm.odd = []; }
      else if (change === 'offbeat') rhythm = Rhythm.halfway(rhythm);
      else if (change === 'fewer' || change === 'more') {
        // this bar alone is given a length of its own; every bar line after it moves
        const { bar } = place(track);
        if (bar < 0) return;
        const beats = Core.clamp(Rhythm.beatsIn(rhythm, bar) + (change === 'more' ? 1 : -1), 1, 12);
        rhythm = Rhythm.setBeatsIn(rhythm, bar, beats);
      }
      if (rhythm.beats.length < 4) return;
      if (track.demo) track.fallbackRhythm = rhythm;
      if (!track.demo || track.rhythm) { track.rhythm = rhythm; scheduleSave(); }
      state.nextClick = null;
      renderStudio(true);
    }

    function scheduleSave() {
      if (!state.track || state.track.demo) return;
      clearTimeout(state.saveTimer);
      state.saveTimer = setTimeout(async () => {
        const track = state.track;
        if (!track || track.demo) return;
        track.updatedAt = Date.now();
        if (await persist(track) && state.track === track) showStatus(t('saved'));
        await loadLibrary();
      }, 420);
    }

    return {
      place, chordIndex, editChord, sectionIndex, editSection, printable, adjustRhythm,
      scheduleSave
    };
  }

  root.ManicoArrangement = { create };
})(globalThis);

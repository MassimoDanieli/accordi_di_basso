(function initManicoApp(root) {
  'use strict';

  const Core = root.ManicoCore;
  // The version of the reader of notes: tracks read by an earlier one are read again when opened.
  const READER = 4;
  const Store = root.ManicoStorage;
  const Transcriber = root.ManicoTranscriber;
  const Separator = root.ManicoSeparator;
  const Chords = root.ManicoChords;
  const Sheet = root.ManicoSheet;
  const Pitch = root.ManicoPitch;
  const Rhythm = root.ManicoRhythm;
  if (!Core || !Store || !Transcriber || !Separator || !Rhythm || !Chords || !Sheet || !Pitch) throw new Error('Manico modules missing');
  // The page itself, split by concern; each part gets what it shares with the rest through create().
  const PARTS = ['ManicoCopy', 'ManicoListening', 'ManicoAnalysis', 'ManicoArrangement', 'ManicoTablature',
    'ManicoFretboard', 'ManicoSound', 'ManicoEditing', 'ManicoMicrophone', 'ManicoExporting', 'ManicoImporter'];
  if (PARTS.some(name => !root[name])) throw new Error('Manico modules missing');

  const $ = id => document.getElementById(id);
  const audio = $('audio');

  // The words of the interface: src/copy.js
  const COPY = root.ManicoCopy;

  const state = {
    lang: 'it', tracks: [], track: null, currentIndex: 0, pendingFile: null, unsaved: null,
    cancelled: false, audioUrl: null, playing: false, animation: 0,
    demoTimer: 0, demoClock: 0, saveTimer: 0, persistent: false, synth: null, mic: null,
    separable: false, job: null, pendingTrack: null, pendingFiles: null, pendingMode: 'import', listen: 'mix', switching: false,
    // how many times shorter than the track the audio being played is: not 1 when the key was changed
    stretch: 1, loading: 0, keyCache: null, counting: false, countTimer: 0, priming: false,
    nextClick: null, clickedAt: 0, origin: 0, where: '', countIn: false, metronome: false, modalReturn: null
  };

  const SECTION_KINDS = ['intro', 'verse', 'prechorus', 'chorus', 'bridge', 'solo', 'outro'];
  /** An exercise with no recording: its notes are played one by one, on a clock of its own. */
  const synthetic = track => Boolean(track?.demo && !track.audioBlob);

  const t = key => COPY[state.lang][key] ?? key;

  /** The line under the title in the studio; bad marks a problem that should not go unnoticed. */
  function showStatus(text, bad = false) {
    const label = $('savedLabel');
    label.textContent = text;
    label.classList.toggle('bad', bad);
  }

  /** What to say when the device refused to store a track (see ManicoStorage.save). */
  const notSavedText = error => t({ full: 'notSavedFull', unavailable: 'notSavedUnavailable' }[error?.reason] || 'notSavedFailed');

  /**
   * Stores a track that is already open or being worked on. When the device refuses it the
   * studio says so, and keeps saying so until a later save succeeds; returns whether it was kept.
   */
  async function persist(track) {
    try {
      await Store.save(track);
      if (state.unsaved === track.id) state.unsaved = null;
      return true;
    } catch (error) {
      if (error?.message !== 'NOT_SAVED') throw error;
      console.warn('Manico: the track could not be stored', error.cause || error);
      state.unsaved = track.id;
      if (state.track === track) showStatus(notSavedText(error), true);
      return false;
    }
  }

  function readLanguage() {
    try {
      const saved = localStorage.getItem('manico-language');
      if (saved === 'en' || saved === 'it') return saved;
    } catch (error) {}
    return (navigator.language || '').toLowerCase().startsWith('en') ? 'en' : 'it';
  }

  function applyLanguage() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n]').forEach(element => {
      const value = t(element.dataset.i18n);
      if (value !== undefined) element.textContent = value;
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(element => {
      element.setAttribute('aria-label', t(element.dataset.i18nAria));
      if (element.hasAttribute('title')) element.title = t(element.dataset.i18nAria);
    });
    $('langIt').classList.toggle('on', state.lang === 'it');
    $('langEn').classList.toggle('on', state.lang === 'en');
    $('helpLink').href = state.lang === 'en' ? 'help-en.html' : 'help-it.html';
    $('helpLink').title = t('help');
    $('helpLink').setAttribute('aria-label', $('helpLink').title);
    $('versionLabel').textContent = t('version');
    renderPlayButton();
    renderHome();
    if (state.track) renderStudio(true);
  }

  /** The play button shows a glyph: its name, read aloud and on hover, follows the state and the language. */
  function renderPlayButton() {
    const label = t(state.playing ? 'pause' : 'play');
    $('playButton').textContent = state.playing ? '❚❚' : '▶';
    $('playButton').title = label;
    $('playButton').setAttribute('aria-label', label);
  }

  /** The dialog: the page behind it is inert, focus goes in and comes back to where it was. */
  function openModal() {
    const modal = $('analysisModal');
    if (modal.hidden) state.modalReturn = document.activeElement;
    for (const sibling of modal.parentElement.children) if (sibling !== modal) sibling.inert = true;
    modal.hidden = false;
    $('startAnalysis').focus();
  }

  function closeModal() {
    const modal = $('analysisModal');
    for (const sibling of modal.parentElement.children) sibling.inert = false;
    modal.hidden = true;
    const back = state.modalReturn;
    state.modalReturn = null;
    if (back && document.contains(back)) back.focus();
  }

  function setLanguage(language) {
    state.lang = language;
    try { localStorage.setItem('manico-language', language); } catch (error) {}
    applyLanguage();
  }

  function show(view) {
    $('homeView').hidden = view !== 'home';
    $('studioView').hidden = view !== 'studio';
    requestAnimationFrame(() => window.scrollTo({ top: 0, left: 0, behavior: 'auto' }));
  }

  function bytes(value) {
    if (!value) return '0 MB';
    const units = ['B', 'KB', 'MB', 'GB'];
    let amount = value;
    let index = 0;
    while (amount >= 1024 && index < units.length - 1) { amount /= 1024; index += 1; }
    return `${amount.toFixed(index > 1 ? 1 : 0)} ${units[index]}`;
  }

  async function refreshStorage() {
    const estimate = await Store.estimate();
    const suffix = state.persistent ? t('persistentYes') : t('persistentNo');
    $('storageLabel').textContent = estimate.quota
      ? `${t('storage')}: ${bytes(estimate.usage)} / ${bytes(estimate.quota)} · ${suffix}`
      : `${t('storage')}: ${t('unavailable')} · ${suffix}`;
  }

  function tuning() {
    return Core.TUNINGS[state.track?.settings?.tuning || '4'] || Core.TUNINGS['4'];
  }

  function stringName(index) {
    return index !== null && tuning().open[index] !== undefined
      ? Core.noteName(tuning().open[index]).replace(/-?\d+$/, '')
      : '?';
  }

  function trackCard(track) {
    const article = document.createElement('article');
    article.className = 'track-card';
    const cover = document.createElement('div');
    cover.className = 'cover';
    cover.textContent = track.demo
      ? track.style.slice(0, 2).toUpperCase()
      : (track.filename || '').match(/\.([a-z0-9]{2,4})$/i)?.[1].toUpperCase() || 'AUDIO';
    const info = document.createElement('div');
    const title = document.createElement('h3');
    const meta = document.createElement('div');
    title.textContent = track.title;
    meta.className = 'meta';
    meta.textContent = `${track.events?.length || 0} ${t('notes')} · ${Core.formatTime(track.duration)}${track.demo ? ` · ${Math.round(track.bpm)} BPM` : ''}`;
    info.append(title, meta);
    const actions = document.createElement('div');
    actions.className = 'card-actions';
    const open = document.createElement('button');
    open.className = 'icon-button';
    open.textContent = '▶';
    open.title = `${t('open')}: ${track.title}`;
    open.setAttribute('aria-label', open.title);
    open.onclick = () => openTrack(track.id, Boolean(track.demo));
    actions.append(open);
    if (!track.demo) {
      const remove = document.createElement('button');
      remove.className = 'icon-button danger';
      remove.textContent = '×';
      remove.title = `${t('remove')}: ${track.title}`;
      remove.setAttribute('aria-label', remove.title);
      remove.onclick = async event => {
        event.stopPropagation();
        if (!confirm(t('confirmDelete'))) return;
        await Store.remove(track.id);
        await loadLibrary();
        await refreshStorage();
      };
      actions.append(remove);
    }
    article.append(cover, info, actions);
    return article;
  }

  function renderHome() {
    const list = $('trackList');
    if (!list) return;
    list.replaceChildren();
    if (!state.tracks.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-card';
      empty.textContent = t('empty');
      list.append(empty);
    } else {
      state.tracks.forEach(track => list.append(trackCard(track)));
    }
    const demos = $('demoList');
    demos.replaceChildren();
    Core.DEMOS.forEach(definition => demos.append(trackCard(Core.createDemoTrack(definition))));
  }

  async function loadLibrary() {
    state.tracks = await Store.list();
    renderHome();
  }

  // Playback of a track: src/listening.js
  const {
    stopAudio, shiftOf, loadAudio, setListen, moveKey, loadPiece
  } = root.ManicoListening.create({
    showStatus: (...args) => showStatus(...args),
    audio, cancelCount: (...args) => cancelCount(...args), Core,
    currentTime: (...args) => currentTime(...args), Pitch,
    renderStudio: (...args) => renderStudio(...args), scheduleSave: (...args) => scheduleSave(...args),
    selected: (...args) => selected(...args), setAudioSpeed: (...args) => setAudioSpeed(...args),
    state, stopMicrophone: (...args) => stopMicrophone(...args),
    synthetic: (...args) => synthetic(...args), t: (...args) => t(...args), Transcriber,
    tuning: (...args) => tuning(...args)
  });

  function ensureTrackIntegrity(track) {
    track.settings = {
      tuning: '4', frets: 15, lookahead: 3, speed: 1, loopA: null, loopB: null,
      ...(track.settings || {})
    };
    let events = Core.normalizeEvents(track.events || [], track.duration || 0);
    let migrated = false;
    if (!track.demo && Number(track.analysisVersion || 0) < 2) {
      events = Core.stabilizeOctaves(events);
      track.analysisVersion = 2;
      migrated = true;
    }
    const open = (Core.TUNINGS[track.settings.tuning] || Core.TUNINGS['4']).open;
    events.forEach(event => {
      if (event.lockedPosition && !Core.positionMatchesMidi(event, open, track.settings.frets)) {
        event.lockedPosition = false;
        event.string = null;
        event.fret = null;
      }
    });
    track.events = Core.optimiseFingering(events, open, track.settings.frets);
    return migrated;
  }

  async function openTrack(id, demo = false) {
    stopAudio();
    const track = demo
      ? Core.createDemoTrack(Core.DEMOS.find(item => item.id === id) || Core.DEMOS[0])
      : await Store.get(id);
    if (!track) return;
    const migrated = ensureTrackIntegrity(track);
    if (demo) track.rhythm = Rhythm.steady(track.bpm, track.duration, track.beats || 4);
    state.track = track;
    state.currentIndex = 0;
    state.demoClock = 0;
    state.listen = 'mix';
    state.nextClick = null;
    if (track.audioBlob) loadAudio(track.settings.listen || 'mix');
    show('studio');
    renderStudio(true);
    startAnimation();
    // one after the other: the notes are read against the pulse, the chords against both
    ensureRhythm(track).then(() => ensureReader(track)).then(() => ensureChords(track));
    if (demo) loadPiece(track);
    if (migrated) {
      showStatus(t('migrated'));
      scheduleSave();
    }
  }

  // Readings that catch up when a saved track is opened: src/analysis.js
  const {
    ensureReader, ensureRhythm, readChords, ensureChords, rereadChords
  } = root.ManicoAnalysis.create({
    showStatus: (...args) => showStatus(...args),
    Chords, Core, persist: (...args) => persist(...args), Pitch, READER,
    renderStudio: (...args) => renderStudio(...args), Rhythm,
    scheduleSave: (...args) => scheduleSave(...args), state, t: (...args) => t(...args), Transcriber
  });

  // Where the playhead is in bars and beats: src/arrangement.js
  const {
    place, chordIndex, editChord, sectionIndex, editSection, printable, adjustRhythm,
    scheduleSave
  } = root.ManicoArrangement.create({
    showStatus: (...args) => showStatus(...args),
    Chords, Core, currentTime: (...args) => currentTime(...args),
    loadLibrary: (...args) => loadLibrary(...args), persist: (...args) => persist(...args),
    renderStudio: (...args) => renderStudio(...args), Rhythm, rhythmOf: (...args) => rhythmOf(...args),
    scoreOf: (...args) => scoreOf(...args), SECTION_KINDS, setTime: (...args) => setTime(...args),
    state, t: (...args) => t(...args)
  });

  function currentTime() {
    return synthetic(state.track) ? state.demoClock : (audio.currentTime || 0) * state.stretch;
  }

  function setTime(value) {
    if (!state.track) return;
    const time = Core.clamp(value, 0, state.track.duration || 0);
    if (synthetic(state.track)) {
      state.demoClock = time;
      state.currentIndex = Core.currentEventIndex(state.track.events, time, state.currentIndex);
      if (state.playing) scheduleDemo();
    } else {
      audio.currentTime = time / state.stretch;
    }
    state.nextClick = null;
    updatePlayback(true);
  }

  const selected = () => state.track?.events?.[state.currentIndex] || null;
  const preview = () => Core.previewWindow(state.track?.events || [], state.currentIndex, state.track?.settings?.lookahead || 3);

  function selectEvent(index, seek = true) {
    if (!state.track?.events?.length) return;
    state.currentIndex = Core.clamp(index, 0, state.track.events.length - 1);
    if (seek) setTime(state.track.events[state.currentIndex].start);
    renderStudio(true);
  }
  // The tablature above the fretboard: src/tablature.js
  const {
    rhythmOf, scoreOf, renderTimeline, clickTab
  } = root.ManicoTablature.create({
    $, Chords, currentTime: (...args) => currentTime(...args), preview: (...args) => preview(...args),
    selected: (...args) => selected(...args), selectEvent: (...args) => selectEvent(...args),
    setTime: (...args) => setTime(...args), state, stringName: (...args) => stringName(...args),
    t: (...args) => t(...args), tuning: (...args) => tuning(...args)
  });

  // The fretboard: src/fretboard.js
  const {
    renderFretboard
  } = root.ManicoFretboard.create({
    $, Core, preview: (...args) => preview(...args), state, tuning: (...args) => tuning(...args)
  });

  function populatePositionSelect(event) {
    const select = $('positionSelect');
    select.replaceChildren();
    if (!event) {
      select.disabled = true;
      return;
    }
    select.disabled = false;
    const candidates = Core.candidatePositions(event.midi, tuning().open, state.track.settings.frets);
    const auto = document.createElement('option');
    auto.value = 'auto';
    const autoPosition = event.string === null ? t('notPlayable') : `${stringName(event.string)} · ${event.fret}`;
    auto.textContent = `${t('automatic')} · ${autoPosition}`;
    select.append(auto);
    candidates.forEach(position => {
      const option = document.createElement('option');
      option.value = `${position.string}:${position.fret}`;
      option.textContent = `${stringName(position.string)} · ${position.fret}`;
      select.append(option);
    });
    select.value = event.lockedPosition ? `${event.string}:${event.fret}` : 'auto';
  }

  function renderSide() {
    const window = preview();
    const event = window.current;
    $('nowNote').textContent = event ? Core.noteName(event.midi) : '—';
    $('nowPosition').textContent = event && event.string !== null
      ? `${t('string')} ${stringName(event.string)} · ${t('fret')} ${event.fret}${event.lockedPosition ? ` · ${t('locked')}` : ''}`
      : t('notPlayable');
    $('confidenceLabel').textContent = event ? `${t('confidence')} ${Math.round((event.confidence || 0) * 100)}%` : '';

    const list = $('nextList');
    list.replaceChildren();
    window.upcoming.forEach((upcoming, index) => {
      const row = document.createElement('div');
      row.className = 'next-row';
      const order = document.createElement('span');
      order.className = 'order';
      order.textContent = index + 1;
      const name = document.createElement('b');
      name.textContent = Core.noteName(upcoming.midi);
      const position = document.createElement('span');
      position.textContent = upcoming.string === null ? '—' : `${stringName(upcoming.string)}${upcoming.fret}`;
      row.append(order, name, position);
      list.append(row);
    });

    $('noteSelect').value = event ? String(event.midi) : '';
    populatePositionSelect(event);
    $('noteStart').value = event ? event.start.toFixed(2) : '';
    $('noteEnd').value = event ? event.end.toFixed(2) : '';
    $('noteStart').disabled = !event;
    $('noteEnd').disabled = !event;
    $('noteDown').disabled = !event;
    $('noteUp').disabled = !event;
    $('deleteNote').disabled = !event || state.track.events.length <= 1;
    $('splitNote').disabled = !event || event.end - event.start < 0.12;
    $('mergeNote').disabled = !event || state.currentIndex >= state.track.events.length - 1;
    $('addNote').disabled = !state.track;

    const chord = state.track.chords?.[chordIndex()];
    $('chordLabel').textContent = chord ? Chords.nameOf(chord) : t('noChord');
    for (const id of ['chordDown', 'chordUp', 'chordKind', 'chordRemove']) $(id).disabled = !chord;
    const readable = Boolean(state.track.stems?.backing && state.track.rhythm) && !state.track.demo;
    $('chordsRead').disabled = !readable;
    const { score, bar } = place();
    const section = (state.track.sections || [])[sectionIndex()];
    if (section) {
      const first = Rhythm.barAt(score.rhythm, Rhythm.positionOf(score.rhythm, section.start + 0.01) - score.shift + 1e-6);
      $('sectionLabel').textContent = `${t(`kind_${section.kind}`)} · ${t('fromBar')} ${first + 1}`;
    } else $('sectionLabel').textContent = t('noSection');
    for (const id of ['sectionKind', 'sectionLoop', 'sectionRemove']) $(id).disabled = !section;
    $('barLabel').textContent = bar >= 0 ? `${t('bar')} ${bar + 1} · ${Rhythm.beatsIn(score.rhythm, bar)}/4` : '—';
    $('barFewer').disabled = bar < 0 || Rhythm.beatsIn(score.rhythm, bar) <= 1;
    $('barMore').disabled = bar < 0 || Rhythm.beatsIn(score.rhythm, bar) >= 12;
  }

  function renderLoop() {
    const { loopA, loopB } = state.track.settings;
    if (loopA !== null && loopB !== null) $('loopLabel').textContent = `A ${Core.formatTime(loopA)} — B ${Core.formatTime(loopB)}`;
    else if (loopA !== null) $('loopLabel').textContent = `A ${Core.formatTime(loopA)} — B …`;
    else if (loopB !== null) $('loopLabel').textContent = `A … — B ${Core.formatTime(loopB)}`;
    else $('loopLabel').textContent = t('noLoop');

    const duration = state.track.duration || audio.duration || 0;
    const markers = [['loopMarkerA', loopA], ['loopMarkerB', loopB]];
    markers.forEach(([id, value]) => {
      const marker = $(id);
      marker.hidden = value === null || !duration;
      if (!marker.hidden) marker.style.left = `${Core.clamp(value / duration * 100, 0, 100)}%`;
    });
    const bounds = Core.validLoopBounds(state.track.settings, duration);
    $('loopRange').hidden = !bounds || !duration;
    if (bounds && duration) {
      $('loopRange').style.left = `${bounds.start / duration * 100}%`;
      $('loopRange').style.width = `${(bounds.end - bounds.start) / duration * 100}%`;
    }
  }

  function renderStudio(full = false) {
    if (!state.track) return;
    if (document.activeElement !== $('trackTitle')) $('trackTitle').value = state.track.title;
    const origin = state.track.demo ? `${t('demo')} · ${Math.round(state.track.bpm)} BPM` : t(state.track.source === 'bass' ? 'isolatedLine' : 'importedLine');
    $('trackMeta').textContent = `${origin} · ${state.track.events.length} ${t('notes')} · ${tuning().label}`;
    const stems = Boolean(state.track.stems?.backing && state.track.stems?.bass);
    $('listenBlock').hidden = !stems;
    for (const [id, mode] of [['listenMix', 'mix'], ['listenBacking', 'backing'], ['listenBass', 'bass']]) {
      $(id).setAttribute('aria-pressed', String(state.listen === mode));
    }
    $('isolateBlock').hidden = stems || !state.separable || Boolean(state.track.demo) || !state.track.audioBlob;
    $('retranscribeBlock').hidden = Boolean(state.track.demo) || !state.track.audioBlob;
    const pulse = rhythmOf(state.track);
    $('tempoLabel').textContent = state.track.demo || state.track.rhythm
      ? `${Math.round(Rhythm.tempoOf(pulse))} BPM · ${pulse.perBar}/4` : t('findingBeat');
    $('meterToggle').textContent = pulse.perBar === 4 ? '3/4' : '4/4';
    const semitones = shiftOf(state.track);
    $('keyBlock').hidden = !state.track.audioBlob;
    $('practiceBlock').hidden = synthetic(state.track);
    $('keyLabel').textContent = semitones
      ? `${semitones > 0 ? '+' : '−'}${Math.abs(semitones)} ${t(Math.abs(semitones) === 1 ? 'semitone' : 'semitonesMany')}` : t('keyOriginal');
    $('keyDown').disabled = semitones <= -Pitch.RANGE;
    $('keyUp').disabled = semitones >= Pitch.RANGE;
    $('keyReset').disabled = !semitones;
    if (state.unsaved === state.track.id) showStatus(t('notSavedFailed'), true);
    else showStatus(state.track.demo ? t('demo') : t('saved'));
    $('tuningSelect').value = state.track.settings.tuning;
    $('fretsSelect').value = String(state.track.settings.frets);
    $('lookaheadSelect').value = String(state.track.settings.lookahead);
    $('speedSelect').value = String(state.track.settings.speed);
    renderPlayButton();
    renderTimeline();
    renderFretboard();
    renderSide();
    renderLoop();
    renderPerformance();
    if (full) updatePlayback(false);
  }

  function updatePlayback(force = false) {
    if (!state.track) return;
    const time = currentTime();
    const duration = state.track.duration || audio.duration || 0;
    $('seek').value = duration ? time / duration * 1000 : 0;
    $('clock').textContent = `${Core.formatTime(time)} / ${Core.formatTime(duration)}`;
    const index = Core.currentEventIndex(state.track.events, time, state.currentIndex);
    // what the side panel says about where the playhead is: the note, the chord, the section, the bar
    const where = `${chordIndex()}|${sectionIndex()}|${place().bar}`;
    if (index !== state.currentIndex || where !== state.where || force) {
      const note = index !== state.currentIndex || force;
      state.currentIndex = index;
      state.where = where;
      if (note) renderFretboard();
      renderSide();
    }
    renderTimeline();
    tickMetronome();
  }

  // Follows the clock while playing; a paused track is redrawn on demand instead of every frame.
  function startAnimation() {
    cancelAnimationFrame(state.animation);
    const frame = () => {
      if (!state.track) return;
      const bounds = Core.validLoopBounds(state.track.settings, state.track.duration || audio.duration || Infinity);
      if (state.playing && bounds && currentTime() >= bounds.end) setTime(bounds.start);
      updatePlayback(false);
      state.animation = state.playing ? requestAnimationFrame(frame) : 0;
    };
    frame();
  }

  // The sounds the app makes itself: src/sound.js
  const {
    scheduleDemo, wakeSynth, tickMetronome, cancelCount, countBar
  } = root.ManicoSound.create({
    audio, currentTime: (...args) => currentTime(...args),
    renderStudio: (...args) => renderStudio(...args), Rhythm, rhythmOf: (...args) => rhythmOf(...args),
    selected: (...args) => selected(...args), state, synthetic: (...args) => synthetic(...args)
  });

  async function togglePlay() {
    if (!state.track) return;
    if (state.counting) { // a second press while counting calls it off
      cancelCount();
      state.playing = false;
      renderStudio(false);
      return;
    }
    const bounds = Core.validLoopBounds(state.track.settings, state.track.duration || audio.duration || Infinity);
    if (!state.playing && bounds && (currentTime() < bounds.start || currentTime() >= bounds.end)) setTime(bounds.start);
    state.playing = !state.playing;
    if (synthetic(state.track)) {
      if (state.playing) { scheduleDemo(); startAnimation(); }
      else clearTimeout(state.demoTimer);
    } else if (state.track.audioBlob) {
      try {
        setAudioSpeed(state.track.settings.speed);
        if (state.playing && state.countIn) {
          const track = state.track;
          // Some browsers only let a page start sound from a press: the player is started and
          // stopped silently now, so that it may start by itself when the count is over.
          const at = audio.currentTime;
          state.priming = true;
          audio.muted = true;
          try {
            await audio.play();
            // the player says it has stopped a moment after being told to: wait for it to say so
            await new Promise(resolve => { audio.addEventListener('pause', resolve, { once: true }); audio.pause(); });
          } catch (error) { /* it will be tried again after the count */ }
          audio.muted = false;
          if (Math.abs(audio.currentTime - at) > 0.001) audio.currentTime = at;
          state.priming = false;
          renderStudio(false);
          await countBar();
          if (!state.playing || state.track !== track) return;
          await audio.play();
        } else if (state.playing) await audio.play();
        else audio.pause();
      } catch (error) {
        state.priming = false;
        audio.muted = false;
        state.playing = false;
      }
    } else {
      state.playing = false;
      alert(t('audioMissing'));
    }
    renderStudio(false);
  }

  // Corrections to the notes (pitch: src/editing.js
  const {
    recalc, changeMidi, changePosition, deleteCurrent, splitCurrent, changeTiming, mergeCurrent,
    addAtCursor, setLoop, clearLoop, setAudioSpeed
  } = root.ManicoEditing.create({
    $, audio, Core, currentTime: (...args) => currentTime(...args),
    renderLoop: (...args) => renderLoop(...args), renderSide: (...args) => renderSide(...args),
    renderStudio: (...args) => renderStudio(...args), scheduleSave: (...args) => scheduleSave(...args),
    selected: (...args) => selected(...args), state, tuning: (...args) => tuning(...args)
  });

  // Play along: src/microphone.js
  const {
    renderPerformance, startMicrophone, stopMicrophone
  } = root.ManicoMicrophone.create({
    $, Core, currentTime: (...args) => currentTime(...args), selected: (...args) => selected(...args),
    state, t: (...args) => t(...args), togglePlay: (...args) => togglePlay(...args)
  });

  // The files a track can be downloaded as: src/exporting.js
  const { exportTab, exportMidi, exportPdf, exportXml, exportProject } = root.ManicoExporting.create({
    Core, Chords, Sheet, state,
    printable: (...args) => printable(...args), rhythmOf: (...args) => rhythmOf(...args)
  });

  // Importing recordings: src/importer.js
  const {
    openImport, startImport, cancelImport, droppedFiles, inOrder, takeFiles
  } = root.ManicoImporter.create({
    showStatus: (...args) => showStatus(...args),
    $, closeModal: (...args) => closeModal(...args), Core,
    loadLibrary: (...args) => loadLibrary(...args), notSavedText: (...args) => notSavedText(...args),
    openModal: (...args) => openModal(...args), openTrack: (...args) => openTrack(...args), Pitch,
    readChords: (...args) => readChords(...args), READER,
    refreshStorage: (...args) => refreshStorage(...args), Rhythm, Separator,
    show: (...args) => show(...args), state, stopAudio: (...args) => stopAudio(...args), Store,
    t: (...args) => t(...args), Transcriber
  });

  function populate() {
    $('tuningSelect').innerHTML = Object.entries(Core.TUNINGS)
      .map(([key, item]) => `<option value="${key}">${item.label}</option>`).join('');
    $('fretsSelect').innerHTML = [12, 15, 18, 24]
      .map(value => `<option value="${value}">${value}</option>`).join('');
    $('lookaheadSelect').innerHTML = [2, 3, 4, 5]
      .map(value => `<option value="${value}">${value}</option>`).join('');
    $('speedSelect').innerHTML = [0.5, 0.65, 0.75, 0.85, 1, 1.1, 1.25]
      .map(value => `<option value="${value}">${Math.round(value * 100)}%</option>`).join('');
    $('noteSelect').innerHTML = Array.from({ length: 54 }, (_, index) => 23 + index)
      .map(midi => `<option value="${midi}">${Core.noteName(midi)}</option>`).join('');
  }

  function bind() {
    $('langIt').onclick = () => setLanguage('it');
    $('langEn').onclick = () => setLanguage('en');
    $('helpLink').onclick = event => {
      event.preventDefault();
      window.location.assign(state.lang === 'en' ? 'help-en.html' : 'help-it.html');
    };
    $('homeButton').onclick = () => { stopAudio(); state.track = null; show('home'); };
    $('importTop').onclick = () => $('fileInput').click();
    $('chooseFile').onclick = () => $('fileInput').click();
    $('fileInput').onchange = () => { takeFiles($('fileInput').files); $('fileInput').value = ''; };
    $('chooseFolder').onclick = () => $('folderInput').click();
    $('folderInput').onchange = () => {
      takeFiles(inOrder([...$('folderInput').files].map(file => ({ file, order: file.webkitRelativePath || file.name }))));
      $('folderInput').value = '';
    };
    $('batchSummary').onclick = () => { $('batchSummary').hidden = true; };
    $('startAnalysis').onclick = startImport;
    $('cancelAnalysis').onclick = cancelImport;
    $('sensitivity').oninput = event => { $('sensitivityValue').textContent = `${event.target.value}%`; };
    const drop = $('dropzone');
    drop.ondragover = event => { event.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = event => { event.preventDefault(); drop.classList.remove('over'); droppedFiles(event.dataTransfer).then(takeFiles); };
    $('backHome').onclick = () => { stopAudio(); state.track = null; show('home'); };
    $('playButton').onclick = togglePlay;
    $('tabStrip').onclick = clickTab;
    window.addEventListener('resize', () => { if (state.track && !$('studioView').hidden) renderTimeline(); });
    $('seek').oninput = event => setTime(Number(event.target.value) / 1000 * (state.track?.duration || 0));
    $('speedSelect').onchange = event => {
      state.track.settings.speed = Number(event.target.value);
      setAudioSpeed(state.track.settings.speed);
      scheduleSave();
      if (state.playing && synthetic(state.track)) scheduleDemo();
      state.nextClick = null;
    };
    $('tuningSelect').onchange = event => { state.track.settings.tuning = event.target.value; recalc(); };
    $('fretsSelect').onchange = event => { state.track.settings.frets = Number(event.target.value); recalc(); };
    $('lookaheadSelect').onchange = event => {
      state.track.settings.lookahead = Number(event.target.value);
      scheduleSave();
      renderStudio(true);
    };
    $('setLoopA').onclick = () => setLoop('A');
    $('setLoopB').onclick = () => setLoop('B');
    $('clearLoop').onclick = clearLoop;
    $('microphoneButton').onclick = startMicrophone;
    $('listenMix').onclick = () => setListen('mix');
    $('listenBacking').onclick = () => setListen('backing');
    $('listenBass').onclick = () => setListen('bass');
    for (const [id, mode] of [['isolateExisting', 'isolate'], ['retranscribeTrack', 'retranscribe']]) {
      $(id).onclick = () => {
        const track = state.track;
        if (!track?.audioBlob) return;
        if (state.playing) togglePlay();
        openImport(track.audioBlob, track, mode);
      };
    }
    $('barEarlier').onclick = () => adjustRhythm('earlier');
    $('barLater').onclick = () => adjustRhythm('later');
    $('tempoHalf').onclick = () => adjustRhythm('half');
    $('tempoDouble').onclick = () => adjustRhythm('double');
    $('meterToggle').onclick = () => adjustRhythm('meter');
    $('offBeat').onclick = () => adjustRhythm('offbeat');
    $('barFewer').onclick = () => adjustRhythm('fewer');
    $('barMore').onclick = () => adjustRhythm('more');
    $('keyDown').onclick = () => moveKey(-1);
    $('keyUp').onclick = () => moveKey(1);
    $('keyReset').onclick = () => moveKey(0);
    for (const [id, name] of [['countIn', 'countIn'], ['metronome', 'metronome']]) {
      try { state[name] = localStorage.getItem(`manico-${name}`) === '1'; } catch (error) {}
      $(id).checked = state[name];
      $(id).onchange = event => {
        state[name] = event.target.checked;
        state.nextClick = null;
        if (state[name]) wakeSynth(); // a press is what lets the page make sound
        try { localStorage.setItem(`manico-${name}`, state[name] ? '1' : '0'); } catch (error) {}
      };
    }
    $('chordDown').onclick = () => editChord('down');
    $('chordUp').onclick = () => editChord('up');
    $('chordKind').onclick = () => editChord('kind');
    $('chordAdd').onclick = () => editChord('add');
    $('chordRemove').onclick = () => editChord('remove');
    $('chordsRead').onclick = rereadChords;
    $('sectionAdd').onclick = () => editSection('add');
    $('sectionKind').onclick = () => editSection('kind');
    $('sectionLoop').onclick = () => editSection('loop');
    $('sectionRemove').onclick = () => editSection('remove');
    $('noteSelect').onchange = event => changeMidi(Number(event.target.value), true);
    $('positionSelect').onchange = event => changePosition(event.target.value);
    $('noteDown').onclick = () => changeMidi(-1);
    $('noteUp').onclick = () => changeMidi(1);
    $('deleteNote').onclick = deleteCurrent;
    $('splitNote').onclick = splitCurrent;
    $('noteStart').onchange = changeTiming;
    $('noteEnd').onchange = changeTiming;
    $('mergeNote').onclick = mergeCurrent;
    $('addNote').onclick = addAtCursor;
    $('exportTab').onclick = exportTab;
    $('exportMidi').onclick = exportMidi;
    $('exportPdf').onclick = exportPdf;
    $('exportXml').onclick = exportXml;
    $('exportProject').onclick = exportProject;
    $('trackTitle').onchange = event => { state.track.title = event.target.value.trim() || state.track.title; scheduleSave(); };
    audio.onplay = () => { if (state.priming) return; state.playing = true; renderStudio(false); startAnimation(); };
    audio.onpause = () => { if (state.switching || state.priming) return; state.playing = false; renderStudio(false); };
    audio.onended = () => { state.playing = false; setTime(0); renderStudio(false); };
    audio.onloadedmetadata = () => { if (state.track && !state.track.duration) state.track.duration = audio.duration * state.stretch; updatePlayback(true); };
    document.addEventListener('keydown', event => {
      if (!$('analysisModal').hidden) {
        if (event.key === 'Escape' && !$('cancelAnalysis').disabled) { event.preventDefault(); cancelImport(); }
        return;
      }
      if (['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName) || event.target.isContentEditable
        || event.ctrlKey || event.metaKey || event.altKey || $('studioView').hidden) return;
      // A focused button or link keeps Space and Enter for itself; arrows and loop keys still work.
      if (['BUTTON', 'A'].includes(event.target.tagName) && (event.code === 'Space' || event.key === 'Enter')) return;
      if (event.code === 'Space') { event.preventDefault(); togglePlay(); }
      else if (event.key === 'ArrowRight') selectEvent(state.currentIndex + 1);
      else if (event.key === 'ArrowLeft') selectEvent(state.currentIndex - 1);
      else if (event.key === '[') setLoop('A');
      else if (event.key === ']') setLoop('B');
    });
  }

  async function init() {
    state.lang = readLanguage();
    populate();
    bind();
    state.persistent = await Store.persist();
    state.separable = await Separator.available();
    await loadLibrary();
    await refreshStorage();
    applyLanguage();
    show('home');
  }

  init().catch(error => {
    $('fatalError').hidden = false;
    $('fatalError').textContent = error?.message || String(error);
    console.error(error);
  });
})(globalThis);

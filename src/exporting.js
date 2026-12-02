(function initManicoExporting(root) {
  'use strict';

  // The files a track can be downloaded as: tablature as text, MIDI, PDF, MusicXML, and the
  // whole project as JSON.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const { Core, Chords, Sheet, state, printable, rhythmOf } = app;

    function safeName(value) {
      return String(value || 'bass-line').trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'bass-line';
    }

    function download(name, text, type = 'text/plain') {
      const url = URL.createObjectURL(new Blob([text], { type }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 500);
    }

    function exportProject() {
      const track = state.track;
      const project = {
        manico: 6,
        version: Core.VERSION,
        title: track.title,
        duration: track.duration,
        settings: track.settings,
        transpose: track.transpose || 0,
        rhythm: rhythmOf(track),
        chords: (track.chords || []).map(chord => ({ ...chord, name: Chords.nameOf(chord) })),
        sections: track.sections || [],
        events: track.events.map(event => ({
          start: event.start, end: event.end, midi: event.midi, note: Core.noteName(event.midi),
          confidence: event.confidence, string: event.string, fret: event.fret,
          lockedPosition: event.lockedPosition, edited: event.edited
        }))
      };
      download(`${safeName(track.title)}.manico.json`, JSON.stringify(project, null, 2), 'application/json');
    }

    const track = () => state.track;
    const exportTab = () => download(`${safeName(track().title)}.txt`, Core.renderTab(track(), track().settings.tuning));
    const exportMidi = () => download(`${safeName(track().title)}.mid`, Core.renderMidi(track()), 'audio/midi');
    const exportPdf = () => download(`${safeName(track().title)}.pdf`, Sheet.pdf(printable(track()), rhythmOf(track())), 'application/pdf');
    const exportXml = () => download(`${safeName(track().title)}.musicxml`, Sheet.musicXML(printable(track()), rhythmOf(track())),
      'application/vnd.recordare.musicxml+xml');

    return { exportTab, exportMidi, exportPdf, exportXml, exportProject };
  }

  root.ManicoExporting = { create };
})(globalThis);

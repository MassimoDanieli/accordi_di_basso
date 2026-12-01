(function initManicoTablature(root) {
  'use strict';

  // The tablature above the fretboard, drawn on a canvas, and the clicks on it.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const {
      $, Chords, currentTime, preview, selected, selectEvent, setTime, state, stringName, t, tuning
    } = app;


    // The tablature above the fretboard, written as tablature is: a line per string with the
    // highest on top, fret numbers, bar lines, and under the staff the stems, beams and flags
    // that say how long each note lasts. A held note is written once; where it runs on into the
    // next beat or bar it is tied, never repeated. The sheet slides under a playhead that stays put.
    const TAB = { row: 22, top: 30, label: 34, stem: 30, score: null, key: '' };
    const CHORD_ROW = 20; // room above the bar numbers, taken only when there are chords to write
    const Rhythm = root.ManicoRhythm;

    /** The pulse of the open track: found in the recording, known for an exercise, or a plain guess until then. */
    function rhythmOf(track) {
      if (track.rhythm?.beats?.length >= 2) return track.rhythm;
      if (!track.fallbackRhythm) track.fallbackRhythm = Rhythm.steady(track.bpm || 120, track.duration || 60);
      return track.fallbackRhythm;
    }

    /** The written music for the open track, worked out again only when its notes or its pulse change. */
    function scoreOf(track) {
      const rhythm = rhythmOf(track);
      let sum = 0;
      for (const event of track.events) sum += event.start + event.end * 3;
      const odd = (rhythm.odd || []).map(item => `${item.bar}:${item.beats}`).join(',');
      const key = [track.id, track.events.length, sum.toFixed(3), rhythm.beats.length, rhythm.beats[0], rhythm.beats[1], rhythm.downbeat, rhythm.perBar, odd].join('|');
      if (TAB.key === key) return TAB.score;
      const { bars, barSlots, placed } = Rhythm.notate(rhythm, track.events);
      const symbols = [];
      const lastPiece = new Map();
      let fast = 0;
      [...bars.keys()].sort((left, right) => left - right).forEach(bar => {
        for (const piece of bars.get(bar)) {
          const symbol = { ...piece, bar, position: piece.at / Rhythm.DIVISION };
          if (symbol.tied) symbol.from = lastPiece.get(symbol.index);
          if (!symbol.rest) lastPiece.set(symbol.index, symbol.position);
          if (!symbol.rest && (symbol.value === 1 || symbol.slot % 2)) fast += 1;
          symbols.push(symbol);
        }
      });
      TAB.key = key;
      TAB.score = {
        rhythm, symbols, barSlots,
        shift: Rhythm.calibrate(rhythm, track.events),
        // Sixteenths need more room than eighths to stay readable.
        beatWidth: fast > placed.length * 0.05 ? 104 : 72,
        firstBar: bars.size ? Math.min(...bars.keys()) : 0,
        lastBar: bars.size ? Math.max(...bars.keys()) : 0
      };
      return TAB.score;
    }

    function tabLayout() {
      const canvas = $('tabStrip');
      const strings = tuning().open.length;
      const width = canvas.clientWidth || 600;
      const score = scoreOf(state.track);
      TAB.top = 30 + (state.track.chords?.length ? CHORD_ROW : 0);
      const staffBottom = TAB.top + (strings - 1) * TAB.row;
      return {
        canvas, strings, width, score, staffBottom,
        height: staffBottom + TAB.stem + 26,
        beatWidth: score.beatWidth * (width < 520 ? 0.8 : 1),
        playhead: Math.max(TAB.label + 50, Math.round(width * 0.25)),
        now: Rhythm.positionOf(score.rhythm, currentTime()) - score.shift,
        // The highest string is the top line, as on paper.
        y: string => TAB.top + (strings - 1 - string) * TAB.row
      };
    }

    function drawRest(context, value, x, layout) {
      const middle = (TAB.top + layout.staffBottom) / 2;
      context.lineWidth = 1.6;
      if (value >= 8) {
        // Whole and half rests: a block hanging from a line, or sitting on it.
        const line = layout.y(Math.min(layout.strings - 1, Math.ceil(layout.strings / 2)));
        context.fillRect(x - 6, value >= 16 ? line : line - 5, 12, 5);
      } else if (value >= 4) {
        context.beginPath();
        context.moveTo(x - 3, middle - 11);
        context.lineTo(x + 3, middle - 4);
        context.lineTo(x - 3, middle + 1);
        context.lineTo(x + 3, middle + 7);
        context.quadraticCurveTo(x - 5, middle + 5, x - 1, middle + 12);
        context.stroke();
      } else {
        const flags = value >= 2 ? 1 : 2;
        context.beginPath();
        context.moveTo(x + 4, middle - 8);
        context.lineTo(x - 2, middle + 9);
        context.stroke();
        for (let flag = 0; flag < flags; flag += 1) {
          context.beginPath();
          context.arc(x - 3 - flag, middle - 6 + flag * 6, 2.2, 0, Math.PI * 2);
          context.fill();
          context.beginPath();
          context.moveTo(x - 2 - flag, middle - 5 + flag * 6);
          context.lineTo(x + 3.5 - flag * 2, middle - 7 + flag * 6);
          context.stroke();
        }
      }
    }

    /** Stems, beams, flags and dots under the staff for the notes of one beat. */
    function drawRhythm(context, group, layout, x) {
      const top = layout.staffBottom + 12;
      const bottom = layout.staffBottom + TAB.stem;
      const beamed = group.length > 1 && group.every(symbol => symbol.value <= 3);
      context.lineWidth = 1.4;
      group.forEach((symbol, order) => {
        const at = Math.round(x(symbol.position)) + 0.5;
        if (symbol.value < 16) {
          context.beginPath();
          context.moveTo(at, symbol.value >= 8 ? bottom - 9 : top);
          context.lineTo(at, bottom);
          context.stroke();
        }
        if (symbol.value % 3 === 0) {
          context.beginPath();
          context.arc(at + 5, bottom - 4, 1.5, 0, Math.PI * 2);
          context.fill();
        }
        if (symbol.value > 3) return;
        const flags = symbol.value === 1 ? 2 : 1;
        if (!beamed) {
          for (let flag = 0; flag < flags; flag += 1) {
            context.beginPath();
            context.moveTo(at, bottom - flag * 5);
            context.quadraticCurveTo(at + 7, bottom - 3 - flag * 5, at + 7, bottom - 10 - flag * 5);
            context.stroke();
          }
          return;
        }
        // A sixteenth shares its second beam with a neighbouring sixteenth, or carries a stub towards its neighbour.
        if (symbol.value === 1) {
          const next = group[order + 1];
          const previous = group[order - 1];
          context.lineWidth = 3;
          context.beginPath();
          if (next && next.value === 1) { context.moveTo(at, bottom - 6); context.lineTo(Math.round(x(next.position)) + 0.5, bottom - 6); }
          else if (!(previous && previous.value === 1)) { context.moveTo(at, bottom - 6); context.lineTo(at + (previous ? -7 : 7), bottom - 6); }
          context.stroke();
          context.lineWidth = 1.4;
        }
      });
      if (beamed) {
        context.lineWidth = 3;
        context.beginPath();
        context.moveTo(Math.round(x(group[0].position)) + 0.5, bottom);
        context.lineTo(Math.round(x(group.at(-1).position)) + 0.5, bottom);
        context.stroke();
      }
    }

    function renderTimeline() {
      if (!state.track) return;
      const layout = tabLayout();
      const { canvas, strings, width, height, playhead, score, now, beatWidth, staffBottom } = layout;
      const ratio = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        canvas.style.height = `${height}px`;
      }
      const style = getComputedStyle(canvas);
      const color = name => style.getPropertyValue(name).trim();
      const mono = color('--mono') || 'monospace';
      const context = canvas.getContext('2d');
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.textBaseline = 'middle';
      context.textAlign = 'center';
      const events = state.track.events;
      const perBar = score.rhythm.perBar;
      const x = position => playhead + (position - now) * beatWidth;
      const from = now - (playhead + 60) / beatWidth;
      const to = now + (width - playhead + 60) / beatWidth;

      // Nothing of the sliding sheet is drawn under the string names.
      context.save();
      context.beginPath();
      context.rect(TAB.label, 0, width - TAB.label, height);
      context.clip();

      // The strings, then the bar lines with their numbers.
      context.lineWidth = 1;
      context.strokeStyle = color('--line-2');
      for (let string = 0; string < strings; string += 1) {
        context.beginPath();
        context.moveTo(0, layout.y(string) + 0.5);
        context.lineTo(width, layout.y(string) + 0.5);
        context.stroke();
      }
      context.font = `10px ${mono}`;
      const rhythm = score.rhythm;
      const time = currentTime();
      // the sections, by the bar each starts with
      const opening = new Map();
      for (const section of state.track.sections || []) {
        opening.set(Rhythm.barAt(rhythm, Rhythm.positionOf(rhythm, section.start + 0.01) - score.shift + 1e-6), t(`kind_${section.kind}`));
      }
      for (let bar = Math.max(score.firstBar, Rhythm.barAt(rhythm, from)); bar <= score.lastBar + 1; bar += 1) {
        const start = Rhythm.barStart(rhythm, bar);
        if (start > to) break;
        // The line sits a little before the first note of its bar, as it does in print.
        const line = Math.round(x(start) - beatWidth / Rhythm.DIVISION / 2 - 3) + 0.5;
        context.strokeStyle = color('--muted');
        context.lineWidth = 1.2;
        context.beginPath();
        context.moveTo(line, TAB.top);
        context.lineTo(line, staffBottom);
        context.stroke();
        if (bar >= 0 && bar <= score.lastBar) {
          const beats = Rhythm.beatsIn(rhythm, bar);
          context.textAlign = 'left';
          context.fillStyle = color('--faint');
          let label = String(bar + 1);
          if (beats !== perBar) label += ` · ${beats}/4`; // a bar of its own length says so
          context.fillText(label, line + 4, TAB.top - 14);
          if (opening.has(bar)) {
            const taken = context.measureText(label).width;
            context.fillStyle = color('--future');
            context.font = `700 10px ${mono}`;
            context.fillText(opening.get(bar).toUpperCase(), line + 10 + taken, TAB.top - 14);
            context.font = `10px ${mono}`;
          }
          context.textAlign = 'center';
        }
      }
      // The chords, over the beat each one starts on. The one sounding stays in sight until the next arrives.
      const chords = state.track.chords || [];
      if (chords.length) {
        context.textAlign = 'left';
        const sounding = Chords.indexAt(chords, time + 0.005);
        let free = -Infinity;
        for (let index = 0; index < chords.length; index += 1) {
          const chord = chords[index];
          let at = x(Rhythm.positionOf(rhythm, chord.start) - score.shift) - 4;
          if (at > width) break;
          const name = Chords.nameOf(chord);
          context.font = `${index === sounding ? 800 : 700} 13px ${mono}`;
          const wide = context.measureText(name).width;
          if (index === sounding) {
            const next = chords[index + 1] ? x(Rhythm.positionOf(rhythm, chords[index + 1].start) - score.shift) - 4 : Infinity;
            at = Math.max(at, Math.min(TAB.label + 6, next - wide - 8));
          }
          if (at + wide < TAB.label || at < free) continue;
          context.fillStyle = index === sounding ? color('--accent') : chord.end <= time ? color('--faint') : color('--paper');
          context.fillText(name, at, TAB.top - 14 - CHORD_ROW + 2);
          free = at + wide + 6;
        }
        context.textAlign = 'center';
        context.font = `10px ${mono}`;
      }
      // The playhead, behind the numbers.
      context.strokeStyle = color('--accent');
      context.lineWidth = 2;
      context.beginPath();
      context.moveTo(playhead, TAB.top - 8);
      context.lineTo(playhead, staffBottom + TAB.stem + 4);
      context.stroke();

      const symbols = score.symbols;
      let low = 0;
      let high = symbols.length;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (symbols[middle].position < from - perBar) low = middle + 1; else high = middle;
      }
      const upcoming = new Set(preview().upcoming.map(event => event.id));
      const current = selected();
      const toneOf = event => event === current ? color('--accent') : upcoming.has(event.id) ? color('--future')
        : event.end <= time ? color('--faint') : color('--paper');
      let group = [];
      let groupBeat = null;
      const flush = () => {
        if (!group.length) return;
        context.strokeStyle = context.fillStyle = color('--muted');
        drawRhythm(context, group, layout, x);
        group = [];
      };
      for (let index = low; index < symbols.length && symbols[index].position < to; index += 1) {
        const symbol = symbols[index];
        const at = x(symbol.position);
        const beat = Math.floor(symbol.position + 1e-6);
        if (symbol.rest) {
          flush();
          context.strokeStyle = context.fillStyle = color('--faint');
          // Long rests sit in the middle of the space they fill.
          drawRest(context, symbol.value, symbol.value >= 8 ? at + (symbol.value / Rhythm.DIVISION * beatWidth) / 2 - beatWidth / 8 : at, layout);
          continue;
        }
        if (beat !== groupBeat || symbol.value > 3) flush();
        groupBeat = beat;
        group.push(symbol);
        if (symbol.value > 3) flush();
        const event = events[symbol.index];
        if (!event) continue;
        const playable = event.string !== null && event.string !== undefined && event.string < strings;
        const row = playable ? layout.y(event.string) : TAB.top - 12;
        const tone = toneOf(event);
        if (symbol.tied) {
          // The same note still sounding: an arc from where it was last written, and in a new bar the fret again in brackets.
          const start = Math.max(x(symbol.from), TAB.label);
          context.strokeStyle = tone;
          context.globalAlpha = 0.7;
          context.lineWidth = 1.4;
          context.beginPath();
          context.moveTo(start + 7, row + 9);
          context.quadraticCurveTo((start + at) / 2, row + 17, at - (symbol.barStart ? 9 : 2), row + 9);
          context.stroke();
          context.globalAlpha = 1;
          if (!symbol.barStart) continue;
        }
        const text = playable ? (symbol.tied ? `(${event.fret})` : String(event.fret)) : '?';
        context.font = `${event === current ? 800 : 700} ${symbol.tied ? 12 : event === current ? 17 : 15}px ${mono}`;
        const half = context.measureText(text).width / 2 + 2;
        context.fillStyle = color('--panel');
        context.fillRect(at - half, row - 9, half * 2, 18);
        context.fillStyle = tone;
        context.globalAlpha = symbol.tied ? 0.75 : 1;
        context.fillText(text, at, row + 1);
        context.globalAlpha = 1;
      }
      flush();
      context.restore();

      // String names stay at the left edge.
      context.font = `700 12px ${mono}`;
      context.fillStyle = color('--muted');
      for (let string = 0; string < strings; string += 1) context.fillText(stringName(string), TAB.label / 2 - 2, layout.y(string) + 1);
      context.strokeStyle = color('--muted');
      context.lineWidth = 1.2;
      context.beginPath();
      context.moveTo(TAB.label - 4.5, TAB.top);
      context.lineTo(TAB.label - 4.5, staffBottom);
      context.stroke();
    }

    /** A click on a number selects that note; a click elsewhere on the sheet moves the playhead there. */
    function clickTab(event) {
      if (!state.track) return;
      const layout = tabLayout();
      const bounds = layout.canvas.getBoundingClientRect();
      const px = event.clientX - bounds.left;
      const py = event.clientY - bounds.top;
      if (px < TAB.label) return;
      const events = state.track.events;
      const chords = state.track.chords || [];
      if (chords.length && py < TAB.top - 22) {
        // on the row of the chords: to the start of the one clicked
        const clicked = layout.now + (px + 4 - layout.playhead) / layout.beatWidth + layout.score.shift;
        const index = Chords.indexAt(chords, Rhythm.timeOf(layout.score.rhythm, clicked));
        if (index >= 0) { setTime(chords[index].start); return; }
      }
      let best = -1;
      let distance = 14;
      for (const symbol of layout.score.symbols) {
        if (symbol.rest || symbol.tied) continue;
        const item = events[symbol.index];
        if (!item) continue;
        const dx = Math.abs(layout.playhead + (symbol.position - layout.now) * layout.beatWidth - px);
        const onRow = item.string === null || item.string === undefined || Math.abs(layout.y(item.string) - py) <= TAB.row / 2;
        if (onRow && dx < distance) { best = symbol.index; distance = dx; }
      }
      if (best >= 0) selectEvent(best);
      else setTime(Rhythm.timeOf(layout.score.rhythm, layout.now + layout.score.shift + (px - layout.playhead) / layout.beatWidth));
    }

    return {
      rhythmOf, scoreOf, renderTimeline, clickTab
    };
  }

  root.ManicoTablature = { create };
})(globalThis);

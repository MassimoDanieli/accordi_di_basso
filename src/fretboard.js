(function initManicoFretboard(root) {
  'use strict';

  // The fretboard: the neck drawn once per tuning and fret count, and the marker of the note being
  // played.
  // Part of the page script (src/app.js), which hands over what it shares through create().
  function create(app) {
    const {
      $, Core, preview, state, tuning
    } = app;

    function neckGeometry(strings, frets) {
      const width = 1400;
      const height = Math.max(430, 174 + strings * 64);
      const outerLeft = 24;
      const outerRight = 1376;
      const stringStart = 96;
      const nut = 164;
      const bridge = 1354;
      const rulerTop = 16;
      const rulerBottom = 70;
      const boardTop = 76;
      const boardBottom = height - 46;
      const stringTop = boardTop + 34;
      const stringBottom = boardBottom - 34;
      const topAt = () => boardTop;
      const bottomAt = () => boardBottom;
      const fretX = fret => nut + Core.fretPosition(fret, frets) * (bridge - nut);
      const fretCenter = fret => fret === 0
        ? (stringStart + nut) / 2
        : (fretX(fret - 1) + fretX(fret)) / 2;
      const stringY = string => {
        const display = strings - 1 - string;
        const ratio = strings <= 1 ? 0.5 : display / (strings - 1);
        return stringTop + (stringBottom - stringTop) * ratio;
      };
      return {
        width, height, outerLeft, outerRight, stringStart, nut, bridge,
        rulerTop, rulerBottom, boardTop, boardBottom,
        topAt, bottomAt, fretX, fretCenter, stringY
      };
    }

    function markerPoint(event, geometry, strings) {
      if (!event || event.string === null || event.fret === null) return null;
      const x = geometry.fretCenter(event.fret);
      return { x, y: geometry.stringY(event.string, x), key: `${event.string}:${event.fret}` };
    }

    function renderMarkerGroup(entries, point) {
      const current = entries.find(entry => entry.kind === 'current');
      const past = entries.find(entry => entry.kind === 'past');
      const anchor = current || entries.find(entry => entry.kind === 'future') || past;
      if (!anchor) return '';
      const event = anchor.event;
      const isCurrent = anchor.kind === 'current';
      const isPast = anchor.kind === 'past' && !current;
      const color = isPast ? 'var(--past)' : isCurrent ? 'var(--accent)' : 'var(--future)';
      const radius = isCurrent ? 31 : 25;
      const fill = isPast ? 'rgba(17,16,14,.72)' : color;
      const textColor = isCurrent ? '#211608' : isPast ? 'var(--past)' : '#10201b';
      let svg = `<g class="neck-marker ${anchor.kind}">`;
      svg += `<circle cx="${point.x}" cy="${point.y}" r="${radius + 8}" fill="none" stroke="${color}" stroke-opacity=".16" stroke-width="8"/>`;
      svg += `<circle cx="${point.x}" cy="${point.y}" r="${radius}" fill="${fill}" stroke="${color}" stroke-width="${isPast ? 4 : 2.5}"/>`;
      svg += `<text x="${point.x}" y="${point.y + 6}" text-anchor="middle" class="marker-note" fill="${textColor}">${Core.noteName(event.midi)}</text>`;

      const future = entries.filter(entry => entry.kind === 'future');
      future.forEach((entry, index) => {
        const offsetX = radius + 18 + index * 27;
        const badgeX = point.x + offsetX;
        const badgeY = point.y - radius - 10 - (index % 2) * 8;
        svg += `<line x1="${point.x + radius * 0.55}" y1="${point.y - radius * 0.55}" x2="${badgeX - 10}" y2="${badgeY + 3}" stroke="var(--future)" stroke-opacity=".55" stroke-width="1.5"/>`;
        svg += `<circle cx="${badgeX}" cy="${badgeY}" r="13" fill="var(--future)" stroke="#10201b" stroke-width="1.5"/>`;
        svg += `<text x="${badgeX}" y="${badgeY + 4.5}" text-anchor="middle" class="marker-order" fill="#10201b">${entry.order}</text>`;
      });
      svg += '</g>';
      return svg;
    }

    // The neck itself only depends on tuning and fret count, so it is drawn once per combination;
    // playback then rewrites just the markers on every note.
    const boardCache = { key: '', html: '' };

    function renderBoard(open, frets, geometry) {
      const key = `${open.join(',')}|${frets}`;
      if (boardCache.key === key) return boardCache.html;
      const strings = open.length;
      let html = `
        <defs>
          <linearGradient id="boardWood" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#efd7aa"/>
            <stop offset=".48" stop-color="#d9b77d"/>
            <stop offset="1" stop-color="#bd874f"/>
          </linearGradient>
          <linearGradient id="fretMetal" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stop-color="#5d5953"/>
            <stop offset=".42" stop-color="#f7f2e9"/>
            <stop offset="1" stop-color="#68625b"/>
          </linearGradient>
          <linearGradient id="stringMetal" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stop-color="#fbf8f0"/>
            <stop offset=".45" stop-color="#b9b0a4"/>
            <stop offset="1" stop-color="#706960"/>
          </linearGradient>
          <filter id="boardShadow" x="-10%" y="-20%" width="120%" height="150%">
            <feDropShadow dx="0" dy="14" stdDeviation="14" flood-color="#000" flood-opacity=".38"/>
          </filter>
          <filter id="noteGlow" x="-80%" y="-80%" width="260%" height="260%">
            <feDropShadow dx="0" dy="0" stdDeviation="8" flood-color="#f1b54a" flood-opacity=".72"/>
          </filter>
          <marker id="routeArrow" markerWidth="9" markerHeight="9" refX="7" refY="3.5" orient="auto">
            <path d="M0,0 L0,7 L8,3.5 z" fill="var(--future)" opacity=".75"/>
          </marker>
        </defs>`;

      const outerWidth = geometry.outerRight - geometry.outerLeft;
      const boardHeight = geometry.boardBottom - geometry.boardTop;

      html += `<g filter="url(#boardShadow)">`;
      html += `<rect x="${geometry.outerLeft}" y="${geometry.rulerTop}" width="${outerWidth}" height="${geometry.boardBottom - geometry.rulerTop}" rx="14" fill="#f3eee6" stroke="#856b52" stroke-width="2.5"/>`;
      html += `<path d="M ${geometry.outerLeft + 14} ${geometry.rulerBottom} H ${geometry.outerRight - 14}" stroke="#c4ad8e" stroke-width="2"/>`;
      html += `<rect x="${geometry.outerLeft}" y="${geometry.boardTop}" width="${outerWidth}" height="${boardHeight}" fill="url(#boardWood)"/>`;
      html += `<line x1="${geometry.stringStart}" y1="${geometry.boardTop}" x2="${geometry.stringStart}" y2="${geometry.boardBottom}" stroke="#72563e" stroke-opacity=".58" stroke-width="2"/>`;
      html += `<line x1="${geometry.outerLeft}" y1="${geometry.boardTop}" x2="${geometry.outerRight}" y2="${geometry.boardTop}" stroke="#fff8ec" stroke-opacity=".7" stroke-width="2"/>`;
      html += `<line x1="${geometry.outerLeft}" y1="${geometry.boardBottom}" x2="${geometry.outerRight}" y2="${geometry.boardBottom}" stroke="#5f422d" stroke-opacity=".72" stroke-width="3"/>`;

      for (let fret = 1; fret <= frets; fret += 1) {
        const x = geometry.fretX(fret);
        html += `<line x1="${x + 2}" y1="${geometry.boardTop}" x2="${x + 2}" y2="${geometry.boardBottom}" stroke="#5f554a" stroke-opacity=".34" stroke-width="5"/>`;
        html += `<line x1="${x}" y1="${geometry.boardTop}" x2="${x}" y2="${geometry.boardBottom}" stroke="url(#fretMetal)" stroke-width="3.5"/>`;
      }

      html += `<line x1="${geometry.nut}" y1="${geometry.boardTop}" x2="${geometry.nut}" y2="${geometry.boardBottom}" stroke="#2a241d" stroke-opacity=".35" stroke-width="12"/>`;
      html += `<line x1="${geometry.nut - 2}" y1="${geometry.boardTop}" x2="${geometry.nut - 2}" y2="${geometry.boardBottom}" stroke="#f4ead8" stroke-width="7"/>`;

      [3, 5, 7, 9, 12, 15, 17, 19, 21, 24].filter(fret => fret <= frets).forEach(fret => {
        const x = geometry.fretCenter(fret);
        const y = (geometry.boardTop + geometry.boardBottom) / 2;
        if (fret % 12 === 0) {
          html += `<circle cx="${x}" cy="${y - 29}" r="7.5" fill="#7d5d38" opacity=".55"/>`;
          html += `<circle cx="${x}" cy="${y + 29}" r="7.5" fill="#7d5d38" opacity=".55"/>`;
        } else {
          html += `<circle cx="${x}" cy="${y}" r="7.5" fill="#7d5d38" opacity=".55"/>`;
        }
      });

      open.forEach((openMidi, string) => {
        const y = geometry.stringY(string);
        const thickness = 1.7 + (strings - string) * 0.72;
        html += `<text x="${geometry.stringStart - 23}" y="${y + 7}" text-anchor="end" class="string-label" fill="#3a3026">${Core.noteName(openMidi).replace(/-?\d+$/, '')}</text>`;
        html += `<line x1="${geometry.stringStart}" y1="${y + 2}" x2="${geometry.bridge}" y2="${y + 2}" stroke="#4e4033" stroke-opacity=".44" stroke-width="${thickness + 2.2}"/>`;
        html += `<line x1="${geometry.stringStart}" y1="${y}" x2="${geometry.bridge}" y2="${y}" stroke="url(#stringMetal)" stroke-width="${thickness}"/>`;
      });
      html += `</g>`;

      const numberFrets = frets <= 18
        ? Array.from({ length: frets + 1 }, (_, index) => index)
        : [0, 1, 2, 3, 4, 5, 7, 9, 12, 15, 17, 19, 21, 24].filter(fret => fret <= frets);
      numberFrets.forEach(fret => {
        html += `<text x="${geometry.fretCenter(fret)}" y="52" text-anchor="middle" class="fret-number" fill="#5f554a">${fret}</text>`;
      });
      boardCache.key = key;
      boardCache.html = html;
      return html;
    }

    function renderFretboard() {
      const svg = $('fretboard');
      const open = tuning().open;
      const strings = open.length;
      const frets = state.track.settings.frets;
      const geometry = neckGeometry(strings, frets);
      const window = preview();
      svg.setAttribute('viewBox', `0 0 ${geometry.width} ${geometry.height}`);
      let neck = svg.querySelector('#neck');
      let markers = svg.querySelector('#markers');
      if (!neck || !markers) {
        svg.innerHTML = '<g id="neck"></g><g id="markers"></g>';
        neck = svg.querySelector('#neck');
        markers = svg.querySelector('#markers');
      }
      const previousKey = boardCache.key;
      const board = renderBoard(open, frets, geometry);
      if (previousKey !== boardCache.key || !neck.childNodes.length) neck.innerHTML = board;
      let html = '';

      // Only the note to play now: what comes next is read on the tablature above.
      const entries = window.current ? [{ event: window.current, kind: 'current', order: 0 }] : [];

      const groups = new Map();
      entries.forEach(entry => {
        const point = markerPoint(entry.event, geometry, strings);
        if (!point || entry.event.fret > frets) return;
        if (!groups.has(point.key)) groups.set(point.key, { point, entries: [] });
        groups.get(point.key).entries.push(entry);
      });
      groups.forEach(group => { html += renderMarkerGroup(group.entries, group.point); });

      markers.innerHTML = html;
    }

    return {
      renderFretboard
    };
  }

  root.ManicoFretboard = { create };
})(globalThis);

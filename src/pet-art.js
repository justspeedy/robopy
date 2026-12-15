// RoboPy pet "Pip": 6 evolution stages as inline SVG strings. Flat vector, 200x200 viewBox.
// Usage: el.innerHTML = petSvg(3, { mood: 'idle' | 'happy', label: 'Kid Pip' })
// Animation hooks (see pet.css): .pet-hop (hop), .pet-body (bob), .eyes (blink), .eyes-happy, .wing-flap, .aura-ring, .twinkle
export const C = { ink: '#1B1B3A', mint: '#2FD9B5', sun: '#FFC93C', brand: '#5B3DF5', cream: '#FFF8EC', pink: '#FF9DB5' };
export const STAGES = [
  { n: 1, id: 'egg',    minLevel: 1,  en: 'Egg',         de: 'Ei' },
  { n: 2, id: 'baby',   minLevel: 2,  en: 'Baby Pip',    de: 'Baby-Pip' },
  { n: 3, id: 'kid',    minLevel: 4,  en: 'Kid Pip',     de: 'Junger Pip' },
  { n: 4, id: 'teen',   minLevel: 5,  en: 'Teen Pip',    de: 'Teenie-Pip' },
  { n: 5, id: 'legend', minLevel: 7, en: 'Legend Pip',  de: 'Legendärer Pip' },
  { n: 6, id: 'master', minLevel: 11, en: 'Master Pip',  de: 'Meister-Pip' },
];
const ST = `stroke="${C.ink}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"`;
const NO = 'stroke="none"';
const el = (cx, cy, rx, ry, fill, extra = '') => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" ${extra}/>`;
const tube = (d, w) => `<path d="${d}" fill="none" stroke="${C.ink}" stroke-width="${w + 9}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${C.mint}" stroke-width="${w}" stroke-linecap="round"/>`;
const eyes = (xs, y, r = 7) =>
  `<g class="eyes" ${NO}>${xs.map(x => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${(r * 1.2).toFixed(1)}" fill="${C.ink}"/><circle cx="${(x + r * .35).toFixed(1)}" cy="${(y - r * .5).toFixed(1)}" r="${(r * .38).toFixed(1)}" fill="#fff"/>`).join('')}</g>` +
  `<g class="eyes-happy" fill="none" stroke-width="4.5">${xs.map(x => `<path d="M${x - r} ${y + 3} Q${x} ${y - r - 3} ${x + r} ${y + 3}"/>`).join('')}</g>`;
const cheeks = (xl, xr, y) => `<g ${NO} fill="${C.pink}" opacity=".9">${el(xl, y, 8, 5.5, C.pink)}${el(xr, y, 8, 5.5, C.pink)}</g>`;
const shine = (x, y, rx, ry, rot = -30) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${x} ${y})" fill="#fff" opacity=".38" ${NO}/>`;
const star = (cx, cy, R, r, fill, sw = 3) => {
  const p = []; for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r : R; p.push((cx + rr * Math.cos(a)).toFixed(1) + ',' + (cy + rr * Math.sin(a)).toFixed(1)); }
  return `<polygon points="${p.join(' ')}" fill="${fill}" stroke-width="${sw}"/>`;
};
const sparkle = (x, y, s = 1, delay = 0) => `<g transform="translate(${x} ${y}) scale(${s})"><path class="twinkle" style="animation-delay:${delay}s" d="M0 -12 Q2 -2 12 0 Q2 2 0 12 Q-2 2 -12 0 Q-2 -2 0 -12Z" fill="${C.sun}" stroke-width="3"/></g>`;
const wing = (d, lines, size, fill = C.brand) => `<g class="wing wing-l"><g class="wing-flap"><path d="${d}" fill="${fill}"/><path d="${lines}" fill="none" stroke-width="3" opacity=".55"/></g></g>` +
  `<g class="wing wing-r" transform="translate(200 0) scale(-1 1)"><g class="wing-flap"><path d="${d}" fill="${fill}"/><path d="${lines}" fill="none" stroke-width="3" opacity=".55"/></g></g>`;

const art = {
  1: () => `
    <path d="M100 30 C142 30 164 90 164 128 C164 160 136 180 100 180 C64 180 36 160 36 128 C36 90 58 30 100 30 Z" fill="${C.mint}"/>
    <g stroke-width="4"><circle cx="70" cy="82" r="9" fill="${C.sun}"/><circle cx="136" cy="98" r="11" fill="${C.sun}"/><circle cx="140" cy="146" r="6" fill="${C.sun}"/></g>
    ${shine(70, 58, 9, 18, 25)}
    <path d="M100 30 L91 52 L107 64 L95 82" fill="none" stroke-width="4"/>
    ${eyes([84, 116], 126, 6)}${cheeks(70, 130, 140)}
    <path d="M93 141 Q100 148 107 141" fill="none" stroke-width="4"/>`,
  2: () => `
    ${tube('M148 158 C176 164 184 138 172 128', 10)}
    ${el(78, 176, 15, 8, C.mint)}${el(122, 176, 15, 8, C.mint)}
    ${el(100, 128, 56, 50, C.mint)}
    ${el(100, 144, 30, 24, C.cream, NO)}
    ${shine(66, 112, 8, 16, 30)}
    ${cheeks(64, 136, 136)}${eyes([80, 120], 122, 7)}
    <path d="M91 136 Q100 145 109 136" fill="none" stroke-width="4"/>
    <path d="M50 104 L62 90 L74 106 L88 88 L100 106 L112 88 L126 106 L138 90 L150 104 C148 70 126 56 100 56 C74 56 52 70 50 104 Z" fill="${C.cream}"/>
    <path d="M70 76 Q76 66 86 64" fill="none" stroke="${C.ink}" stroke-width="3" opacity=".25"/>`,
  3: () => `
    ${tube('M138 156 C182 166 192 126 168 114', 12)}${`<circle cx="168" cy="112" r="10" fill="${C.sun}" stroke-width="4"/>`}
    ${el(76, 178, 17, 9, C.mint)}${el(124, 178, 17, 9, C.mint)}
    ${el(54, 136, 9, 15, C.mint, 'transform="rotate(25 54 136)"')}${el(146, 136, 9, 15, C.mint, 'transform="rotate(-25 146 136)"')}
    ${el(100, 134, 50, 44, C.mint)}${el(100, 148, 28, 24, C.cream, NO)}
    <path d="M64 62 L68 28 L90 50 Z" fill="${C.sun}"/><path d="M136 62 L132 28 L110 50 Z" fill="${C.sun}"/>
    ${el(100, 84, 48, 40, C.mint)}
    <g ${NO} fill="${C.sun}"><circle cx="90" cy="58" r="4"/><circle cx="104" cy="54" r="4"/><circle cx="116" cy="60" r="3.5"/></g>
    ${shine(74, 70, 8, 14, 35)}
    ${cheeks(62, 138, 100)}${eyes([80, 120], 86, 8)}
    <path d="M90 100 Q100 118 110 100 Z" fill="${C.ink}" stroke-width="4"/><ellipse cx="100" cy="108" rx="5" ry="3" fill="${C.pink}" ${NO}/>`,
  4: () => `
    ${wing('M68 118 C30 122 10 94 12 54 C28 64 38 68 48 78 C48 64 52 50 60 40 C64 60 68 74 74 90 Z', 'M68 106 L24 64 M70 108 L54 72', 1)}
    ${tube('M140 164 C188 176 198 120 170 100', 12)}<polygon points="160,98 188,88 178,114" fill="${C.sun}" stroke-width="4"/>
    ${el(80, 180, 17, 9, C.mint)}${el(120, 180, 17, 9, C.mint)}
    ${el(56, 138, 9, 15, C.mint, 'transform="rotate(20 56 138)"')}${el(144, 138, 9, 15, C.mint, 'transform="rotate(-20 144 138)"')}
    ${el(100, 138, 44, 44, C.mint)}${el(100, 152, 26, 26, C.cream, NO)}
    <polygon points="72,52 78,24 92,44" fill="${C.sun}"/><polygon points="90,42 100,12 112,42" fill="${C.sun}"/><polygon points="110,44 122,24 128,52" fill="${C.sun}"/>
    ${el(100, 80, 46, 38, C.mint)}${shine(76, 66, 8, 13, 35)}
    ${cheeks(64, 136, 96)}${eyes([82, 118], 82, 7)}
    <path d="M72 66 L90 71 M128 66 L110 71" fill="none" stroke-width="4"/>
    <path d="M88 98 Q100 108 112 98" fill="none" stroke-width="4"/><path d="M104 101 L109 100 L106 108 Z" fill="#fff" stroke-width="2.5"/>`,
  5: () => `
    <circle cx="100" cy="100" r="92" fill="${C.sun}" opacity=".28" ${NO}/>
    <circle class="aura-ring" cx="100" cy="100" r="92" fill="none" stroke="${C.sun}" stroke-width="5" stroke-dasharray="1 17" stroke-linecap="round"/>
    ${wing('M70 120 C22 126 4 90 10 40 C28 50 42 56 54 70 C54 52 60 36 70 26 C74 48 78 68 82 90 Z', 'M70 108 L22 56 M72 110 L58 66', 1)}
    ${tube('M140 166 C190 178 200 120 172 98', 13)}<polygon points="160,96 190,84 180,114" fill="${C.sun}" stroke-width="4"/>
    ${el(80, 182, 18, 9, C.mint)}${el(120, 182, 18, 9, C.mint)}
    ${el(55, 140, 10, 16, C.mint, 'transform="rotate(20 55 140)"')}${el(145, 140, 10, 16, C.mint, 'transform="rotate(-20 145 140)"')}
    ${el(100, 140, 46, 44, C.mint)}${el(100, 154, 28, 26, C.cream, NO)}${star(100, 154, 15, 7, C.sun)}
    ${el(100, 84, 46, 38, C.mint)}${shine(76, 70, 8, 13, 35)}
    <path d="M68 56 L74 22 L88 40 L100 12 L112 40 L126 22 L132 56 Z" fill="${C.sun}"/><circle cx="100" cy="42" r="5.5" fill="${C.brand}" stroke-width="3"/>
    ${cheeks(64, 136, 100)}${eyes([82, 118], 88, 7)}
    <path d="M72 72 L90 77 M128 72 L110 77" fill="none" stroke-width="4"/>
    <path d="M88 102 Q100 118 112 102 Z" fill="${C.ink}" stroke-width="4"/>
    ${sparkle(22, 150, 1.1, 0)}${sparkle(178, 54, .9, .6)}${sparkle(170, 164, .8, 1.2)}${sparkle(34, 40, .7, 1.8)}`,
  6: () => `
    <circle cx="100" cy="100" r="92" fill="#DDD5FF" opacity=".75" ${NO}/>
    <circle class="aura-ring" cx="100" cy="100" r="92" fill="none" stroke="${C.sun}" stroke-width="5" stroke-dasharray="1 15" stroke-linecap="round"/>
    <circle class="aura-ring rev" cx="100" cy="100" r="80" fill="none" stroke="${C.brand}" stroke-width="4" stroke-dasharray="1 13" stroke-linecap="round"/>
    ${wing('M70 122 C16 128 -2 84 8 28 C28 40 42 50 54 64 C56 44 62 28 72 16 C76 42 80 66 84 90 Z', 'M70 108 L20 52 M72 110 L58 62', 1, C.sun)}
    <path d="M64 112 C40 144 36 168 44 184 Q100 193 156 184 C164 168 160 144 136 112 Z" fill="${C.brand}"/>
    <g ${NO} fill="${C.sun}"><circle cx="58" cy="160" r="3.5"/><circle cx="148" cy="150" r="3.5"/><circle cx="52" cy="178" r="2.5"/><circle cx="154" cy="174" r="3"/></g>
    ${tube('M142 168 C192 180 202 122 174 100', 13)}<polygon points="162,98 192,86 182,116" fill="${C.sun}" stroke-width="4"/>
    ${el(80, 182, 18, 9, C.mint)}${el(120, 182, 18, 9, C.mint)}
    ${el(55, 140, 10, 16, C.mint, 'transform="rotate(20 55 140)"')}${el(145, 140, 10, 16, C.mint, 'transform="rotate(-20 145 140)"')}
    ${el(100, 140, 46, 44, C.mint)}${el(100, 154, 28, 26, C.cream, NO)}${star(100, 154, 15, 7, C.brand)}
    <path d="M70 62 C54 52 52 30 62 18 C64 38 76 48 86 52 Z" fill="${C.sun}"/><path d="M130 62 C146 52 148 30 138 18 C136 38 124 48 114 52 Z" fill="${C.sun}"/>
    ${el(100, 84, 46, 38, C.mint)}${shine(76, 70, 8, 13, 35)}
    <path d="M86 56 L100 46 L114 56 L100 68 Z" fill="${C.sun}" stroke-width="4"/><circle cx="100" cy="57" r="4" fill="${C.brand}" stroke-width="2.5"/>
    <ellipse cx="100" cy="14" rx="28" ry="7" fill="none" stroke="${C.ink}" stroke-width="12"/><ellipse class="halo" cx="100" cy="14" rx="28" ry="7" fill="none" stroke="${C.sun}" stroke-width="5"/>
    ${cheeks(64, 136, 100)}${eyes([82, 118], 88, 7)}
    <path d="M72 76 L90 79 M128 76 L110 79" fill="none" stroke-width="4"/>
    <path d="M89 103 Q100 113 111 103" fill="none" stroke-width="4"/>
    <g class="buddy"><rect x="8" y="148" width="30" height="26" rx="9" fill="${C.brand}" stroke-width="4"/><rect x="14" y="154" width="18" height="12" rx="5" fill="#fff" stroke="none"/><circle cx="20" cy="160" r="2.2" fill="${C.ink}" stroke="none"/><circle cx="27" cy="160" r="2.2" fill="${C.ink}" stroke="none"/><path d="M23 148 V141" fill="none" stroke-width="3"/><circle cx="23" cy="139" r="3.5" fill="${C.sun}" stroke-width="2.5"/></g>
    ${sparkle(178, 40, .9, .4)}${sparkle(176, 170, .8, 1.1)}${sparkle(30, 100, .7, 1.7)}`,
};

export function petSvg(stage, { mood = 'idle', label, standalone = false } = {}) {
  const s = STAGES[stage - 1];
  const name = String(label || s.en).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[ch]);
  const style = standalone ? `<style>${STANDALONE_CSS}</style>` : '';
  return `<svg ${standalone ? 'xmlns="http://www.w3.org/2000/svg" ' : ''}class="pet pet-s${stage}${mood === 'happy' ? ' is-happy' : ''}" viewBox="0 0 200 200" role="img" aria-label="${name}">${style}` +
    `<ellipse class="pet-shadow" cx="100" cy="186" rx="${stage === 1 ? 52 : 56}" ry="7" fill="${C.ink}" opacity=".14"/>` +
    `<g class="pet-hop"><g class="pet-body" ${ST}>${art[stage]()}</g></g></svg>`;
}

// ---- rank badges (by XP) ----
export const RANKS = [
  { id: 'bronze',  minLevel: 2, en: 'Bronze',  de: 'Bronze',  fill: '#E39A5B' },
  { id: 'silver',  minLevel: 4, en: 'Silver',  de: 'Silber',  fill: '#D5DAE8' },
  { id: 'gold',    minLevel: 5, en: 'Gold',    de: 'Gold',   fill: '#FFC93C' },
  { id: 'diamond', minLevel: 7, en: 'Diamond', de: 'Diamant', fill: '#8FE3FF' },
  { id: 'master',  minLevel: 11, en: 'Master',  de: 'Meister', fill: '#C9B8FF' },
];
// rank follows the pet level (same thresholds as the stages, egg = no badge)
export const rankFor = level => [...RANKS].reverse().find(r => level >= r.minLevel) || null;
export const stageFor = level => [...STAGES].reverse().find(s => level >= s.minLevel);
const chev = n => Array.from({ length: n }, (_, i) => { const y = 32 + (n - 1) * 5 - i * 10 - 3; return `<path d="M21 ${y + 7} L32 ${y} L43 ${y + 7}" fill="none" stroke="${C.ink}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`; }).join('');
export function rankSvg(id, { size = 64 } = {}) {
  const r = RANKS.find(x => x.id === id), S = `stroke="${C.ink}" stroke-width="4" stroke-linejoin="round"`;
  const shape = {
    bronze: `<circle cx="32" cy="32" r="26" fill="${r.fill}" ${S}/>${chev(1)}`,
    silver: `<polygon points="32,6 55,19 55,45 32,58 9,45 9,19" fill="${r.fill}" ${S}/>${chev(2)}`,
    gold: `<path d="M32 5 L55 13 V34 C55 46 44 55 32 60 C20 55 9 46 9 34 V13 Z" fill="${r.fill}" ${S}/>${chev(3)}`,
    diamond: `<polygon points="18,10 46,10 58,26 32,58 6,26" fill="${r.fill}" ${S}/><path d="M6 26 H58 M18 10 L24 26 L32 58 L40 26 L46 10 M24 26 L32 10 L40 26" fill="none" stroke="${C.ink}" stroke-width="2.5" stroke-linejoin="round"/>`,
    master: `<polygon points="32.0,3.0 40.4,11.7 52.5,11.5 52.3,23.6 61.0,32.0 52.3,40.4 52.5,52.5 40.4,52.3 32.0,61.0 23.6,52.3 11.5,52.5 11.7,40.4 3.0,32.0 11.7,23.6 11.5,11.5 23.6,11.7" fill="${r.fill}" ${S}/><path d="M19 41 L21 26 L27 33 L32 23 L37 33 L43 26 L45 41 Z" fill="${C.sun}" stroke="${C.ink}" stroke-width="3" stroke-linejoin="round"/>`,
  }[id];
  return `<svg xmlns="http://www.w3.org/2000/svg" class="rank rank-${id}" width="${size}" height="${size}" viewBox="0 0 64 64" role="img" aria-label="${r.en}">${shape}</svg>`;
}

export const STANDALONE_CSS = `
.pet-body,.pet-hop{transform-box:fill-box;transform-origin:50% 100%}
.pet-body{animation:pet-bob 3.2s ease-in-out infinite}
.eyes{transform-box:fill-box;transform-origin:center;animation:pet-blink 5s infinite}
.eyes-happy{display:none}.is-happy .eyes{display:none}.is-happy .eyes-happy{display:inline}
.wing-flap{transform-box:fill-box;transform-origin:85% 85%;animation:pet-flap 2.4s ease-in-out infinite}
.aura-ring{transform-box:fill-box;transform-origin:center;animation:pet-spin 30s linear infinite}
.twinkle{transform-box:fill-box;transform-origin:center;animation:pet-twinkle 2.4s ease-in-out infinite}
.aura-ring.rev{animation-direction:reverse;animation-duration:22s}
.buddy{transform-box:fill-box;transform-origin:50% 100%;animation:pet-bob 2.6s ease-in-out .4s infinite}
.halo{transform-box:fill-box;transform-origin:center;animation:pet-twinkle 3.6s ease-in-out infinite}
@keyframes pet-bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px) scale(1.015,.985)}}
@keyframes pet-blink{0%,92%,100%{transform:scaleY(1)}95%{transform:scaleY(.1)}}
@keyframes pet-flap{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(5deg)}}
@keyframes pet-spin{to{transform:rotate(360deg)}}
@keyframes pet-twinkle{0%,100%{transform:scale(.6);opacity:.6}50%{transform:scale(1.1);opacity:1}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

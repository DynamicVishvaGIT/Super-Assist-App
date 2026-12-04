/*
 * Builds src/theme/dark.generated.css from the colours used in every page's SCSS.
 * Run again after changing page colours:   node scripts/gen-dark-theme.js
 * Hand-written dark fixes belong in src/theme/dark.scss.
 */
const fs = require('fs');
const path = require('path');
const sass = require('sass');
const postcss = require('postcss');

const root = path.join(__dirname, '..', 'src');
const SKIP = ['calling'];                       // already a dark screen

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { return SKIP.includes(e.name) ? [] : walk(p); }
    return p.endsWith('.component.scss') || p.endsWith('.page.scss') ? [p] : [];
  });
}

// ---------- colour maths ----------
function toHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  if (!d) { return [0, 0, l]; }
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(h * 60 + 360) % 360, Math.min(1, s), l];
}
const css = (h, s, l, a) =>
  `hsla(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%, ${+a.toFixed(3)})`;

function parse(token) {
  if (token === 'white') { return [255, 255, 255, 1]; }
  if (token === 'black') { return [0, 0, 0, 1]; }
  if (token[0] === '#') {
    let x = token.slice(1);
    if (x.length < 6) { x = x.split('').map(c => c + c).join(''); }
    return [0, 2, 4].map(i => parseInt(x.substr(i, 2), 16)).concat(x.length === 8 ? parseInt(x.substr(6), 16) / 255 : 1);
  }
  const n = token.slice(token.indexOf('(') + 1, -1).split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
  return [n[0], n[1], n[2], n[3] === undefined || isNaN(n[3]) ? 1 : n[3]];
}

function dark(token, kind) {
  const [r, g, b, a] = parse(token);
  if ([r, g, b].some(isNaN)) { return token; }
  const [h, s, l] = toHsl(r, g, b);
  const grey = s < 0.25 || (l > 0.96 && s < 0.7);
  if (kind === 'bg') {
    if (l > 0.82) {
      if (grey) { return css(203, 0.24, 0.092 + (1 - l) * 0.75, a); }  // white -> #12191d, off-white a bit lighter
      return css(h, 0.38, 0.17, a);                                     // tinted (mint, soft red...)
    }
    if (l > 0.6 && s < 0.25) { return css(203, 0.15, 0.27, a); }
    return token;
  }
  if (kind === 'border') {
    if (l > 0.75) { return grey ? css(203, 0.18, 0.2, a) : css(h, 0.3, 0.28, a); }
    return token;
  }
  // text / icons
  if (l < 0.55 && s < 0.35) { return css(205, 0.14, Math.min(0.92, 0.93 - l * 0.55), a); }
  if (l < 0.45) { return css(h, Math.min(s, 0.7), 0.7, a); }
  return token;
}

const COLOR = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\b(?:white|black)\b(?!-)/g;
const map = (value, kind) => value.replace(COLOR, t => dark(t, kind));

function convert(decl) {
  const p = decl.prop, v = decl.value.replace(/\s*!important/, '');
  if (p === 'background') {
    if (v.includes('url(')) {
      const c = v.replace(/url\([^)]*\)/, '').match(COLOR);
      return [['background-image', 'none'], ...(c ? [['background-color', dark(c[0], 'bg')]] : [])];
    }
    if (v.includes('gradient(')) { return [['background-image', map(v, 'bg')]]; }
    return [['background-color', map(v, 'bg')], ['background-image', 'none']];
  }
  if (p === 'background-color' || p === 'background-image') { return v.includes('url(') ? [] : [[p, map(v, 'bg')]]; }
  if (/^border(-(top|right|bottom|left))?$/.test(p)) {
    const c = v.match(COLOR) || v.match(/transparent|currentColor/);
    return c ? [[p + '-color', map(c[0], 'border')]] : [];
  }
  if (/^border.*color$|^outline-color$/.test(p)) { return [[p, map(v, 'border')]]; }
  if (['color', 'fill', 'stroke', 'caret-color', '-webkit-text-fill-color'].includes(p)) { return [[p, map(v, 'text')]]; }
  if (p.startsWith('--') && COLOR.test(v)) {
    COLOR.lastIndex = 0;
    const kind = /border/.test(p) ? 'border' : /background|bg/.test(p) && !/activated|opacity/.test(p) ? 'bg'
      : /color/.test(p) ? 'text' : null;
    return kind ? [[p, map(v, kind)]] : [];
  }
  return [];
}

function build(file, tag) {
  const source = fs.readFileSync(file, 'utf8').replace(/^@import .*$/gm, '');
  const compiled = sass.compileString(source, { loadPaths: [path.dirname(file), root], logger: sass.Logger.silent }).css;
  const out = [];
  postcss.parse(compiled).walkRules(rule => {
    const parents = [];
    for (let n = rule.parent; n && n.type === 'atrule'; n = n.parent) {
      if (/keyframes/.test(n.name)) { return; }
      parents.unshift(`@${n.name} ${n.params}`);
    }
    const decls = [];
    rule.each(d => { if (d.type === 'decl') { decls.push(...convert(d)); } });
    if (!decls.length) { return; }
    const selectors = rule.selectors.flatMap(sel => {
      sel = sel.replace(/::ng-deep/g, '').trim();
      if (/^(:root|html)\b/.test(sel)) { return []; }
      if (!tag) { return [`html.sa-dark ${sel}`]; }
      if (sel.startsWith(':host')) { return [`html.sa-dark ${sel.replace(/^:host(\(([^)]*)\))?/, (m, a, inner) => tag + (inner || ''))}`]; }
      if (sel.startsWith('body')) { return [`html.sa-dark ${sel}`]; }
      // ion-modal: inline sheets are moved out of their page by Ionic
      return [`html.sa-dark ${tag} ${sel}`, `html.sa-dark ion-modal ${sel}`];
    });
    if (!selectors.length) { return; }
    let text = `${selectors.join(',')}{${decls.map(([p, v]) => `${p}:${v}!important`).join(';')}}`;
    parents.reverse().forEach(at => { text = `${at}{${text}}`; });
    out.push(text);
  });
  return out.join('\n');
}

let result = '/* GENERATED by scripts/gen-dark-theme.js - do not edit by hand */\n';
for (const file of walk(path.join(root, 'app'))) {
  const ts = file.replace(/\.scss$/, '.ts');
  const tag = fs.existsSync(ts) && (fs.readFileSync(ts, 'utf8').match(/^\s*selector:\s*['"]([\w-]+)['"]/m) || [])[1];
  if (!tag) { continue; }
  result += `\n/* ${path.relative(root, file)} */\n${build(file, tag)}\n`;
}
result += `\n/* global.scss */\n${build(path.join(root, 'global.scss'), null)}\n`;
fs.writeFileSync(path.join(root, 'theme', 'dark.generated.css'), result);
console.log('dark theme written:', result.length, 'chars');

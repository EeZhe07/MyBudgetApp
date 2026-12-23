import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { darkColors, lightColors, palettes, savedTheme, themeScheme } from '../lib/theme-colors.js';
import { pastelSwatches } from '../lib/budget-icons.js';

const shape = value => value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, shape(value[key])])) : null;

// #RRGGBB, #RRGGBBAA and rgba() as [r, g, b, alpha].
function parse(color) {
  if (color.startsWith('rgba')) return color.match(/[\d.]+/g).map(Number);
  const hex = color.length === 4 ? color.replace(/[^#]/g, '$&$&') : color;
  return [1, 3, 5, 7].map(at => at < hex.length ? parseInt(hex.slice(at, at + 2), 16) : 255)
    .map((part, index) => index === 3 ? part / 255 : part);
}

const over = (top, below) => {
  const [r, g, b, alpha] = parse(top);
  const base = parse(below);
  return '#' + [r, g, b].map((part, index) => Math.round(part * alpha + base[index] * (1 - alpha)).toString(16).padStart(2, '0')).join('');
};

const luminance = color => parse(color).slice(0, 3).map(part => part / 255)
  .map(part => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)
  .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);

const contrast = (one, two) => {
  const [low, high] = [luminance(one), luminance(two)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
};

// Every text or icon colour, by the background it is drawn on.
const textPairs = {
  paper: ['ink', 'muted', 'action', 'danger', 'expense', 'income'],
  surface: ['ink', 'muted', 'action', 'danger', 'green', 'warn', 'expense', 'income', 'transfer', 'systemHint'],
  sheet: ['ink', 'muted', 'action', 'danger', 'expense', 'income'],
  field: ['ink', 'muted'],
  well: ['ink', 'muted', 'action'],
  raised: ['ink', 'action'],
  mint: ['ink', 'muted', 'action', 'danger', 'green'],
  feature: ['ink', 'muted', 'action', 'danger', 'green', 'warn'],
  blush: ['ink', 'muted', 'action', 'danger', 'green'],
  peach: ['ink', 'muted', 'action', 'danger', 'green'],
  inboxRow: ['ink', 'muted', 'action'],
  dueRow: ['ink', 'muted', 'action', 'danger'],
  lavender: ['ink', 'muted', 'action'],
  action: ['onFill', 'onAlert'],
  danger: ['onFill'],
  disabled: ['muted'],
  segment: ['muted'],
  periodSegment: ['muted'],
  accountCard: ['ink', 'muted', 'danger'],
  homePanel: ['ink', 'muted', 'action', 'danger'],
  coverInset: ['ink', 'muted', 'action', 'danger'],
  coverWell: ['muted', 'income', 'danger'],
  planCover: ['ink', 'muted', 'action', 'danger'],
  planPanel: ['ink', 'muted', 'action', 'danger'],
};

const washText = {
  nav: ['muted', 'action'], home: ['ink', 'muted', 'action'], assets: ['ink', 'muted', 'action', 'green'], stats: ['ink', 'muted', 'action'],
};

function textChecks(colors) {
  const checks = Object.entries(textPairs).flatMap(([below, tops]) => tops.map(top => [top + ' on ' + below, colors[top], colors[below]]));
  for (const [name, tops] of Object.entries(washText)) {
    for (const top of tops) {
      // The grid is drawn over the wash, so text can sit on a grid line at either end of it.
      for (const wash of colors.washes[name]) {
        const line = over(colors.gridLine + Math.round(colors.gridOpacity * 255).toString(16).padStart(2, '0'), wash);
        checks.push([top + ' on the ' + name + ' cover', colors[top], wash]);
        if (name !== 'nav') checks.push([top + ' on the ' + name + ' cover grid', colors[top], line]);
      }
    }
  }
  for (const [name, { fill, ink }] of Object.entries(colors.swatches)) {
    checks.push([name + ' ink on its fill', ink, fill], ['ink on ' + name, colors.ink, fill], ['action on ' + name, colors.action, fill]);
    // The chosen category tile is tinted with its own ink.
    checks.push(['ink on a chosen ' + name + ' tile', colors.ink, over(ink + '14', colors.surface)]);
  }
  checks.push(['danger on the delete button', colors.danger, over(colors.dangerSoft, colors.surface)]);
  for (const photo of ['#000000', '#FFFFFF']) {
    checks.push(['ink on a photo caption', colors.ink, over(colors.photoCaption, photo)], ['muted on a photo caption', colors.muted, over(colors.photoCaption, photo)]);
  }
  return checks;
}

test('both palettes have the same colours, and every icon colour has a swatch', () => {
  assert.deepEqual(shape(darkColors), shape(lightColors));
  for (const { swatches } of Object.values(palettes)) assert.deepEqual(Object.keys(swatches), Object.keys(pastelSwatches));
});

test('light colours are the ones the app had before dark mode', () => {
  assert.deepEqual(lightColors, {
    paper: '#FBF5ED', surface: '#FFFDF9', ink: '#342D32', muted: '#645B60', line: '#E7DCD1',
    action: '#22594F', danger: '#9F3A43', green: '#396348', warn: '#A4462F', onFill: '#FFFDF9',
    blush: '#F8E2DE', peach: '#FBE7CF', lavender: '#EDE4F4', mint: '#E1EFE5',
    sheet: '#FBF5ED', field: '#FBF5ED', well: '#FBF5ED', raised: '#FFFDF9', cardLine: '#E7DCD1',
    expense: '#C84B31', income: '#1E6F50', transfer: '#5C6B73',
    disabled: '#EDE1D7', segment: '#F0E7DF', periodSegment: '#F1E6DB',
    switchOff: '#D8CBBD', switchOn: '#8FBAB1', switchThumb: '#FFFDF9', systemHint: undefined,
    overlay: '#2F29266E', chatOverlay: '#2F292655', alertOverlay: 'rgba(0,0,0,0.6)',
    dangerSoft: 'rgba(239, 68, 68, 0.2)', onAlert: '#FFF',
    homeCover: '#F7D8AF', homeCoverLine: '#E9C5A6', homePanel: '#FFF9ED', homePanelLine: '#FFFAEB',
    homeShadow: '#6D4931', navLine: '#FFFEFC', navShadow: '#685344',
    coverInset: '#FFFDF9', coverWell: '#FBF5ED', coverLine: '#E7DCD1',
    inboxRow: '#F8E2DE', dueRow: '#FBE7CF', feature: '#E1EFE5',
    accountCard: '#FCFBF9', coverRule: '#E9D2B8',
    photoCaption: 'rgba(255,253,249,0.92)', photoCaptionLine: '#FFFDF9',
    planCover: '#E8F1F1', planPanel: '#EFF4F4', planTrack: '#CADADA', planMiniTrack: '#E5EEEE',
    flaggedLine: '#E4B7A0', tngDot: '#3679B0', maybankDot: '#B28114',
    washes: { nav: ['#E9E1D8', '#FFFEFB'], home: ['#F4CCAB', '#FFE9BE'], assets: ['#D1E6D7', '#F1F3DE'], stats: ['#E2EEE3', '#FFF0D9'] },
    gridLine: '#FFFFFF', gridOpacity: 0.42,
    swatches: {
      sage: { fill: '#E1EEE2', ink: '#28533F' }, peach: { fill: '#F8E0D6', ink: '#874435' },
      lavender: { fill: '#EEE5F3', ink: '#634676' }, ochre: { fill: '#F9EBC6', ink: '#725317' },
      slate: { fill: '#DDEAF2', ink: '#31566D' }, sand: { fill: '#F0E9DD', ink: '#625549' },
    },
    chart: {
      expense: ['#DD957C', '#E9BE73', '#B79BC0', '#80ADA9', '#A9BA89', '#C78099', '#A8ABBC'],
      income: ['#75AD99', '#8DAFC4', '#C2B381', '#A69EC2', '#D8A08D', '#88BAAF', '#ABB5AF'],
      accounts: ['#BD684F', '#659176', '#7D6FA4', '#658AA4', '#AC793D'],
    },
  });
});

test('dark text and icons are at least 4.5:1 on every background they are used on', () => {
  const low = textChecks(darkColors).map(([name, top, below]) => [name, contrast(top, below)]).filter(([, ratio]) => ratio < 4.5);
  assert.deepEqual(low, []);
});

test('dark chart colours are at least 3:1 on a card', () => {
  const { chart, surface, tngDot, maybankDot } = darkColors;
  for (const color of [...Object.values(chart).flat(), tngDot, maybankDot]) {
    assert.ok(contrast(color, surface) >= 3, color + ' is ' + contrast(color, surface).toFixed(2));
  }
});

test('an unknown saved theme follows the phone', () => {
  for (const choice of ['system', 'light', 'dark']) assert.equal(savedTheme(choice), choice);
  for (const value of [null, undefined, '', 'Dark', 'sepia', 'toString', {}]) assert.equal(savedTheme(value), 'system');
  assert.equal(themeScheme('dark', 'light'), 'dark');
  assert.equal(themeScheme('light', 'dark'), 'light');
  assert.equal(themeScheme('system', 'dark'), 'dark');
  assert.equal(themeScheme('system', 'light'), 'light');
  assert.equal(themeScheme('system', null), 'light');
});

const root = new URL('../', import.meta.url);
const sources = ['App.js', 'widget-task-handler.js', ...['screens', 'widgets'].flatMap(folder =>
  readdirSync(new URL(folder, root)).map(name => folder + '/' + name))].map(path => [path, readFileSync(new URL(path, root), 'utf8')]);

test('screens and widgets take every colour from the palettes', () => {
  // Nothing needs an exception today. If something does, list it here with the reason.
  const allowed = new Set();
  const loose = sources.flatMap(([path, source]) =>
    [...source.matchAll(/#[0-9A-Fa-f]{3,8}\b|\b(?:rgb|hsl)a?\([^)]*\)|(?<=["'])(?:white|black|gr[ae]y|red|green|blue)(?=["'])/g)]
      .map(([color]) => path + ' ' + color)).filter(use => !allowed.has(use));
  assert.deepEqual(loose, []);
});

test('every colour name a screen uses is in the palette, and none is left over', () => {
  const used = new Set();
  for (const [path, source] of sources) {
    for (const [, name] of source.matchAll(/\bcolors\.(\w+)/g)) {
      assert.ok(Object.hasOwn(lightColors, name), path + ' uses ' + name);
      used.add(name);
    }
  }
  assert.deepEqual(Object.keys(lightColors).filter(name => !used.has(name)), []);
});

test('the splash screen turns into the first page without a colour change', () => {
  const { expo } = JSON.parse(readFileSync(new URL('app.json', root), 'utf8'));
  const [, splash] = expo.plugins.find(plugin => plugin[0] === 'expo-splash-screen');
  assert.equal(expo.userInterfaceStyle, 'automatic');
  assert.equal(splash.dark.backgroundColor, darkColors.paper);
});

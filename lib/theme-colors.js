// Every colour in the app, once for light and once for dark. Plain data, so the tests can read it.
// Both palettes have the same keys. Screens get theirs from screens/theme.js; widgets import it here.

export const lightColors = {
  paper: '#FBF5ED', surface: '#FFFDF9', ink: '#342D32', muted: '#645B60', line: '#E7DCD1',
  action: '#22594F', danger: '#9F3A43', green: '#396348', warn: '#A4462F',
  // Text and icons on an action or danger fill.
  onFill: '#FFFDF9',
  blush: '#F8E2DE', peach: '#FBE7CF', lavender: '#EDE4F4', mint: '#E1EFE5',
  expense: '#C84B31', income: '#1E6F50', transfer: '#5C6B73',

  // Layers. Light tells them apart by outline, dark by brightness: a bottom sheet over the page, a text
  // field on a sheet, a pill or icon square inside a card, the chosen part of a switcher, a card's edge.
  sheet: '#FBF5ED', field: '#FBF5ED', well: '#FBF5ED', raised: '#FFFDF9', cardLine: '#E7DCD1',

  // Controls
  disabled: '#EDE1D7', segment: '#F0E7DF', periodSegment: '#F1E6DB',
  switchOff: '#D8CBBD', switchOn: '#8FBAB1', switchThumb: '#FFFDF9',
  // For the inputs that leave their placeholder to Android. It picks a readable colour in light.
  systemHint: undefined,

  // Behind sheets and dialogs
  overlay: '#2F29266E', chatOverlay: '#2F292655', alertOverlay: 'rgba(0,0,0,0.6)',
  dangerSoft: 'rgba(239, 68, 68, 0.2)', onAlert: '#FFF',

  // Home
  homeCover: '#F7D8AF', homeCoverLine: '#E9C5A6', homePanel: '#FFF9ED', homePanelLine: '#FFFAEB',
  homeShadow: '#6D4931', navLine: '#FFFEFC', navShadow: '#685344',
  // Inside a banner: a panel, a box on the panel, and its lines and empty tracks
  coverInset: '#FFFDF9', coverWell: '#FBF5ED', coverLine: '#E7DCD1',
  // Rows on Home for waiting drafts and card payments, and the payment capture card in Settings
  inboxRow: '#F8E2DE', dueRow: '#FBE7CF', feature: '#E1EFE5',
  // Assets and account pages
  accountCard: '#FCFBF9', coverRule: '#E9D2B8',
  photoCaption: 'rgba(255,253,249,0.92)', photoCaptionLine: '#FFFDF9',
  // Budget
  planCover: '#E8F1F1', planPanel: '#EFF4F4', planTrack: '#CADADA', planMiniTrack: '#E5EEEE',
  // Import review
  flaggedLine: '#E4B7A0',
  // Dots beside account names
  tngDot: '#3679B0', maybankDot: '#B28114',

  // Printed covers: the gradient runs from the first colour to the second and back.
  washes: {
    nav: ['#E9E1D8', '#FFFEFB'], home: ['#F4CCAB', '#FFE9BE'],
    assets: ['#D1E6D7', '#F1F3DE'], stats: ['#E2EEE3', '#FFF0D9'],
  },
  gridLine: '#FFFFFF', gridOpacity: 0.42,

  // Icon badges for accounts, categories and goals. Their names are in budget-icons.js.
  swatches: {
    sage: { fill: '#E1EEE2', ink: '#28533F' }, peach: { fill: '#F8E0D6', ink: '#874435' },
    lavender: { fill: '#EEE5F3', ink: '#634676' }, ochre: { fill: '#F9EBC6', ink: '#725317' },
    slate: { fill: '#DDEAF2', ink: '#31566D' }, sand: { fill: '#F0E9DD', ink: '#625549' },
  },

  // Slices, in the order they are used
  chart: {
    expense: ['#DD957C', '#E9BE73', '#B79BC0', '#80ADA9', '#A9BA89', '#C78099', '#A8ABBC'],
    income: ['#75AD99', '#8DAFC4', '#C2B381', '#A69EC2', '#D8A08D', '#88BAAF', '#ABB5AF'],
    accounts: ['#BD684F', '#659176', '#7D6FA4', '#658AA4', '#AC793D'],
  },
};

// Black pages, charcoal cards without outlines, and one flat jade banner per screen, the green of the
// kopi cup. Other colour is kept for meaning: mint can be tapped or is money in, red is late, owed or spent.
export const darkColors = {
  paper: '#000000', surface: '#1C1C1C', ink: '#F5F5F5', muted: '#B4B4B4', line: '#2C2C2C',
  action: '#7ED6BC', danger: '#FF9090', green: '#7ED6BC', warn: '#F5B27A',
  onFill: '#06201A',
  blush: '#2C2C2C', peach: '#242424', lavender: '#0E4035', mint: '#123B31',
  // Money out in a list is plain: its minus sign says enough, and rows of red read as a warning.
  expense: '#F5F5F5', income: '#7ED6BC', transfer: '#B4B4B4',

  sheet: '#141414', field: '#1C1C1C', well: '#2C2C2C', raised: '#333333', cardLine: '#1C1C1C',

  disabled: '#2C2C2C', segment: '#1C1C1C', periodSegment: '#1C1C1C',
  switchOff: '#3D3D3D', switchOn: '#2A7563', switchThumb: '#C8C8C8',
  systemHint: '#B4B4B4',

  overlay: '#000000B3', chatOverlay: '#000000B3', alertOverlay: 'rgba(0,0,0,0.7)',
  dangerSoft: 'rgba(255, 144, 144, 0.16)', onAlert: '#06201A',

  homeCover: '#0E4035', homeCoverLine: '#0E4035', homePanel: '#0E4035', homePanelLine: '#0E4035',
  homeShadow: '#00000000', navLine: '#2C2C2C', navShadow: '#000000',
  coverInset: '#092C24', coverWell: '#092C24', coverLine: '#1E5E50',
  inboxRow: '#1C1C1C', dueRow: '#1C1C1C', feature: '#1C1C1C',
  accountCard: '#1C1C1C', coverRule: '#2A6B5C',
  photoCaption: 'rgba(0,0,0,0.8)', photoCaptionLine: '#00000000',
  planCover: '#0E4035', planPanel: '#0E4035', planTrack: '#2A6B5C', planMiniTrack: '#1E5E50',
  flaggedLine: '#A8703F',
  tngDot: '#6BA9DB', maybankDot: '#E3B341',

  washes: {
    nav: ['#1C1C1C', '#1C1C1C'], home: ['#0E4035', '#0E4035'],
    assets: ['#0E4035', '#0E4035'], stats: ['#0E4035', '#0E4035'],
  },
  gridLine: '#FFFFFF', gridOpacity: 0,

  swatches: {
    sage: { fill: '#17392C', ink: '#8FDDB4' }, peach: { fill: '#43261B', ink: '#FFB59A' },
    lavender: { fill: '#32264C', ink: '#CDB6FA' }, ochre: { fill: '#3B2F10', ink: '#F0CD6E' },
    slate: { fill: '#17324A', ink: '#9CCBF5' }, sand: { fill: '#333333', ink: '#D6D0C8' },
  },

  // The last expense and income colours are grey on purpose: they are nearly always "Other categories".
  // Ordered so that neighbouring slices stay apart for red-green colour blindness.
  chart: {
    expense: ['#F2A07B', '#4F8FE6', '#249A7C', '#F0D27A', '#F59AB8', '#9A6BE6', '#8E8E8E'],
    income: ['#249A7C', '#F0D27A', '#F59AB8', '#9A6BE6', '#F2A07B', '#4F8FE6', '#BDBDBD'],
    accounts: ['#F2A07B', '#4F8FE6', '#F0D27A', '#249A7C', '#9A6BE6'],
  },
};

export const palettes = { light: lightColors, dark: darkColors };

// A home screen widget is drawn once per theme, and Android shows the one the phone uses.
export const inBothThemes = draw => ({ light: draw(lightColors), dark: draw(darkColors) });

export const themeChoices = [['system', 'Follow phone'], ['light', 'Light'], ['dark', 'Dark']];

// What was saved on this phone. Anything unknown follows the phone.
export const savedTheme = value => themeChoices.some(([id]) => id === value) ? value : 'system';

// Which palette a choice means. The phone reports 'light', 'dark' or nothing.
export const themeScheme = (choice, phone) =>
  (choice === 'light' || choice === 'dark' ? choice : phone) === 'dark' ? 'dark' : 'light';

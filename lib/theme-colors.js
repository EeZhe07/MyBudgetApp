// Every colour in the app, once for light and once for dark. Plain data, so the tests can read it.
// Both palettes have the same keys. Screens get theirs from screens/theme.js; widgets import it here.

export const lightColors = {
  paper: '#FBF5ED', surface: '#FFFDF9', ink: '#342D32', muted: '#645B60', line: '#E7DCD1',
  action: '#22594F', danger: '#9F3A43', green: '#396348', warn: '#A4462F',
  // Text and icons on an action or danger fill.
  onFill: '#FFFDF9',
  blush: '#F8E2DE', peach: '#FBE7CF', lavender: '#EDE4F4', mint: '#E1EFE5',
  expense: '#C84B31', income: '#1E6F50', transfer: '#5C6B73',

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

export const darkColors = {
  paper: '#1B1719', surface: '#262124', ink: '#F3EAE4', muted: '#B9ADAF', line: '#40383B',
  action: '#8CCDBB', danger: '#F2A0A6', green: '#9CCBA8', warn: '#F0A88F',
  onFill: '#16211E',
  blush: '#4A2C2C', peach: '#46331F', lavender: '#3A3145', mint: '#24403A',
  expense: '#F09A82', income: '#83CDAA', transfer: '#A9B8C0',

  // Tracks are darker than the page here, so the chosen segment still looks raised.
  disabled: '#3A3236', segment: '#120F11', periodSegment: '#120F11',
  switchOff: '#4A4145', switchOn: '#3F6F63', switchThumb: '#B9ADAF',
  systemHint: '#B9ADAF',

  overlay: '#000000A6', chatOverlay: '#000000A6', alertOverlay: 'rgba(0,0,0,0.7)',
  dangerSoft: 'rgba(242, 160, 166, 0.16)', onAlert: '#16211E',

  homeCover: '#3A2A1F', homeCoverLine: '#5A4130', homePanel: '#2A2322', homePanelLine: '#3D322E',
  homeShadow: '#000000', navLine: '#40383B', navShadow: '#000000',
  accountCard: '#262124', coverRule: '#4B5846',
  photoCaption: 'rgba(38,33,36,0.92)', photoCaptionLine: '#40383B',
  planCover: '#1F2F31', planPanel: '#2B3335', planTrack: '#3E5254', planMiniTrack: '#3D484A',
  flaggedLine: '#8A5A45',
  tngDot: '#6BA9DB', maybankDot: '#D9A93A',

  washes: {
    nav: ['#262124', '#30292D'], home: ['#3F2B1F', '#483718'],
    assets: ['#22382F', '#33382A'], stats: ['#243430', '#3A3022'],
  },
  gridLine: '#FFFFFF', gridOpacity: 0.05,

  swatches: {
    sage: { fill: '#2C4034', ink: '#B5DBC0' }, peach: { fill: '#4B3027', ink: '#F0B7A4' },
    lavender: { fill: '#3C3047', ink: '#D6BCE6' }, ochre: { fill: '#443719', ink: '#EBCB82' },
    slate: { fill: '#283B47', ink: '#AECFE3' }, sand: { fill: '#3D362D', ink: '#D9CAB6' },
  },

  // The same hues in the same order, stepped for the dark card and checked for colour blindness.
  // The last expense and income colours are grey on purpose: they are nearly always "Other categories".
  chart: {
    expense: ['#B75D3E', '#AF982D', '#9365A9', '#11ACBA', '#5E8847', '#CB78AF', '#A8ABBC'],
    income: ['#36955D', '#5599CD', '#B8923A', '#A97DC5', '#CB7C40', '#0FAEAF', '#ABB5AF'],
    accounts: ['#B85959', '#42B07F', '#8668B8', '#42A2DC', '#C08F2E'],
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

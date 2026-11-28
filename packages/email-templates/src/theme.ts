// spec: docs/research/ui-look.md#menus

/** Shared Botzin menu palette and typography tokens for transactional e-mails. */
export const emailTheme = Object.freeze({
  accentCyan: '#00bdff',
  backdrop: '#2f3444',
  backdropDeep: '#181c28',
  buttonBackground: '#dedae1',
  buttonBorder: '#545054',
  buttonRampBottom: '#9d989d',
  buttonRampMid: '#b4b1b7',
  buttonRampTop: '#e7e4ea',
  buttonText: '#181c28',
  displayBackground: '#008feb',
  displayRim: '#3c458e',
  fontFamily: 'Tahoma,Verdana,Arial,Helvetica,sans-serif',
  steelBorder: '#404040',
  steelHighlight: '#838692',
  steelPanel: '#6f727e',
  textColor: '#e7e4ea',
  textMuted: '#b4b1b7',
  wordmarkRed: '#ff0000',
  wordmarkWhite: '#ffffff'
});

/** Builds the MJML attributes partial from the shared theme tokens. */
export const renderTokensPartial = () =>
  `<mj-attributes>\n  <mj-all font-family="${emailTheme.fontFamily}" color="${emailTheme.textColor}" />\n  <mj-text font-size="15px" line-height="1.6" />\n  <mj-button\n    background-color="${emailTheme.buttonBackground}"\n    border="2px solid ${emailTheme.buttonBorder}"\n    border-radius="4px"\n    color="${emailTheme.buttonText}"\n    font-size="15px"\n    font-weight="700"\n    inner-padding="12px 28px"\n  />\n</mj-attributes>\n`;

// KWin lists enabled outputs in desktop priority order, primary first.
function placeTestWindow(window) {
  const secondary = workspace.screenOrder[1];
  if (window.resourceClass === 'botzin-e2e' && secondary) {
    workspace.sendClientToScreen(window, secondary);
  }
}
workspace.windowAdded.connect(placeTestWindow);
workspace.screenOrderChanged.connect(() =>
  workspace.windowList().forEach(placeTestWindow)
);

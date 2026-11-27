/** Toggles the whole game stage, including its DOM HUD. */
export const toggleFullscreen = () => {
  if (!document.fullscreenEnabled) return;
  const action = document.fullscreenElement
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen();
  void action.catch(() => undefined);
};

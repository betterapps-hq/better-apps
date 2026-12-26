// Runs before anything is drawn, so nothing moves for someone who paused it on another page.
try {
  if (localStorage.getItem("motion") === "paused") {
    document.documentElement.dataset.motion = "paused"
  }
} catch {
  // The browser blocks storage, so there's no choice to remember.
}

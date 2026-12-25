/** Match the system's light or dark mode, and the palette of the app around the page, if any. */
export function followPage(): void {
  const root = document.documentElement;
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    root.classList.toggle("dark", dark.matches);
    // The app puts its palette after the # of the address.
    const palette = new URLSearchParams(location.hash.slice(1));
    for (const name of ["hue", "hue-2", "tint"]) {
      const value = Number(palette.get(name) ?? NaN);
      if (Number.isFinite(value)) root.style.setProperty(`--${name}`, String(value));
    }
  };
  dark.addEventListener("change", apply);
  window.addEventListener("hashchange", apply);
  apply();
}

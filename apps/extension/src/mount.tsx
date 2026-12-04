import "@fontsource/bricolage-grotesque/latin-700.css";
import "@fontsource/source-sans-3/latin-400.css";
import "@fontsource/source-sans-3/latin-600.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@jat/shared/tokens.css";
import "./styles.css";
import { type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";

/** Renders an extension page in the app's look, following the system's light or dark setting. */
export function mount(page: ReactNode) {
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const followScheme = () => document.documentElement.classList.toggle("dark", dark.matches);
  dark.addEventListener("change", followScheme);
  followScheme();
  createRoot(document.getElementById("root") as HTMLElement).render(
    <StrictMode>{page}</StrictMode>,
  );
}

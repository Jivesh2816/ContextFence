"use client";

import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Runs before the first paint, so the page never flashes in the wrong theme. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("theme");if(t==="dark"||(t!=="light"&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export function ThemeToggle() {
  const toggle = () => {
    const dark = document.documentElement.classList.toggle("dark");
    try {
      localStorage.setItem("theme", dark ? "dark" : "light");
    } catch {
      // Storage can be blocked. The theme then lasts for this page only.
    }
  };
  return (
    <Button variant="ghost" size="icon" onClick={toggle} aria-label="Switch between light and dark theme">
      <Moon className="dark:hidden" /><Sun className="hidden dark:block" />
    </Button>
  );
}

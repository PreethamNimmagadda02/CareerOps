"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { Button } from "@/components/ui/button";

export function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();

  return (
    <Button
      variant="ghost"
      size="icon"
      onClick={() => setTheme(resolvedTheme === "light" ? "dark" : "light")}
      aria-label="Toggle theme"
    >
      <Sun className="h-[1.125rem] w-[1.125rem] rotate-0 scale-100 opacity-100 transition-[transform,opacity] duration-300 ease-out dark:-rotate-90 dark:scale-50 dark:opacity-0" />
      <Moon className="absolute h-[1.125rem] w-[1.125rem] rotate-90 scale-50 opacity-0 transition-[transform,opacity] duration-300 ease-out dark:rotate-0 dark:scale-100 dark:opacity-100" />
      <span className="sr-only">Toggle theme</span>
    </Button>
  );
}

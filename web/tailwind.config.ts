import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

const config: Config = {
  darkMode: "class",
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      // The face of whatever the page is opened on: it is drawn for that screen, it sets its own
      // letter spacing for each size, and it costs no download. Named faces come before
      // `system-ui`, which some systems map to a face meant for another script.
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          "Roboto",
          '"Helvetica Neue"',
          '"Noto Sans"',
          "system-ui",
          "Arial",
          "sans-serif",
          '"Apple Color Emoji"',
          '"Segoe UI Emoji"',
        ],
        // Titles and figures: the same family, in its cut for large sizes where there is one.
        display: [
          "-apple-system",
          "BlinkMacSystemFont",
          '"Segoe UI Variable Display"',
          '"Segoe UI"',
          "Roboto",
          '"Helvetica Neue"',
          '"Noto Sans"',
          "system-ui",
          "Arial",
          "sans-serif",
        ],
        mono: [
          "ui-monospace",
          "SFMono-Regular",
          "SF Mono",
          "Menlo",
          "Consolas",
          "monospace",
        ],
      },
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        // The sliding part of a control: a segment's marker, a switch's knob.
        thumb: "hsl(var(--thumb))",
        // What a state means (a verdict, a score, a warning). The names are historical.
        ctp: {
          green: "hsl(var(--ctp-green))",
          yellow: "hsl(var(--ctp-yellow))",
          red: "hsl(var(--ctp-red))",
          blue: "hsl(var(--ctp-blue))",
          sky: "hsl(var(--ctp-sky))",
          mauve: "hsl(var(--ctp-mauve))",
        },
      },
      transitionTimingFunction: {
        // A quick deceleration for small things that answer a press.
        out: "cubic-bezier(0.16, 1, 0.3, 1)",
        "in-out": "cubic-bezier(0.65, 0, 0.35, 1)",
        // A spring without bounce, for what arrives or moves across the screen.
        spring: "var(--spring)",
      },
      boxShadow: {
        soft: "var(--shadow-soft)",
        lift: "var(--shadow-lift)",
        pop: "var(--shadow-pop)",
        thumb: "var(--shadow-thumb)",
      },
      // Corners nest: a panel is rounder than the controls in it, a control than its parts.
      borderRadius: {
        "2xl": "1.25rem",
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      // Every separating line is a hairline: one device pixel, whatever the screen.
      borderWidth: {
        DEFAULT: "var(--hairline)",
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        "fade-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
        "fade-out": {
          from: { opacity: "1" },
          to: { opacity: "0" },
        },
        "fade-in-up": {
          from: { opacity: "0", transform: "translateY(6px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        // A bar for work whose length isn't known: its short segment crosses the track.
        indeterminate: {
          from: { transform: "translateX(-100%)" },
          to: { transform: "translateX(300%)" },
        },
        // What floats arrives as a material: it comes into focus as it grows, not just fades.
        "scale-in": {
          from: { opacity: "0", transform: "scale(0.96)", filter: "blur(4px)" },
          to: { opacity: "1", transform: "scale(1)", filter: "blur(0)" },
        },
        "toast-in": {
          from: { opacity: "0", transform: "translateY(12px) scale(0.97)", filter: "blur(4px)" },
          to: { opacity: "1", transform: "translateY(0) scale(1)", filter: "blur(0)" },
        },
        // A dialog, and the way it leaves: back along the path it came by.
        "sheet-in": {
          from: { opacity: "0", transform: "translateY(12px) scale(0.97)", filter: "blur(6px)" },
          to: { opacity: "1", transform: "translateY(0) scale(1)", filter: "blur(0)" },
        },
        "sheet-out": {
          from: { opacity: "1", transform: "translateY(0) scale(1)", filter: "blur(0)" },
          to: { opacity: "0", transform: "translateY(8px) scale(0.98)", filter: "blur(4px)" },
        },
        "slide-up": {
          from: { opacity: "0", transform: "translateY(14px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        shimmer: {
          from: { backgroundPosition: "200% 0" },
          to: { backgroundPosition: "-200% 0" },
        },
        float: {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-6px)" },
        },
        "pulse-dot": {
          "0%, 100%": { opacity: "1", transform: "scale(1)" },
          "50%": { opacity: "0.5", transform: "scale(0.8)" },
        },
        sweep: {
          to: { transform: "rotate(360deg)" },
        },
        "confetti-fall": {
          "0%": { opacity: "0", transform: "translate3d(0,0,0) rotate(0deg)" },
          "8%": { opacity: "1" },
          "100%": {
            opacity: "0",
            transform:
              "translate3d(var(--cx,0), var(--cy,120px), 0) rotate(var(--cr,540deg))",
          },
        },
        "blip-in": {
          "0%": { opacity: "0", transform: "scale(0.6)" },
          "45%": { opacity: "1", transform: "scale(1.15)" },
          "100%": { opacity: "0.9", transform: "scale(1)" },
        },
        "count-flash": {
          "0%": { color: "hsl(var(--primary))", transform: "translateY(-2px) scale(1.12)" },
          "100%": { color: "inherit", transform: "translateY(0) scale(1)" },
        },
        "ticker-in": {
          from: { opacity: "0", transform: "translateY(8px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        "ring-pulse": {
          "0%": { opacity: "0.7", transform: "scale(0.85)" },
          "70%": { opacity: "0", transform: "scale(1.6)" },
          "100%": { opacity: "0", transform: "scale(1.6)" },
        },
        // A reward landing: a small overshoot, used only for a milestone or a level.
        pop: {
          "0%": { opacity: "0", transform: "scale(0.9)" },
          "60%": { opacity: "1", transform: "scale(1.04)" },
          "100%": { opacity: "1", transform: "scale(1)" },
        },
        // Points just earned, lifting off the meter and fading.
        "rise-out": {
          "0%": { opacity: "0", transform: "translateY(4px)" },
          "20%": { opacity: "1", transform: "translateY(0)" },
          "70%": { opacity: "1", transform: "translateY(-10px)" },
          "100%": { opacity: "0", transform: "translateY(-16px)" },
        },
        // One pass of light across a milestone as it is earned.
        sheen: {
          from: { transform: "translateX(-120%) skewX(-20deg)" },
          to: { transform: "translateX(220%) skewX(-20deg)" },
        },
        // A meter filling from its start to the value it already holds.
        "grow-x": {
          from: { transform: "scaleX(0)" },
        },
        attention: {
          "0%": { boxShadow: "0 0 0 0 hsl(var(--primary) / 0.5)" },
          "70%": { boxShadow: "0 0 0 8px hsl(var(--primary) / 0)" },
          "100%": { boxShadow: "0 0 0 0 hsl(var(--primary) / 0)" },
        },
      },
      // An arrival ends where the element rests, so it fills "backwards" only: a finished
      // animation that still held a transform would trap any dialog rendered inside it.
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "fade-in": "fade-in 0.2s ease-out backwards",
        "fade-out": "fade-out 0.18s ease-out forwards",
        "fade-in-up": "fade-in-up 0.4s cubic-bezier(0.16, 1, 0.3, 1) backwards",
        "scale-in": "scale-in 0.18s cubic-bezier(0.16, 1, 0.3, 1) backwards",
        "toast-in": "toast-in 0.5s var(--spring) backwards",
        "sheet-in": "sheet-in 0.5s var(--spring) backwards",
        "sheet-out": "sheet-out 0.18s cubic-bezier(0.4, 0, 0.6, 1) forwards",
        "slide-up": "slide-up 0.45s cubic-bezier(0.16, 1, 0.3, 1) backwards",
        shimmer: "shimmer 2s linear infinite",
        indeterminate: "indeterminate 1.4s cubic-bezier(0.65, 0, 0.35, 1) infinite",
        float: "float 5s ease-in-out infinite",
        "pulse-dot": "pulse-dot 1.6s ease-in-out infinite",
        sweep: "sweep 2.4s linear infinite",
        "confetti-fall": "confetti-fall 2.6s cubic-bezier(0.2,0.6,0.35,1) forwards",
        "blip-in": "blip-in 0.5s cubic-bezier(0.16, 1, 0.3, 1) both",
        "count-flash": "count-flash 0.6s ease-out",
        "ticker-in": "ticker-in 0.35s cubic-bezier(0.16, 1, 0.3, 1) backwards",
        "ring-pulse": "ring-pulse 1.8s ease-out infinite",
        attention: "attention 1.8s cubic-bezier(0.4,0,0.6,1) infinite",
        pop: "pop 0.42s cubic-bezier(0.16, 1, 0.3, 1) backwards",
        "rise-out": "rise-out 1.6s cubic-bezier(0.16, 1, 0.3, 1) both",
        "grow-x": "grow-x 0.7s cubic-bezier(0.16, 1, 0.3, 1) both",
        sheen: "sheen 0.9s cubic-bezier(0.65, 0, 0.35, 1) 0.15s both",
      },
    },
  },
  plugins: [tailwindcssAnimate],
};

export default config;

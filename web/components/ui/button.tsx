import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * Every button in the app. One shape (a capsule) and one press response, given the moment the
 * pointer goes down: a slight shrink and a darker fill, so a press feels heard before it is
 * let go. (Darker, not paler: a filled button's text must keep its contrast while pressed.)
 * The variant only says how much the action matters.
 */
const BASE =
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-[transform,background-color,border-color,color,box-shadow,opacity,filter] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0";

const VARIANTS = {
  default: "bg-primary text-primary-foreground hover:bg-primary/90 active:brightness-90",
  secondary: "bg-secondary text-secondary-foreground hover:bg-accent active:bg-accent",
  outline:
    "border border-border bg-card text-foreground shadow-soft hover:border-input hover:bg-accent/60 active:bg-accent",
  ghost: "text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground active:bg-foreground/10",
  destructive:
    "bg-destructive text-destructive-foreground hover:bg-destructive/90 active:brightness-90",
};

const SIZES = {
  default: "h-9 px-4",
  sm: "h-8 px-3.5 text-[0.8125rem]",
  lg: "h-11 px-6 text-[0.9375rem] font-semibold",
  icon: "h-9 w-9",
};

interface ButtonLook {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
}

/** The classes of a button, for a link that looks like one. */
function buttonVariants({ variant = "default", size = "default" }: ButtonLook = {}): string {
  return `${BASE} ${VARIANTS[variant]} ${SIZES[size]}`;
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, ButtonLook {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => (
    <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
  ),
);
Button.displayName = "Button";

export { Button, buttonVariants };

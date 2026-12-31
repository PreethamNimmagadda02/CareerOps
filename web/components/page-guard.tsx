"use client";

import * as React from "react";

import PageError from "@/app/(app)/error";

/**
 * Around a page that the signed-in layout keeps (`kept-pages.tsx`). A page of the router that
 * fails to draw is replaced by `error.tsx`, and the header stays. A kept page is drawn by the
 * layout, which that doesn't cover, so this does the same for it.
 */
export class PageGuard extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return <PageError error={error} reset={() => this.setState({ error: null })} />;
  }
}

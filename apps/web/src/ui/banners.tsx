// The banners at the top of the app, which takes the rest of the window: on a phone they take the place of the
// system's bars, which the app keeps clear of. Those with nothing to say show nothing.

import { type ReactNode, useLayoutEffect, useRef } from "react";

export function Banners({ children }: { children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const banners = el.current!;
    const app = banners.parentElement!;
    const sized = new ResizeObserver(() => {
      const height = banners.offsetHeight;
      app.classList.toggle("with-banner", height > 0);
      app.style.setProperty("--banner-h", `${height}px`);
    });
    sized.observe(banners);
    return () => {
      sized.disconnect();
      app.classList.remove("with-banner");
      app.style.removeProperty("--banner-h");
    };
  }, []);
  return (
    <div ref={el} className="banners">
      {children}
    </div>
  );
}

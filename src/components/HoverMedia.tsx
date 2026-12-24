import React, { useEffect, useState } from "react";
import { getMediaInfo, Media, REDUCED_MOTION_QUERY, useMediaQuery } from "@1000website/shared";

// Same breakpoint as the mobile layout in main.scss, where the hover media is always visible.
const COMPACT_LAYOUT_QUERY = "(max-width: 1200px)";
// Same length as the fade-out of ".hover" in main.scss.
const FADE_OUT_MS = 300;

type HoverMediaProps = {
  link: string
  targetRef: React.RefObject<HTMLElement | null>
}

/**
 * Loads the hover media of a project card only when it is about to be seen:
 * on hover in the desktop layout, near the viewport in the mobile layout.
 */
export default function HoverMedia({ link, targetRef }: HoverMediaProps) {
  const isCompact = useMediaQuery(COMPACT_LAYOUT_QUERY);
  const isReducedMotion = useMediaQuery(REDUCED_MOTION_QUERY);
  const [isSeen, setIsSeen] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);

  const isAnimated = /\.(mp4|gif)$/i.test(getMediaInfo(link).urlLink);
  const isAllowed = isCompact !== null && isReducedMotion !== null && !(isReducedMotion && isAnimated);

  useEffect(() => {
    const target = targetRef.current;
    if (!target || !isAllowed) return;

    if (isCompact) {
      const observer = new IntersectionObserver(
        (entries) => setIsSeen(entries[entries.length - 1].isIntersecting),
        { rootMargin: "200px 0px" },
      );
      observer.observe(target);
      return () => {
        observer.disconnect();
        setIsSeen(false);
      };
    }

    let timeout: number | undefined;
    const enter = () => {
      window.clearTimeout(timeout);
      setIsSeen(true);
    };
    const leave = () => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => setIsSeen(false), FADE_OUT_MS);
    };

    // The pointer may already be over the card when the page becomes interactive.
    if (target.matches(":hover")) enter();
    target.addEventListener("mouseenter", enter);
    target.addEventListener("mouseleave", leave);
    return () => {
      window.clearTimeout(timeout);
      target.removeEventListener("mouseenter", enter);
      target.removeEventListener("mouseleave", leave);
      setIsSeen(false);
    };
  }, [targetRef, isAllowed, isCompact]);

  useEffect(() => {
    if (isSeen) setIsLoaded(true);
  }, [isSeen]);

  if (!isAllowed || !isLoaded) return null;

  return <Media link={link} classes={["hover"]} position="absolute" enableLoading={false} playing={isSeen} />;
}

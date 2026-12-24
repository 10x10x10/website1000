import { useEffect, useRef, useState } from "react";

const COMMIT_DELAY_MS = 300;

/**
 * Local text for an inspector field. Commits after a short pause or on flush,
 * and only when the user really changed the text, so selecting a node never rewrites it.
 */
export function useTextDraft(text: string, commit: (text: string) => void) {
  const [draft, setDraft] = useState(text);
  const commitRef = useRef(commit);

  useEffect(() => {
    commitRef.current = commit;
  });

  useEffect(() => {
    setDraft(text);
  }, [text]);

  useEffect(() => {
    if (draft === text) return;

    const timeout = window.setTimeout(() => commitRef.current(draft), COMMIT_DELAY_MS);
    return () => window.clearTimeout(timeout);
  }, [draft, text]);

  const flush = () => {
    if (draft !== text) commit(draft);
  };

  return { draft, setDraft, flush };
}

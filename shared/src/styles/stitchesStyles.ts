import { createStitches } from "@stitches/react";

export const { styled, css, getCssText, reset: resetCss } = createStitches({
  media: {
    s: '(min-width: 0px)',
    l: '(min-width: 1000px)',
  },
});

export const mediaMap = {
  '@s': 's',
  '@l': 'l',
} as const;

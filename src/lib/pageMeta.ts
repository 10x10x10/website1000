import { metaData } from "@src/data";
import type { ProjectContent } from "@1000website/shared";

const MAX_DESCRIPTION_LENGTH = 160;

// GitHub Pages serves dist/<path>/index.html at /<path>/ and redirects /<path>, so public URLs end with a slash.
export function getPageUrl(routePath: string): string {
  const path = routePath.replace(/^\/+|\/+$/g, "");
  return `${metaData.siteUrl}/${path ? `${encodeURI(path)}/` : ""}`;
}

export function isErrorRoute(routePath: string): boolean {
  return routePath === "/404" || routePath === "*";
}

export function toDescription(text: string): string {
  const cleaned = text.replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
  const characters = Array.from(cleaned);
  if (characters.length <= MAX_DESCRIPTION_LENGTH) return cleaned;
  return `${characters.slice(0, MAX_DESCRIPTION_LENGTH - 1).join("").trimEnd()}…`;
}

// Uses the first paragraph of the first Text component, in reading order.
export function getProjectDescription(tree: ProjectContent["tree"]): string | undefined {
  for (const node of tree) {
    if (typeof node !== "object" || node === null) continue;

    if (node.type === "Text") {
      const paragraph = node.props?.content?.map(toDescription).find((text) => text !== "");
      if (paragraph) return paragraph;
    }

    if ("children" in node && Array.isArray(node.children)) {
      const description = getProjectDescription(node.children as ProjectContent["tree"]);
      if (description) return description;
    }
  }

  return undefined;
}

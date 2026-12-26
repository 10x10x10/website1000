import { z, type ZodTypeAny } from "zod";
import { ComponentDefinitions } from "../components/editable";
import type { ComponentProps } from "../components/componentDefinition";

export type TreeNodeType = keyof typeof ComponentDefinitions;

const treeNodeTypes = Object.keys(ComponentDefinitions) as TreeNodeType[];
export const TreeNodeTypeSchema = z.enum(
    treeNodeTypes as [TreeNodeType, ...TreeNodeType[]],
);

export type TreeNodePrimitive = string | number | boolean | null | undefined;

export type TreeNodePropsMap = {
    [K in TreeNodeType]: ComponentProps<typeof ComponentDefinitions[K]>;
};

type TreeNodeChildType<K extends TreeNodeType> =
  typeof ComponentDefinitions[K] extends { allowChildren: readonly (infer C)[] }
    ? Extract<C, TreeNodeType>
    : never;

type TreeNodeWithChildrenDefinitions = {
  [K in TreeNodeType]: TreeNodeChildType<K> extends TreeNodeType ? K : never
}[TreeNodeType];

export type TreeNodeMap = {
    [K in TreeNodeType]: {
        type: K;
        props?: TreeNodePropsMap[K];
    } & (K extends TreeNodeWithChildrenDefinitions
      ? { children?: Array<TreeNodeMap[TreeNodeChildType<K>] | TreeNodePrimitive>; }
      : {});
};

export type TreeNode = TreeNodeMap[TreeNodeType];

const primitiveTreeNodeSchema = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.undefined(),
]);

const treeNodeSchemasByType = {} as { [K in TreeNodeType]: z.ZodTypeAny };

treeNodeTypes.forEach((type) => {
    treeNodeSchemasByType[type] = z.lazy(() => {
        const definition = ComponentDefinitions[type];
        const base = {
            type: z.literal(definition.type),
            props: definition.propsSchema.optional(),
        } as const;

        if (!definition.allowChildren) {
            return z.object(base).strict();
        }

        const allowedChildren = definition.allowChildren.map((childType) =>
            z.lazy(() => treeNodeSchemasByType[childType as TreeNodeType]),
        );

        return z.object({
            ...base,
            children: z.array(z.union([
                ...allowedChildren,
                primitiveTreeNodeSchema,
            ])).optional(),
        }).strict();
    });
});

export const TreeNodeSchema: z.ZodType<TreeNode> = z.union(
    Object.values(treeNodeSchemasByType) as [ZodTypeAny, ...ZodTypeAny[]],
) as z.ZodType<TreeNode>;

export const TreeNodeOrPrimitiveSchema: z.ZodType<TreeNode | TreeNodePrimitive> = z.lazy(() =>
    z.union([
        TreeNodeSchema,
        primitiveTreeNodeSchema,
    ]),
);

export const TreeNodeArraySchema = z.array(TreeNodeOrPrimitiveSchema);

export const ProjectTagSchema = z.enum(["default", "uiux"] as const);

export const ProjectContentSchema = z.object({
    metadata: z.object({
        id: z.string(),
        title: z.string(),
        order: z.number(),
        cover: z.string(),
        hover: z.string(),
        tags: z.array(ProjectTagSchema),
    }),
    tree: TreeNodeArraySchema,
});

export type ProjectContent = z.infer<typeof ProjectContentSchema>;

export function parseTreeNode(input: unknown) {
    return TreeNodeSchema.parse(input);
}

export function parseTreeNodeArray(input: unknown) {
    return TreeNodeArraySchema.parse(input);
}

export function safeParseTreeNodeArray(input: unknown) {
    return TreeNodeArraySchema.safeParse(input);
}

export function parseProjectContent(input: unknown) {
    return ProjectContentSchema.parse(input);
}

export function safeParseProjectContent(input: unknown) {
    return ProjectContentSchema.safeParse(input);
}

export type ContentIssue = { path: string; message: string };

type SchemaIssue = z.core.$ZodIssue;

// Tree nodes are unions, so zod reports one list of issues for every component type it tried.
function flattenIssue(issue: SchemaIssue, parentPath: PropertyKey[] = []): ContentIssue[] {
    const path = [...parentPath, ...issue.path];
    if (issue.code !== "invalid_union") {
        return [{ path: path.map(String).join("."), message: issue.message }];
    }

    const expandBranch = (branch: SchemaIssue[]): SchemaIssue[][] => {
        const [only] = branch;
        return branch.length === 1 && only.code === "invalid_union" && only.path.length === 0
            ? only.errors.flatMap(expandBranch)
            : [branch];
    };
    const branches = issue.errors.flatMap(expandBranch);
    const isTypeIssue = (item: SchemaIssue) => item.path.length === 1 && item.path[0] === "type";

    // Only the branch of the node's own type explains what is wrong with it.
    const ownBranch = branches.length === 1 ? branches[0] : branches.find((branch) =>
        !branch.some((item) => isTypeIssue(item) || (item.code === "invalid_type" && item.path.length === 0)));
    if (ownBranch) {
        return ownBranch.flatMap((item) => flattenIssue(item, path));
    }

    const allowedTypes = branches.flat().flatMap((item) =>
        isTypeIssue(item) && item.code === "invalid_value" ? item.values.map(String) : []);
    if (allowedTypes.length > 0) {
        return [{
            path: [...path, "type"].map(String).join("."),
            message: `Unknown component or not allowed here. Expected one of: ${allowedTypes.join(", ")}`,
        }];
    }
    const allowedValues = new Set(branches.flat().flatMap((item) => item.code === "invalid_type" ? [item.expected] : []));
    return [{ path: path.map(String).join("."), message: `Invalid input: expected ${[...allowedValues].join(", ")}` }];
}

/** Lists the exact field and reason for every problem found by the schemas in this file. */
export function getContentIssues(error: z.ZodError): ContentIssue[] {
    return error.issues.flatMap((issue) => flattenIssue(issue));
}

export function formatContentIssues(issues: ContentIssue[]): string {
    return issues.map((issue) => `${issue.path || "project"}: ${issue.message}`).join("\n");
}

/** Returns undefined for an unknown type, also for names such as "constructor". */
export function getComponentDefinition(type: unknown) {
    return treeNodeTypes.includes(type as TreeNodeType) ? ComponentDefinitions[type as TreeNodeType] : undefined;
}

/** Whether the schemas above accept `child` in `parent`. Without a parent, the child is at the root. */
export function canHaveChild(parent: { type: string } | null, child: unknown): boolean {
    const allowedTypes: readonly string[] | undefined = parent
        ? getComponentDefinition(parent.type)?.allowChildren
        : treeNodeTypes;
    if (!allowedTypes) return false;
    if (typeof child !== "object" || child === null) return primitiveTreeNodeSchema.safeParse(child).success;
    return "type" in child && allowedTypes.includes(child.type as string);
}

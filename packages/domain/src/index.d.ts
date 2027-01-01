export type Page = {
    id: string;
    title: string;
    icon?: string;
    updatedAt: string;
};
export type PageBlock = {
    id: string;
    type: "heading";
    text: string;
} | {
    id: string;
    type: "paragraph";
    text: string;
} | {
    id: string;
    type: "todo";
    text: string;
    checked: boolean;
};

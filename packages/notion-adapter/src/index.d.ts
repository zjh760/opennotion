import type { Page, PageBlock } from "@opennotion/domain";
export interface NotionAdapter {
    isAuthenticated(): Promise<boolean>;
    listPages(): Promise<Page[]>;
    getBlocks(pageId: string): Promise<PageBlock[]>;
    updateBlock(pageId: string, block: PageBlock): Promise<void>;
}
export declare class DemoNotionAdapter implements NotionAdapter {
    isAuthenticated(): Promise<boolean>;
    listPages(): Promise<Page[]>;
    getBlocks(pageId: string): Promise<PageBlock[]>;
    updateBlock(_pageId: string, _block: PageBlock): Promise<void>;
}

import type { Page, PageBlock } from "@opennotion/domain";

export interface NotionAdapter {
  isAuthenticated(): Promise<boolean>;
  listPages(): Promise<Page[]>;
  getBlocks(pageId: string): Promise<PageBlock[]>;
  updateBlock(pageId: string, block: PageBlock): Promise<void>;
}

export class DemoNotionAdapter implements NotionAdapter {
  async isAuthenticated(): Promise<boolean> {
    return true;
  }

  async listPages(): Promise<Page[]> {
    return [
      { id: "welcome", title: "欢迎使用 OpenNotion", icon: "N", updatedAt: "刚刚" },
      { id: "roadmap", title: "项目路线图", icon: "R", updatedAt: "今天" },
      { id: "daily", title: "每日笔记", icon: "D", updatedAt: "昨天" }
    ];
  }

  async getBlocks(pageId: string): Promise<PageBlock[]> {
    return [
      { id: `${pageId}-heading`, type: "heading", text: "从 Notion 开始" },
      { id: `${pageId}-intro`, type: "paragraph", text: "这里是可替换的 Notion 数据适配器，下一步可接入官方认证和官方 API。" },
      { id: `${pageId}-todo`, type: "todo", text: "配置自定义 AI Provider", checked: false },
      { id: `${pageId}-todo-2`, type: "todo", text: "加载第一个插件", checked: false }
    ];
  }

  async updateBlock(_pageId: string, _block: PageBlock): Promise<void> {
    // The demo adapter keeps edits in the UI state until a real Notion adapter is enabled.
  }
}

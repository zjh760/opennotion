export type AIConfig = {
  baseUrl: string;
  apiKey: string;
  model: string;
};

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export interface AIProvider {
  chat(messages: ChatMessage[]): Promise<string>;
}

export class OpenAICompatibleProvider implements AIProvider {
  constructor(private readonly config: AIConfig) {}

  async chat(messages: ChatMessage[]): Promise<string> {
    if (!this.config.baseUrl.trim()) {
      throw new Error("请填写 AI API Base URL");
    }
    if (!this.config.apiKey.trim()) {
      throw new Error("请填写 API Key");
    }

    const response = await fetch(`${this.config.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`
      },
      body: JSON.stringify({
        model: this.config.model,
        messages
      })
    });

    if (!response.ok) {
      throw new Error(`AI 请求失败（${response.status}）`);
    }

    const result = await response.json();
    return result.choices?.[0]?.message?.content ?? "";
  }
}

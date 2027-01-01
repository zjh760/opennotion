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
export declare class OpenAICompatibleProvider implements AIProvider {
    private readonly config;
    constructor(config: AIConfig);
    chat(messages: ChatMessage[]): Promise<string>;
}

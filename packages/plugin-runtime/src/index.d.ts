export type PluginPermission = "page.read" | "page.write" | "ai.chat" | "ui.command";
export type PluginManifest = {
    id: string;
    name: string;
    version: string;
    description: string;
    permissions: PluginPermission[];
};
export type PluginContext = {
    manifest: PluginManifest;
    emit: (event: string, payload?: unknown) => void;
};
export interface Plugin {
    manifest: PluginManifest;
    activate(context: PluginContext): void;
    deactivate(): void;
}
export declare class PluginRuntime {
    private readonly eventHandler;
    private readonly plugins;
    constructor(eventHandler?: (event: string, payload?: unknown) => void);
    register(plugin: Plugin): void;
    activate(id: string): void;
    deactivate(id: string): void;
    list(): PluginManifest[];
}

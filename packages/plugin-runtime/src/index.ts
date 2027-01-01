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

export class PluginRuntime {
  private readonly plugins = new Map<string, Plugin>();

  constructor(private readonly eventHandler: (event: string, payload?: unknown) => void = () => {}) {}

  register(plugin: Plugin): void {
    if (!this.plugins.has(plugin.manifest.id)) {
      this.plugins.set(plugin.manifest.id, plugin);
    }
  }

  activate(id: string): void {
    const plugin = this.plugins.get(id);
    if (!plugin) throw new Error(`插件不存在：${id}`);
    plugin.activate({
      manifest: plugin.manifest,
      emit: this.eventHandler
    });
  }

  deactivate(id: string): void {
    this.plugins.get(id)?.deactivate();
  }

  list(): PluginManifest[] {
    return [...this.plugins.values()].map((plugin) => plugin.manifest);
  }
}

export class PluginRuntime {
    eventHandler;
    plugins = new Map();
    constructor(eventHandler = () => { }) {
        this.eventHandler = eventHandler;
    }
    register(plugin) {
        if (!this.plugins.has(plugin.manifest.id)) {
            this.plugins.set(plugin.manifest.id, plugin);
        }
    }
    activate(id) {
        const plugin = this.plugins.get(id);
        if (!plugin)
            throw new Error(`插件不存在：${id}`);
        plugin.activate({
            manifest: plugin.manifest,
            emit: this.eventHandler
        });
    }
    deactivate(id) {
        this.plugins.get(id)?.deactivate();
    }
    list() {
        return [...this.plugins.values()].map((plugin) => plugin.manifest);
    }
}

import { useEffect, useMemo, useState } from "react";
import { OpenAICompatibleProvider, type AIConfig } from "@opennotion/ai-core";
import type { Page, PageBlock } from "@opennotion/domain";
import { DemoNotionAdapter } from "@opennotion/notion-adapter";
import { PluginRuntime, type Plugin } from "@opennotion/plugin-runtime";

const adapter = new DemoNotionAdapter();

const demoPlugin: Plugin = {
  manifest: {
    id: "demo-page-actions",
    name: "页面助手",
    version: "0.1.0",
    description: "演示插件生命周期、权限声明和页面操作事件。",
    permissions: ["page.read", "page.write", "ui.command"]
  },
  activate(context) {
    context.emit("plugin.activated", { id: context.manifest.id });
  },
  deactivate() {}
};

const defaultAIConfig: AIConfig = {
  baseUrl: "",
  apiKey: "",
  model: ""
};

export default function App() {
  const [pages, setPages] = useState<Page[]>([]);
  const [selectedPage, setSelectedPage] = useState<Page>();
  const [blocks, setBlocks] = useState<PageBlock[]>([]);
  const [aiConfig, setAIConfig] = useState<AIConfig>(() => {
    const saved = localStorage.getItem("opennotion.ai");
    return saved ? { ...defaultAIConfig, ...JSON.parse(saved) } : defaultAIConfig;
  });
  const [prompt, setPrompt] = useState("");
  const [aiResult, setAIResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<string[]>([]);
  const [pluginEnabled, setPluginEnabled] = useState(false);

  const pluginRuntime = useMemo(
    () =>
      new PluginRuntime((event, payload) => {
        setEvents((current) => [`${event}: ${JSON.stringify(payload ?? {})}`, ...current].slice(0, 5));
      }),
    []
  );

  useEffect(() => {
    pluginRuntime.register(demoPlugin);
  }, [pluginRuntime]);

  useEffect(() => {
    adapter.listPages().then((items) => {
      setPages(items);
      setSelectedPage(items[0]);
    });
  }, []);

  useEffect(() => {
    if (selectedPage) {
      adapter.getBlocks(selectedPage.id).then(setBlocks);
    }
  }, [selectedPage]);

  function saveAIConfig(config: AIConfig) {
    setAIConfig(config);
    localStorage.setItem("opennotion.ai", JSON.stringify(config));
  }

  async function runAI() {
    if (!prompt.trim()) return;
    setBusy(true);
    setAIResult("");
    try {
      const provider = new OpenAICompatibleProvider(aiConfig);
      const answer = await provider.chat([
        { role: "system", content: "你是一个简洁、有帮助的 Notion 工作助手。" },
        { role: "user", content: prompt }
      ]);
      setAIResult(answer);
    } catch (error) {
      setAIResult(error instanceof Error ? error.message : "AI 请求失败");
    } finally {
      setBusy(false);
    }
  }

  async function updateBlock(block: PageBlock) {
    setBlocks((current) => current.map((item) => (item.id === block.id ? block : item)));
    if (selectedPage) await adapter.updateBlock(selectedPage.id, block);
  }

  function togglePlugin() {
    if (pluginEnabled) {
      pluginRuntime.deactivate(demoPlugin.manifest.id);
      setPluginEnabled(false);
    } else {
      pluginRuntime.activate(demoPlugin.manifest.id);
      setPluginEnabled(true);
    }
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">N</span>
          <span>OpenNotion</span>
        </div>
        <button className="new-page">＋ 新页面</button>
        <nav>
          {pages.map((page) => (
            <button
              key={page.id}
              className={`page-row ${selectedPage?.id === page.id ? "active" : ""}`}
              onClick={() => setSelectedPage(page)}
            >
              <span>{page.icon}</span>
              <span>{page.title}</span>
            </button>
          ))}
        </nav>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <span>{selectedPage?.title ?? "页面"}</span>
          <button onClick={togglePlugin} className={pluginEnabled ? "plugin active" : "plugin"}>
            插件：{pluginEnabled ? "已启用" : "已停用"}
          </button>
        </header>

        <div className="content">
          <article className="editor">
            <div className="page-icon">{selectedPage?.icon}</div>
            {blocks.map((block) => (
              <Block key={block.id} block={block} onChange={updateBlock} />
            ))}
          </article>

          <aside className="inspector">
            <section>
              <h2>AI Provider</h2>
              <label>
                Base URL
                <input
                  value={aiConfig.baseUrl}
                  onChange={(event) => saveAIConfig({ ...aiConfig, baseUrl: event.target.value })}
                  placeholder="https://api.example.com/v1"
                />
              </label>
              <label>
                API Key
                <input
                  type="password"
                  value={aiConfig.apiKey}
                  onChange={(event) => saveAIConfig({ ...aiConfig, apiKey: event.target.value })}
                  placeholder="sk-..."
                />
              </label>
              <label>
                Model
                <input
                  value={aiConfig.model}
                  onChange={(event) => saveAIConfig({ ...aiConfig, model: event.target.value })}
                  placeholder="gpt-4o-mini"
                />
              </label>
            </section>

            <section>
              <h2>AI 对话</h2>
              <textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="让 AI 帮助整理或编写内容"
              />
              <button className="send" onClick={runAI} disabled={busy}>
                {busy ? "思考中..." : "发送"}
              </button>
              {aiResult && <div className="ai-result">{aiResult}</div>}
            </section>

            <section>
              <h2>插件事件</h2>
              {events.length ? events.map((event, index) => <div className="event" key={index}>{event}</div>) : <div className="muted">暂无事件</div>}
            </section>
          </aside>
        </div>
      </section>
    </main>
  );
}

function Block({ block, onChange }: { block: PageBlock; onChange: (block: PageBlock) => void }) {
  if (block.type === "heading") {
    return <h1><span contentEditable suppressContentEditableWarning onBlur={(event) => onChange({ ...block, text: event.currentTarget.textContent ?? "" })}>{block.text}</span></h1>;
  }
  if (block.type === "todo") {
    return (
      <label className="todo">
        <input
          type="checkbox"
          checked={block.checked}
          onChange={(event) => onChange({ ...block, checked: event.target.checked })}
        />
        <span contentEditable suppressContentEditableWarning onBlur={(event) => onChange({ ...block, text: event.currentTarget.textContent ?? "" })}>{block.text}</span>
      </label>
    );
  }
  return <p contentEditable suppressContentEditableWarning onBlur={(event) => onChange({ ...block, text: event.currentTarget.textContent ?? "" })}>{block.text}</p>;
}

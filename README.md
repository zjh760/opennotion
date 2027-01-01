# OpenNotion

一个面向 Windows、Linux 和 Android 的模块化第三方 Notion 客户端规划与原型项目。

## 当前状态

仓库目前包含可运行桌面原型骨架：

- Tauri + React/Vite 桌面应用
- 可替换的 Notion 数据适配器
- OpenAI-compatible 自定义 AI Provider
- 最小插件运行时与示范插件
- `domain`、`notion-adapter`、`ai-core` 和 `plugin-runtime` 共享包

当前 Notion 适配器使用演示数据；正式账号登录和官方数据接入仍需按官方能力与条款完成调研。

## 开发

```bash
npm install
npm run dev
```

桌面原型：

```bash
npm run tauri dev -w @opennotion/desktop
```

构建：

```bash
npm run build
npm run tauri build -w @opennotion/desktop
```

## 架构约束

- 数据源优先复用用户自己的 Notion 账号与官方能力。
- AI 配置与密钥不得直接暴露给插件。
- 插件使用清单声明权限并通过受控宿主能力和事件总线运行。
- 平台壳层只负责窗口、系统能力和分发，共享业务逻辑保持平台无关。
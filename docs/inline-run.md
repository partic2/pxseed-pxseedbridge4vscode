# pxseed Inline Run（Ctrl+Enter 编辑器内运行）

## 功能概述

在 VS Code 中通过 `Ctrl+Enter` 直接运行当前光标附近的 TypeScript/JavaScript 代码块，代码实际在 pxseed 的 `ServerHostWorker1` 中执行。

- 短文本或数字等简单结果：直接在代码块末尾插入注释语句（如 ` // => 42`），作为普通文档文本可直接选中和复制；重复运行会替换旧注释，清除结果会移除注释。
- 其他结果（长文本、多行文本、对象、错误与堆栈等）：自动在 VS Code 侧边打开「pxseed 运行结果」Webview 面板显示完整结果，文本可选中复制，面板顶部提供「复制结果」按钮。
- 文本结果包含换行时，按模板字符串（反引号）形式输出实际换行文本，而不是输出 `\n` 转义。
- 复杂对象（深层嵌套、大数组/大对象、远程未完全展开对象、TypedArray/ArrayBuffer 等）仍保留点击入口：在 VS Code 侧边打开 Webview 面板（`pxseed 对象查看器`），使用与 Notebook 相同的 `ObjectViewer` 懒加载展开查看完整对象。
- 运行过程中的 `console.log/warn/error` 会实时收集到「查看控制台输出」按钮面板中。
- 运行时仅在执行中的代码块上显示 `Running...` 装饰反馈，不再将结果以内联 TextDecorator 的形式展示。

## 使用方式

1. 启动 pxseed 服务并打开 packageManager WebUI。
2. 在 `pxseedbridge4vscode` 的 WebUI 中设置 **VS Code 启动命令**（默认 `code`，也可填完整路径及参数），点击 **启动 VS Code 并连接**，或直接勾选复选框 **Enable Inline Run in VSCode (Ctrl+Enter)**。
   - 启动命令与勾选状态会保存到浏览器 `localStorage`。
   - 触发后在 ServerHost 侧通过 shell 执行启动命令，随后每 3 秒检测一次 VS Code 扩展宿主 TCP 插件服务，总超时 30 秒。
   - 界面提供 **探测连接** 按钮可主动触发一次探测，并显示 **VS Code 服务状态：已连接 / 未连接**。
   - 检测并连接成功后自动调用 `enableInlineRun` 完成初始化：注册 `ctrl+enter` 键位、连接 `ServerHostWorker1`、启动快捷键事件监听。
   - 取消勾选会清理当前文件结果并停止快捷键监听。
3. 在 VS Code 的 TS/JS 编辑器中将光标放到代码块内（或选中一段代码），按 `Ctrl+Enter`。
   - 无选区时会按空行自动扩展出光标所在的代码块。
   - 自动收集当前文件中的相对路径 import 并在执行前解析。
4. 如果返回复杂对象，代码块上方会出现可点击的 CodeLens：**查看完整对象**。
   - 点击后在 VS Code 编辑器侧边打开/复用 `pxseed 对象查看器` Webview 面板。
   - 说明：VS Code Webview 面板不支持操作系统级 `alwaysOnTop`；如后续确实需要置顶悬浮，可再扩展 `electron4pxseed` 入口（其 `openElectron4PxseedWebview` 已支持传入 `alwaysOnTop` 等窗口选项）。

## 核心流程

```
WebUI 勾选/点击启动 VS Code
  -> vscodeConnection.ts: launchVscodeAndInit(command, timeoutMs=30000)
     -> 通过 ServerHostRpc 调用 vscodeLauncher.launchVscodeCommand(command)
     -> shell 启动 VS Code 命令
     -> 每 3 秒调用 probeVscodeServiceOnce 检测插件 TCP 服务（只做连接探测）
     -> 检测到服务后 connectAndInitOnce：获取 vscodeapi 并依次执行 vscodeInits.ts 中的初始化数组
        -> initInlineRun({vscodeapi, reconnect:true})
           -> 注册 keyboardShortcut、初始化共享 RunCodeContext、启动事件循环
     -> 每个连接只初始化一次；30 秒内未检测到服务则返回超时错误

VS Code 按下 Ctrl+Enter
  -> extension 命令 pxseedbridge4vscode.customCommand
  -> extensionEntry.onCustomCommand -> vscodeapi.postEvent('keyboardShortcut')
  -> inlineRun.tsx: handleRunRequest()
     -> 保存文件 / 获取当前编辑器文本、选区、光标
     -> 提取代码块、重写相对 import
     -> workerSide.transpileTypescript 转译 TS
     -> RemoteRunCodeContext.runCode（ServerHostWorker1）
     -> 收集 console.data 事件 + inspectCodeContextVariable 检查返回值
     -> 短文本/数字：格式化后作为短结果
     -> 复杂对象：生成精简摘要 + objectViewer URL
     -> vscodeapi.setInlineDecoration 分发显示
        -> asComment：在代码块末尾插入 // => 结果 注释
        -> 其他非运行结果：自动打开「pxseed 运行结果」Webview 显示完整文本

点击查看复杂对象
  -> CodeLens
  -> vscodeapi 注册的 pxseedbridge4vscode.inlineRun.viewObject 命令
  -> 打开/复用 VS Code Webview 面板（iframe 加载 objectViewer 页面 URL）
  -> objectViewer.tsx 加载并复用共享 RunCodeContext 懒加载展开对象
```

## 关键实现说明

### 1. 共享 RunCodeContext

`inlineRun` 与对象查看器窗口需要访问同一份运行上下文，否则查看器无法按访问路径懒加载对象属性。

`workerSide.ts` 中新增 `getOrCreateSharedRunCodeContext(id)`：在 `ServerHostWorker1` 内维护一个 `Map<string, RunCodeContextConnector>`，按 id 复用同一个 `LocalRunCodeContext`。

- `inlineRun.tsx` 使用固定 id：`partic2/pxseedbridge4vscode/inlineRun`，通过远程代理获得 connector 后包装成 `RemoteRunCodeContext` 使用。
- `objectViewer.tsx` 只获取同一个 connector 代理，并通过 `RemoteCodeContextInspector` 调用 `callFunction` 检查变量；不启动第二个事件拉取循环，避免共享 connectorId 的事件竞争。

### 2. 编辑器内 TextDecorator

`vscodeapi.ts` 中新增：

- `setInlineDecoration(args)`：按文件与 `entryId` 保存结果记录（支持 `kind: 'running' | 'output' | 'error'`、`asComment` 标记），并通过 `latest` 标记最后运行的代码块。
- 短结果注释：当 `kind === 'output' && asComment === true` 时，使用 `vscode.WorkspaceEdit` 在代码块末行末尾追加 ` // => 结果` 注释；通过 `resultCommentRecords` 记录旧注释后缀，重复运行时替换旧注释，跨行移动时也能按后缀定位并清理。
- 结果 Webview：非短结果（`kind !== 'running' && !asComment`）自动打开或更新「pxseed 运行结果」Webview（`preserveFocus: true`，不打断当前编辑），面板以 `<pre>` 保留换行显示完整结果，并提供「复制结果」按钮通过 `postMessage` 写剪贴板。
- 文本换行显示：`inlineRun.tsx` 的 `formatDisplayString` 在字符串含 `\r`/`\n` 时输出为反引号包裹的实际换行文本（如 `` `a\nb` `` 的实际多行形式），而不是 `JSON.stringify` 产生的 `\n` 转义序列。
- `appendSharedConsoleOutput(text)` / `setSharedConsoleOutput(text)`：维护所有代码块共用的控制台输出文本，并刷新查看面板与 CodeLens。
- `clearSharedConsoleOutput()`：清空共享控制台输出并刷新面板与 CodeLens；控制台输出面板顶部提供「清除输出」按钮触发该操作。
- `clearInlineDecorations(args?)`：清理结果记录、移除对应注释，并在需要时关闭当前结果 Webview。
- 结果查看/复制命令：`pxseedbridge4vscode.inlineRun.viewResult` 打开对应结果 Webview；`pxseedbridge4vscode.inlineRun.copyResult` 通过 `vscode.env.clipboard.writeText` 复制完整结果，对应非注释结果的 CodeLens。
- 装饰仅用于 `running` 状态：`applyInlineDecorations` 只渲染 `running` 条目的 `Running...` 行尾提示，`output`/`error` 不再渲染 TextDecorator 行尾内容。
- 同一文件支持保留多个代码块的结果：按 `entryId`（代码块起止位置）区分条目，重复运行同一代码块会更新该条目的结果，运行其他代码块不会清除旧代码块的结果。
- 支持多个代码块并发运行：每次运行生成独立 `runId` 与活动运行状态，不再有全局单任务锁。重复运行同一代码块会取消旧活动运行，避免旧结果覆盖新结果。
- 控制台输出为所有代码块共用的统一缓冲区，不再按代码块分开存储；运行任意代码块只会追加到共享输出，不会切换为某个代码块专属日志。只有最后运行的代码块显示「查看控制台输出」CodeLens，点击后查看共享控制台输出。
- 每个结果显示都提供「清除结果显示」CodeLens（`$(trash) 清除结果显示`），点击后清除该块对应的注释/记录与 CodeLens；禁用功能时清除全部结果与注释。
- `console.*` 输出不再拼接到编辑器内结果文本，而是写入上述共享控制台输出，并在最后运行的代码块上方提供「`$(output) 查看控制台输出 (行数)`」CodeLens，点击后在侧边 Webview 面板中查看完整共享输出。运行过程中会以 100ms 节流实时刷新共享控制台输出，因此无需等待运行结束即可点击查看；若控制台输出面板已打开，新输出也会实时刷新到面板中。

### 3. 复杂对象点击入口

结果装饰已移除悬停链接，点击入口统一使用代码块上方的 CodeLens：

1. **查看完整对象**：`vscode.languages.registerCodeLensProvider` 针对有 `viewObject` 的结果记录返回可点击 CodeLens。
2. **查看完整结果 / 复制结果**：针对非短注释结果提供，分别打开结果 Webview 与写入剪贴板。

命令处理函数 `pxseedbridge4vscode.inlineRun.viewObject` 位于 `vscodeapi.ts`，收到 viewerUrl 后：

- 通过 `openObjectViewerWebview` 创建或复用名为 `pxseed 对象查看器` 的 WebviewPanel（`vscode.ViewColumn.Beside`、`retainContextWhenHidden: true`）；
- 在 panel 内使用 iframe 加载 objectViewer 页面 URL；
- 再次点击查看另一对象时会复用同一面板并替换 iframe 内容，面板关闭后自动清空引用。
- 失败时通过 `vscode.window.showErrorMessage` 提示错误。

### 4. VS Code Webview 面板

相比旧的 electron4pxseed 悬浮窗方案，默认使用 VS Code 自带 Webview：

- 不需要额外 Electron 运行时与等待启动，资源占用更小；
- 面板受 VS Code 生命周期管理，关闭即销毁；
- 限制是无法实现系统级 `alwaysOnTop`，面板位于编辑器区域侧边（用户可手动拖成独立窗口）。
- `electron4pxseed/client.ts` 的 `openElectron4PxseedWebview` 仍保留可选 `windowOptions` 参数（已支持 `alwaysOnTop` 等），以便未来需要时接入置顶悬浮窗口。

### 5. 对象查看器页面

`objectViewer.tsx` 为 Webview iframe 内加载的独立页面：

- 从 URL 读取 `__pxprpcKey`、`__ctxId`、`__var`。
- 为兼容 Webview iframe 的第三方存储限制，不再依赖持久化配置；改为通过 `getPxseedUrl()` + `addClient({ persistent: false })` 在内存中直接注册 ServerHost 与 ServerHostWorker1 客户端。
- 连接 `ServerHostWorker1`，获取共享 connector，用 `inspectCodeContextVariable` 拉取根对象首层数据（`maxDepth: 1, maxKeyCount: 100`）。
- 使用 `partic2/CodeRunner/Component1` 的 `ObjectViewer` 渲染；展开节点时由 `UnidentifiedObject.identify` 回调 `RemoteCodeContextInspector.fetchObject` 继续懒加载。

### 6. 快捷键事件路由

`vscodeapi.ts` 的 `waitEvent(filter?)` 支持按事件类型过滤：

- `inlineRun` 使用 `waitEvent('keyboardShortcut')`，并带 15 秒超时清理失效等待者。
- `postEvent('keyboardShortcut', ...)` 优先投递给显式等待快捷键的消费者，避免与 Notebook 页面同时响应同一个 `Ctrl+Enter`。
- 其他事件仍按原逻辑广播给兼容的等待者。

### 7. 主动启动 VS Code 与插件服务检测

- **设置启动命令**：`webui.tsx` 的 `InlineRunToggle` 提供输入框设置 VS Code 启动命令（`localStorage` 键 `pxseedbridge4vscode.inlineRun.vscodeCommand`，默认 `code`），勾选复选框或点击「启动 VS Code 并连接」都会按该命令主动启动。
- **启动命令执行**：`vscodeLauncher.ts` 运行在 ServerHost 侧，WebUI 通过已有 `ServerHostRpc` 连接使用 `importRemoteModule` 调用 `launchVscodeCommand(command)`，内部使用 `child_process.spawn(command, { shell: true, detached: true, stdio: 'ignore' })` 启动，支持 `code`、完整路径和命令行参数。
- **服务检测与初始化**：`vscodeConnection.ts` 的 `launchVscodeAndInit` 启动命令后，每 3 秒调用一次 `probeVscodeServiceOnce` 仅探测 VS Code 扩展宿主 TCP 插件服务，整体超时 30 秒；检测成功后调用 `connectAndInitOnce` 获取 `vscodeapi`，并依次执行独立文件 `vscodeInits.ts` 中的 `vscodeConnectionInits` 初始化数组（当前包含 `initInlineRun`）。初始化不受单次探测超时限制，且通过 `lastInitializedApi` 与串行队列保证每个连接只初始化一次。
- **主动探测与状态显示**：WebUI 的「探测连接」按钮调用 `probeVscodeService(initFeatures)`：若已有连接则通过 `vscodeapi.ping()` 验证存活；否则重新探测 TCP 服务，并在勾选启用时执行初始化。页面持续显示 `VS Code 服务状态：已连接 / 未连接 / 未检测`。
- **可扩展初始化数组**：`vscodeInits.ts` 独立维护 `vscodeConnectionInits`，后续新增功能只需实现 `(ctx: VscodeConnectionInitContext) => Promise<void>` 并加入数组即可。
- **取消/重复触发**：取消勾选会递增 `launchGeneration` 并中止等待循环、清理结果；重复点击启动会中止上一次等待并重新启动。
- **连接端点可配置**：`utils.ts` 增加 `setVscodeExtensionEndpoint(host, port)` 与 `resetVscodeConnection()`，统一管理 `vscodeExtensionRpc`、`vscodeapiFuture` 的获取和重置。

## 复杂度判定与显示策略

- 结果检查参数：`maxDepth: 2, maxKeyCount: 100`。
- 简单判定 `isComplexInlineValue`：
  - 原始类型、`Date`、`MiscObject` 视为简单；
  - 数组长度 > 10、对象键数 > 10、嵌套超过 2 层、`UnidentifiedObject`、`ArrayBuffer`/TypedArray 视为复杂。
- 复杂对象内联摘要：`maxDepth: 2, maxKeys: 4`，超出部分显示 `... N more`。
- 简单对象内联格式：`maxDepth: 3, maxKeys: 20`。
- 短结果注释条件：`kind === 'output'`、格式化文本不含换行，且结果类型为字符串（长度 ≤ 120）/数字/bigint/boolean/null/undefined；满足时插入 ` // => 结果` 注释，否则打开结果 Webview。
- 完整结果：最长 100000 字符；错误堆栈不再截断，完整显示在结果 Webview 中。

## 涉及文件

| 文件 | 作用 |
| --- | --- |
| `src/partic2/pxseedbridge4vscode/inlineRun.tsx` | `initInlineRun` 初始化、事件循环、代码提取/转译/执行/结果格式化 |
| `src/partic2/pxseedbridge4vscode/vscodeConnection.ts` | 启动 VS Code、每 3 秒探测插件服务（30 秒超时）、主动探测、连接后执行初始化数组 |
| `src/partic2/pxseedbridge4vscode/vscodeInits.ts` | 独立初始化数组文件，当前包含 `initInlineRun` |
| `src/partic2/pxseedbridge4vscode/extensionEntry.ts` | VS Code 扩展宿主 TCP 插件服务启动 |
| `src/partic2/pxseedbridge4vscode/vscodeLauncher.ts` | ServerHost 侧主动启动 VS Code 命令 |
| `src/partic2/pxseedbridge4vscode/utils.ts` | VS Code 扩展宿主 RPC/API 连接管理与重置 |
| `src/partic2/pxseedbridge4vscode/workerSide.ts` | Worker 侧 TS 转译辅助、共享 RunCodeContext 注册表 |
| `src/partic2/pxseedbridge4vscode/vscodeapi.ts` | 扩展宿主 RPC：TextDecorator、CodeLens、查看对象命令、Webview 面板 |
| `src/partic2/pxseedbridge4vscode/objectViewer.tsx` | VS Code Webview 中的对象查看器页面 |
| `src/partic2/pxseedbridge4vscode/webui.tsx` | WebUI 启用复选框、VS Code 启动命令设置与启动连接状态提示 |
| `src/partic2/electron4pxseed/client.ts` | `openElectron4PxseedWebview` 预留窗口选项支持（置顶等，当前默认未使用） |

## 注意事项

- 修改 `vscodeapi.ts` 后需要重载 VS Code 扩展宿主（Reload Window），使扩展宿主加载新版本模块。
- 修改浏览器侧模块后需对 WebUI 页面硬刷新。
- 对象查看器默认在 VS Code 侧边 Webview 中打开；Webview iframe 内已改为内存注册 RPC 客户端，避免第三方存储隔离导致连接失败。
- 查看器通过 `localScope` 中保存的结果变量访问对象，变量保持可访问期间都能展开；重新启用 / 重启服务后旧窗口可能失效，重新按 `Ctrl+Enter` 即可。
- 共享上下文固定使用一个 id，适合单用户本地开发场景；如后续需要多会话隔离，可将 id 改为按编辑器/会话生成并随 URL 传入。
- 如果将来确实需要系统级置顶悬浮窗，可在查看对象命令中增加一个 `electron4pxseed` 分支，复用 `openElectron4PxseedWebview(viewerUrl, undefined, { alwaysOnTop: true, ... })`。

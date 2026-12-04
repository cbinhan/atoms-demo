# Step 2：预览运行时（解析、拼装、沙箱、持久化）

## 背景

“生成的应用以可视化网页展示”和“生成应用自身的数据持久化”这两件事，都取决于这一步。先把纯逻辑做扎实并配上单测，再用一个调试页在浏览器里验证。这一步不接入模型。
§8.2 列出的沙箱行为已经实测验证过，可以直接采用。
相关章节：SPEC §7、§8。

## 任务

1. **流式解析器** `src/lib/protocol/file-stream-parser.ts`，按 §7 实现。单测采用表驱动，覆盖以下情况：
   - 多文件
   - delete 和 summary
   - 标签被切断
   - 单引号和双引号
   - CRLF 换行
   - 内容被 ``` 包裹
   - 标签外的说明文字
   - 未闭合（truncated）
   - 空文件

   另外加分块模糊测试：每个用例在每个位置切成两块，以及用固定种子随机切成多块，结果都必须和整块输入一致。
2. **合并** `src/lib/protocol/apply-changes.ts`，按 §7 实现，并写单测。
3. **第三方库**：
   - 安装 `@tailwindcss/browser`、`lucide`、`chart.js`。
   - 编写 `scripts/copy-vendor.mjs`：在各包的 dist 中找到浏览器可直接使用的构建，复制为 `public/vendor/tailwind.js`、`lucide.js`、`chart.js`。
   - 新增 `pnpm vendor` 脚本，执行一次，并把复制出的文件提交进仓库。
4. **运行时契约** `src/lib/runtime/contract.ts`：导出 `RUNTIME_CONTRACT_PROMPT`（§8.1 的文本）、各项限制常量和 vendor 白名单。
5. **bridge 脚本** `src/lib/runtime/bridge.ts` 和 `bridge-messages.ts`：
   - 实现 §8.4 中的 ready、error、rejection、storage 四种消息，以及 storage shim（含 1MB 上限）。
   - `bridge-messages.ts` 放 zod schema、`Issue` 类型和 `mapLine()`。
6. **拼装** `src/lib/runtime/assemble.ts`，按 §8.3 实现。单测覆盖以下情况：
   - 内联本地 CSS/JS
   - `/vendor` 引用保持不变
   - 外部资源被拦截并产生 warning
   - `</script` 被转义
   - 缺少 index.html
   - lineMap 能把错误行号映射回源文件
7. **静态自检** `src/lib/runtime/static-check.ts`，按 §8.5 用 acorn 实现，并写单测。
8. **预览组件**：
   - `src/components/preview/preview-frame.tsx`：props 包括 files、projectId、versionId、scope、onIssue、onReady。
   - `src/hooks/use-preview-bridge.ts`：实现消息校验、行号映射、去重、按 scope 持久化应用数据（§8.4）。
9. **调试页** `/dev/runtime-lab`：生产环境返回 404。内置 3 个写死的示例：
   - Todo：用 Tailwind、lucide、localStorage。
   - 图表：用 Chart.js。
   - 故意出错：一个 `undefinedFn()` 调用，加一个未处理的 rejection。

   页面上同时显示收到的 bridge 消息、映射后的问题（文件:行号），以及已持久化的应用数据。

## 不要做

- 不接入 LLM，不写 API，不做工作区。

## 完成标准

- [ ] `pnpm typecheck && pnpm lint && pnpm test` 通过。
- [ ] 在 `/dev/runtime-lab` 中检查以下几点：
  - Todo 示例样式和图标正常；添加数据后刷新整个页面，数据还在。
  - 图表示例能正常渲染。
  - 出错示例显示 2 条问题，第一条定位到正确的文件和行号。

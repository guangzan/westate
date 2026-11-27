# Contributing

感谢参与。提交前请确保：

```bash
pnpm install
pnpm typecheck
pnpm test:coverage
pnpm build
pnpm size
```

- 新增行为需要测试；修复 bug 请先补回归测试。
- 保持核心入口体积：`pnpm size` 超过阈值会失败。
- 文档中的 API 变更需同步更新 `README.md`（全部文档都在这一个文件内）。
- 提交信息建议使用 Conventional Commits（`feat:`、`fix:`、`docs:`、`perf:`）。

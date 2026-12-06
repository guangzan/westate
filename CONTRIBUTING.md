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

## 发布

发版由 tag 触发 `.github/workflows/release.yml`，通过 npm Trusted Publisher 的 OIDC 认证，不需要 `NPM_TOKEN`。

1. 更新 `package.json` 的 `version` 和 `CHANGELOG.md` 后提交。
2. 打 tag 并 push。tag 必须与 `package.json` 的版本一致（`v` 加版本号）：

   ```bash
   git tag v0.1.2
   git push origin v0.1.2
   ```

预发布版本（版本号含 `-`，如 `0.1.2-alpha.0`）会按第一个预发布标识发布到对应的 dist-tag（如 `alpha`、`beta`、`rc`），正式版本发布到 `latest`。

npm 包设置里的 Trusted Publisher 绑定 `guangzan/xinhao` 和 `release.yml`，改 workflow 文件名会让发布失效。

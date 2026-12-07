# Contributing

感谢参与。需要 Node.js 22 及以上版本。提交前请确保：

```bash
pnpm install
pnpm run lint
pnpm typecheck
pnpm test:coverage
pnpm build
pnpm typecheck:dist
pnpm size
pnpm example:prepare
pnpm example:check
```

- 新增行为需要测试；修复 bug 请先补回归测试。
- 保持核心入口体积：`pnpm size` 超过阈值会失败。
- 文档站内容在 `docs/content/docs/`，`README.md` 是 npm 页面入口。API 变更需同步更新两处。
- 提交信息建议使用 Conventional Commits（`feat:`、`fix:`、`docs:`、`perf:`）。

## 发布

发版用 `bumpp` 一条命令完成：提升版本、提交、打 tag、推送，随后由 tag 触发 `.github/workflows/release.yml`。GitHub Actions 通过 npm Trusted Publisher 的 OIDC 认证发布，不需要 `NPM_TOKEN`。

1. 先手写更新 `CHANGELOG.md`，提交。`bumpp` 只改版本号，不会改这个文件。
2. 运行 `pnpm release`，选择版本类型。预发布选 `next`，脚本固定使用 `alpha` 标识，`bumpp` 会更新 `package.json`，提交 `chore(release): <version>`，打 tag `v<version>` 并推送。
3. workflow 校验 tag 与 `package.json` 版本一致，构建、测试后发布到 npm，并用 `changelogithub` 生成 GitHub Release notes。重复运行是安全的：已发布的版本会跳过 publish。

预发布版本（版本号含 `-`，如 `0.1.2-alpha.0`）先发布到对应的预发布 dist-tag（如 `alpha`、`beta`、`rc`）。如果此时 `latest` 本身仍是预发布版本，workflow 会自动把它指到新版本，所以 `npm install xinhao` 总是拿到最新版本，不再需要手动 `npm dist-tag add`。第一个正式版本发布后，`latest` 归正式版本所有，之后的预发布不会覆盖它。

npm 包设置里的 Trusted Publisher 已绑定 `guangzan/xinhao` 和 `release.yml`，并启用了 **Allow npm dist-tag**。改 workflow 文件名会让发布失效。

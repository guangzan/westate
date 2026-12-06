# westate docs

文档站点，使用 [Fumadocs](https://fumadocs.dev) 构建，静态导出后部署到 GitHub Pages。

## 本地开发

```bash
cd docs
pnpm install
pnpm dev
```

打开 http://localhost:3000。

## 构建

```bash
pnpm build
```

产物在 `docs/out/`。项目部署在 `https://guangzan.github.io/westate/`，构建时通过 `NEXT_PUBLIC_BASE_PATH=/westate` 设置子路径：

```bash
NEXT_PUBLIC_BASE_PATH=/westate pnpm build
```

## 内容

- 页面：`content/docs/`
- 侧边栏顺序与分组：`content/docs/meta.json`
- 主题与排版：`app/global.css`
- 导航、品牌与页头：`app/(docs)/layout.tsx`、`components/`

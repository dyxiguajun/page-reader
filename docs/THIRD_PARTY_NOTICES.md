# 第三方 UI 资源与授权

随 Page Reader 源码与安装 ZIP 一起分发。使用者分发或修改这些资源时，应继续保留对应版权及完整许可声明。

| 资源 | 使用范围 | 完整许可 |
| --- | --- | --- |
| `@radix-ui/colors` 3.0.0 | gray / blue / amber / red 的 light、dark CSS，未修改 | [MIT · Copyright (c) 2021 Radix](../src/vendor/radix-colors/LICENSE) |
| `lucide-static` 1.57.0 | 12 个 SVG 图标，整理为本地 symbol sprite；绘图属性由项目 CSS 统一提供 | [ISC · Lucide Icons and Contributors；内含 Feather MIT · Cole Bemis](../src/vendor/lucide/LICENSE) |

MIT 与 ISC 均允许商用、复制、修改及分发，要求保留版权和许可声明。上述许可证未要求公开使用者项目的全部源码或在产品界面展示署名。其他第三方品牌、商标和独立素材不在此授权范围内。

固定版本的来源、校验摘要、图标清单及修改说明：[src/vendor/sources.json](../src/vendor/sources.json)。

官方固定版本许可：[Radix Colors 3.0.0](https://github.com/radix-ui/colors/blob/3.0.0/LICENSE)、[Lucide 1.57.0](https://github.com/lucide-icons/lucide/blob/1.57.0/LICENSE)。这里只引入颜色与图标资源；shadcn/ui、Bootstrap、Pico CSS 的组件、代码和素材未打包进入扩展。

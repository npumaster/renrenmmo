# 第三方内容与许可证

[MITNC-1.0 主许可](LICENSE)、[附加署名协议](ATTRIBUTION.md) 和[商业运营附加协议](COMMERCIAL.md) 适用于人人Codex 享有版权或获准按这三份协议发布的原创内容。既有第三方贡献、第三方依赖及下列素材继续适用各自的授权和署名要求。

## Quaternius 素材

六种人物身体、32 种发型、38 段基础人物动画、精选自然模型、动物、怪物、蒙皮服装以及全部三维道具和装备模型来自 Quaternius，并依据 CC0 1.0 Universal 提供。自然模型包括树木、岩石、灌木、蘑菇和花草；动物与怪物包括狼、蛮牛、软泥、菇怪、幽魂、恶魔和巨龙；道具和装备包括金币、药水、剑斧锤盾、手枪、男女农夫与游侠服装、食物、钥匙、书卷、器皿、旅行用品、战技徽记、冒险者告示牌、宝箱、营火和村庄摊位：

[角色增强贴图](packages/client/public/models/surfaces-v1/manifest.json)来自 Universal Base Characters 与 Modular Character Outfits - Fantasy。服装贴图经缩放和 WebP 压缩，皮肤使用原法线、粗糙度和从原始身体网格烘焙的局部环境遮蔽。

[地表与足印](packages/client/src/assets/landscape/ground-manifest.json)使用 Universal Base Characters 的标准男性基础脚部和 Modular Character Outfits - Fantasy 的游侠靴底绑定网格提取压痕。林下落叶使用 Stylized Nature MegaKit 的 `Leaves_NormalTree.png` 透明通道。坡度由项目现有的草地、泥土和石板颜色图计算。

- [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html)
- [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html)
- [Stylized Nature MegaKit](https://quaternius.com/packs/stylizednature.html)
- [Ultimate Animated Animal Pack](https://quaternius.com/packs/ultimateanimatedanimals.html)
- [Ultimate Monsters](https://quaternius.com/packs/ultimatemonsters.html)
- [Fantasy Props MegaKit](https://quaternius.com/packs/fantasypropsmegakit.html)
- [Ultimate Gun Pack](https://quaternius.com/packs/ultimategun.html)
- [LowPoly Medieval Weapons](https://quaternius.itch.io/lowpoly-medieval-weapons)
- [Modular Character Outfits - Fantasy](https://quaternius.itch.io/modular-character-outfits-fantasy)

本期新增的 31 个场景模型来自 Fantasy Props MegaKit Pro；随包的 CC0 许可证保存在 `packages/client/public/models/props/LICENSE.txt`，来源、模型清单与源文件摘要见同目录 `manifest.json`。Bestiary 素材未纳入项目。

工坊手枪取自 Ultimate Gun Pack 的 `OBJ/Pistol_2.obj` 与同名 MTL；生成脚本为 `tools/models/build-firearms.mjs`，源模型、材质和随包 CC0 授权摘要保存在 `packages/client/public/models/firearms-manifest.json`。手枪动作来自同一 Universal Animation Library（Pro）随包 CC0 授权；未导入 QAL 素材。

本仓库包含经过压缩、拆分或格式转换的派生文件。CC0 允许复制、修改、分发和商业使用，使用者仍可直接依据 CC0 使用这些第三方素材。

## TextureCan 动物毛皮贴图

狼与蛮牛新增的皮肤图集分别派生自 TextureCan 的 [Mink Fur Coat / Fabrics 0059](https://www.texturecan.com/details/399/) 和 [Fur Texture of Animals / Fabrics 0037](https://www.texturecan.com/details/266/)。使用免费 1K 包中的颜色、灰度高度和粗糙度原图；它们不是 Quaternius 原模型自带贴图，也不是 AI 生成图。

TextureCan 的[许可说明](https://www.texturecan.com/terms/)声明资源采用 CC0 1.0，并允许商用及随项目再分发。原图、下载地址及压缩包摘要见 `tools/models/creature-skins/sources.json`，CC0 正文位于同目录 `LICENSE-CC0.txt`。构建时进行去色校色、绑定姿态投射和 UV 图集烘焙，运行时仍使用 Quaternius 原有模型与动作。

## Kenney 特效贴图

营火、锻造与手枪枪口火光使用 Kenney Particle Pack 1.1 的 `flame_01.png`、`spark_04.png`，授权为 CC0。原始页面为 https://kenney.nl/assets/particle-pack，本次从 https://github.com/Calinou/kenney-particle-pack 镜像获取，并核对随包许可证。来源清单、源文件摘要与许可证位于 `packages/client/public/effects/`；`tools/models/build-effects.mjs` 将原图缩小至 256 像素。

## 七桥之声

[游戏音频](packages/client/src/assets/audio/manifest.json)使用下列 CC0 1.0 采样。人人Codex 为《人人大陆》编写乐谱、编配、音效分层和混音，包含重新采样、变调、滤波、剪辑、合成与 MP3 编码。原始采样各自保留原授权。

- [Versilian Studios Chamber Orchestra 2 Community Edition](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e) 的弦乐、木管、铜管、竖琴与打击乐采样。制作团队包括 Sam Gossner、Simon Dalzell 和 Elan Hickler。
- Kenney 的 [RPG Audio](https://kenney.nl/assets/rpg-audio)、[Impact Sounds](https://kenney.nl/assets/impact-sounds) 和 [Interface Sounds](https://kenney.nl/assets/interface-sounds)，用于脚步、物品、战斗、倒地与界面反馈。
- Thimras 的 [Park Ambiences](https://opengameart.org/content/park-ambiences)，使用鸟鸣、河流与风声录音片段。河水与风声也用于部分怪物的倒地音效。

采样文件与 SHA-256 记录在素材库 `scripts/audio/sources.json`。发布包清单保留该来源清单的指纹。制作与复核步骤见[音频说明](docs/AUDIO.md)。

## 登录背景

登录背景使用 Thomas Cole 于 1837 年创作的 *The Departure*。美国国家美术馆将该作品标记为公有领域。

作品页面：<https://www.nga.gov/artworks/166439-departure>

## 中文字体与符号

游戏在 `packages/client/src/assets/fonts/` 分发下列字体的 WOFF2 子集，使用 SIL Open Font License 1.1。裁剪、去除提示信息并改名后的字体保留原始版权声明。字体随构建产物一起分发，许可原文位于站点的 `licenses/fonts/` 目录。

| 派生字体 | 原始字体 | 版权及许可原文 |
| --- | --- | --- |
| Renren Serif | [Adobe 思源宋体 SC 2.003R](https://github.com/adobe-fonts/source-han-serif/tree/2.003R) | [Adobe · Serif.txt](packages/client/public/licenses/fonts/Serif.txt) |
| Renren Sans | [Adobe 思源黑体 SC 2.005R](https://github.com/adobe-fonts/source-han-sans/tree/2.005R) | [Adobe · Sans.txt](packages/client/public/licenses/fonts/Sans.txt) |
| Renren Symbols | [Noto Sans Symbols](https://github.com/google/fonts/tree/8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5/ofl/notosanssymbols) 和 [Noto Sans Symbols 2](https://github.com/google/fonts/tree/8b0a1d0f5983c89bc2b93f1b5fb55f9e252744b5/ofl/notosanssymbols2) 的六个符号 | [The Noto Project Authors · OFL.txt](packages/client/public/licenses/fonts/OFL.txt) |

原始文件地址、SHA-256 和分包字符见[字体清单](packages/client/src/assets/fonts/manifest.json)。

## 软件依赖

项目依赖列在各 `package.json` 和 `pnpm-lock.yaml` 中。依赖包适用其各自许可证，安装后的许可证文本由包管理器保留在对应软件包中。

## 人人大陆持械动作

可选的持杖待机、持杖奔跑（`Staff_Run`）、法杖施法和双手斧锤动作来自人人大陆素材库的 `generated/animations/Staff/` 和 `generated/animations/TwoHandAxe/`。本项目按角色骨架适配、裁剪并压缩了片段。公开仓库保留构建脚本和[来源、版本摘要与动作清单](packages/client/combat-manifest.json)。动作包单独存放在本机的 `local-assets/combat/`，完整游戏构建按清单加载到 `dist/models/combat/`。未安装时游戏使用 Quaternius 基础动作。

素材库随附的《人人大陆》游戏素材版权与商业使用许可协议（`renrenmmo-3dview/版权协议.md`，版本 1.0）将新增原创动作列为人人大陆和人人Codex的专有内容。项目代码的许可和第三方素材的 CC0 声明不涵盖这部分原创动作。使用与分发请核对素材库协议和相应授权文件。

## meshoptimizer

远景人物的索引简化使用 meshoptimizer 1.1.1，分发时保留下列许可。

MIT License

Copyright (c) 2016-2026 Arseny Kapoulkine

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

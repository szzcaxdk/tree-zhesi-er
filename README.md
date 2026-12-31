# tree-zhesi eR · 者思工作台

在单张双色方纸上试折、塑形和反查纸层，把试作摊回原纸，编辑山谷并检验静态平折层序。工作流参考 szzc 与 Kei Morisue 的 [《2WD Origami Design》](https://note.com/dangerous_fold/n/n580a1e74ca14)。名称致意 eR 与 [Robert J. Lang 的 TreeMaker](https://langorigami.com/article/treemaker/)。

[打开工作台](https://szzcaxdk.github.io/tree-zhesi-er/)

## 两分钟试折

1. 选「空白方纸」并新建。在左图把右上角拖到右下角，再把右下角拖到左下角。检查右侧的山谷。第二道折轴穿过两层，在原纸上分成山、谷两段。
2. 切到「查纸层」，点左图的重叠区域。用 ↑ ↓ 逐层查看涂色面和原纸位置。点右图可反查某处纸料是否被遮住。再点一次工具退出。
3. 点击「复制并展开」保存版本。选择「试平折」，可从这张 CP 求得四层静态解。折后摆放方向和多解时的层序可能与原动作不同。点「恢复立体」返回副本当时的造型。
4. 换成「双层对折」，在「对点折」里选择「只翻选中纸瓣」。把最上层的右下角向上拖到折边。观察色带和新增的那一道山折。若想翻起下面的纸，先用「看背面」换到另一侧。

## 常用操作

- **精确折叠**　对点折自动取起点与终点的垂直平分线。角点、边中点、中心和 22.5° 方向参与吸附，按住 Shift 临时关闭。锐折用两个点指定折轴。「常用折线」按当前平折形状的外接矩形取线，可换边、反向、调整角度、定折。±180° 折平后可以继续叠折。
- **自由塑形**　拉尖从原纸边或纸角拖出两片相连的尖面，宽度可调。默认塑性 100%，松手保形。抓拉可用 Shift 抬高或下压。在叠层里挑起内层会带动上方覆盖的纸。塞纸先选要移动的部分，再点目标夹层上方的面。若贴得太紧，请先挑开。固定点可再次点选解除。
- **防穿色**　默认开启。两层相穿时，优先参考已有层序、相接折边的弯折方向和连续纸面的遮挡关系。取消勾选可对照原始深度。旧造型有碎片翻面时，可点「修复折返」调整局部网格，用 Ctrl+Z 撤销。若层序仍然不对，选「查纸层」，点重叠区，用 ↑ ↓ 找到想看的纸面，点「优先显示这层」。这项设置随工程保存，只影响当前这一侧的预览，可随时清除。
- **改图**　折叠后右图跟随当前纸样，第一次手工编辑时会生成副本。可切换旧副本，用「•••」改名或移除。拖动描线，单击已有线改线型。移点联动相邻线段，分段后可单独改山谷。镜像补线可补全左右或上下，重合且标记冲突时保留原图。滚轮缩放，两图都支持中键平移。右键在左图旋转，在右图平移。
- **检查**　检查纸内断点、奇数度、川崎和前川条件、重合冲突、待定线。点击图下提示切换问题。试平折使用 Flat-Folder 求一组层序。若导入的方纸 CP 可解析但未能求解，仍可在右侧修线，左侧保留原造型。
- **存档与打印**　工程库仅存于当前浏览器。可另存命名工程，导入或打开其他工程前保留恢复点，最多保留最近五个自动恢复点。下载 .zhesi 文件用于备份或跨设备传递。导出 CP、FOLD、SVG 或按毫米尺寸打印，打印前选合适纸型、100% 缩放，按 50 mm 标尺复核。
- **快捷键**　F 对点折，I 查纸层，0 锐折，1–9 依次抓拉、固定、夹捏、压折、挑层、塞纸、扭转、旋转、拉尖。Enter 定折、Esc 取消、Ctrl+Z 撤销、Ctrl+Shift+Z 重做、Ctrl+S 下载工程。

## 适用范围

- 方纸 CP / FOLD 支持 4–450 条输入线。支持对应二维原纸和三维折态的 FOLD 帧。单工程最多 30 份副本，单纸网格少于 5000 个顶点。
- 等距平折用三角形层序判定同深度的遮挡。单瓣按纸料连接选择，检查起始面的遮挡。不同区域形成循环的层序目前无法整面排序。静态解不保证唯一，也不保证有连续无碰撞的折法或能用有厚度的纸实现。
- 自由塑形允许拉伸。网格边长偏差取各网格边相对原纸长度的最大绝对偏差。已有起伏时锐折沿原纸坐标弯折。挑层、塞纸只处理局部接触和目标位置，快速拖动及复杂叠层仍可能穿插。材料参数未经实纸标定。
- 抓拉纸心时，若调整相邻网格仍会使纸面翻穿，拖动会停在翻穿前。主动翻面请用「对点折」或「锐折」。防穿色只处理遮挡预览。严重自交或缺少折痕和层序的旧工程仍可能判断有误。
- 等距锐折生成的直棱可自动合并为带山谷的线段。变形痕迹仅供描线参考。导出采用所选图中的折线，不包含灰色候选痕迹。未定折线的标记会保留。
- 自动档优先用 IndexedDB，容量允许时兼容旧版 localStorage。清理浏览器数据可能删除本机工程。重要版本请单独下载。

## 本地运行和测试

在仓库目录执行 `python -m http.server 8047 --bind 127.0.0.1`，打开 [本地工作台](http://127.0.0.1:8047)。也可用 Node 运行 `node tools/offline.mjs`，双击生成的 `tree-zhesi-offline.html` 离线使用。单文件版与网站的浏览器存储彼此独立，可用 .zhesi 互传。

用 Node 24 执行 `node --test` 运行几何、拾取、导入导出、接触、存档和编辑测试。程序与测试都无需安装 npm 依赖。

## 参考与依赖

- [DEFOX](https://github.com/kei-morisue/step-folder) 的 .cp 工作流与折态分层处理。
- [Flat-Folder](https://github.com/origamimagiro/flat-folder)，Jason S. Ku，MIT。使用提交 `d50004815fb738d009e5b87b2307fbaefa717ef0` 的求解模块。许可见 `vendor/flat-folder/LICENSE`。
- [Earcut 3.0.2](https://github.com/mapbox/earcut/tree/v3.0.2)，Mapbox，ISC。用于对导入的纸面多边形做三角剖分。许可见 `vendor/earcut/LICENSE`。
- [FOLD 规范](https://github.com/edemaine/fold)，用于交换展开图及已有折态。
- [Folding and Crumpling Adaptive Sheets](https://graphics.berkeley.edu/papers/Narain-FCA-2013-07/Narain-FCA-2013-07.pdf) 与 [Non-smooth Developable Geometry for Interactive Paper Crumpling](https://imagecomputing.net/old_storage/old_website2/publications/2015_tog_paper/index.html) 对永久折痕、纸面距离及纸张接触的处理。
- [SculptGL](https://stephaneginier.com/) 的网页雕塑工作流，以及 [Blender Grab](https://docs.blender.org/manual/en/4.3/sculpt_paint/sculpting/brushes/grab.html)、[Snake Hook](https://docs.blender.org/manual/en/latest/sculpt_paint/sculpting/brushes/snake_hook.html) 的局部抓拉与渐弱变形。

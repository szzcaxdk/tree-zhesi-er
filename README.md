# tree-zhesi eR · 者思工作台

在一张可换色的双面方纸上试作，复制当前立体造型并摊回原始纸面，再把重要折痕描成可编辑的展开图。方法来自 szzc 与 Kei Morisue 的 [《2WD Origami Design》](https://note.com/dangerous_fold/n/n580a1e74ca14)。名称致意 eR 与 [Robert J. Lang 的 TreeMaker](https://langorigami.com/article/treemaker/)。

[打开工作台](https://szzcaxdk.github.io/tree-zhesi-er/)

## 操作

1. 打开翻色示例、锐棱示例、空白方纸、揉软方纸或对折基本形。分别设置正反面颜色及纸张柔软度。塑性默认 100%，保留松手前的形状。调低后会回弹。延展余量控制施力时网格边可伸长的范围。
2. 右键拖动旋转相机，滚轮缩放。左侧工具对应数字键 1–9。「拉尖」会吸附纸边和纸角，以楔形拉出尖部，宽度可调。「锐折」在立体视图上方，快捷键是 0。点两个位置形成贯穿纸面的折线，再调角度、换边、定折。定折后的直棱可以在展开副本上描出。按住 Shift 拖动可以抬高或下压。塞纸时先点要移动的部分，再选择目标纸层下方的位置。
3. 选择「复制并展开」。左侧保留立体状态，右侧显示该副本，并可切换查看旧副本或恢复其立体状态。
4. 在右侧描山折、谷折或待定线。可隐藏原始痕迹，使用等分网格或 22.5° 吸附。导出含纸边的 CP、FOLD 或 SVG。导出采用人工描线与导入的原有折线。
5. 网站在同一浏览器中自动保存。用「下载工程」拿到包含网格、颜色、展开副本和描线的 .zhesi 文件，也可以用「导入文件」重新打开。

## 导入和模拟范围

- .cp 与 .fold 用于单张未裁切的方纸。需要二维纸样，支持 4–450 条输入线。可以读取含对应二维展开图和三维折态的 FOLD 帧。其余文件交给 Flat-Folder 求平折几何与层序。
- 自由揉纸使用三角网格、局部接触和形变记忆。高塑性允许纸面像黏土一样延展，展开时仍使用最初的正方形纸张坐标。渲染会清理被另一面完全包围的极小反色斑，连续翻色和露出纸边的翻面仍直接显示。
- 锐折沿原始方纸坐标切分网格，再绕折线转动一侧。平纸上的锐折形成两个平面，已有揉皱时会沿纸面当前的折线弯曲。大角度叠折可先用预览检查层间关系。
- 痕迹分辨率受网格密度影响。紧密多层、快速移动和小缝塞纸仍可能发生穿插。材料参数未按真实纸材标定。
- 候选痕迹从纸面残余转角生成，可能包含揉软产生的细痕。描线可交给 DEFOX、Oriedita 等工具继续整理。折痕图的全局可折性需要另行验证。

## 本地运行

在仓库目录运行 `python -m http.server 8047`，访问 `http://localhost:8047`。项目无需构建或后端。纸样、求解和保存操作都在浏览器内完成。

## 参考与依赖

- [DEFOX](https://github.com/kei-morisue/step-folder) 的 .cp 工作流与折态分层处理。
- [Flat-Folder](https://github.com/origamimagiro/flat-folder)，Jason S. Ku，MIT。使用提交 `d50004815fb738d009e5b87b2307fbaefa717ef0` 的求解模块。许可见 `vendor/flat-folder/LICENSE`。
- [Earcut 3.0.2](https://github.com/mapbox/earcut/tree/v3.0.2)，Mapbox，ISC。用于对导入的纸面多边形做三角剖分。许可见 `vendor/earcut/LICENSE`。
- [FOLD 规范](https://github.com/edemaine/fold)，用于交换展开图及已有折态。
- [Folding and Crumpling Adaptive Sheets](https://graphics.berkeley.edu/papers/Narain-FCA-2013-07/Narain-FCA-2013-07.pdf) 与 [Non-smooth Developable Geometry for Interactive Paper Crumpling](https://imagecomputing.net/old_storage/old_website2/publications/2015_tog_paper/index.html) 对永久折痕、纸面距离及纸张接触的处理。
- [SculptGL](https://stephaneginier.com/) 的网页雕塑工作流，以及 [Blender Grab](https://docs.blender.org/manual/en/4.3/sculpt_paint/sculpting/brushes/grab.html)、[Snake Hook](https://docs.blender.org/manual/en/latest/sculpt_paint/sculpting/brushes/snake_hook.html) 的局部抓拉与渐弱变形。

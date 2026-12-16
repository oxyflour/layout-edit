# Librem 5 整机 STEP 模型拆分与组件约束定义

源文件：[librem-5.step](file:///c:/Projects/layout-edit/assets/vendor/librem-5.step)（155 MB，OpenCASCADE AP214 STEP 装配体，共 **1,446** 个独立 `MANIFOLD_SOLID_BREP` 实体）。  
结构化清单：[librem5-step-manifest.json](file:///c:/Projects/layout-edit/assets/data/librem5-step-manifest.json) · 约束模型：[librem5-constraints.json](file:///c:/Projects/layout-edit/assets/data/librem5-constraints.json)

> **坐标系约定**：  
> - **STEP 原始坐标系**：`+X` 朝右侧边框，`+Y` 朝机身顶部，`+Z` 朝正面屏幕；后盖外底面为 `Z = -7.20 mm`，屏幕正面为 `Z = +8.30 mm`（名义整机厚度 `15.50 mm`）。  
> - **工作台归一化坐标系**：`Workbench = STEP + [0, +1.5, +7.2] mm`（使后盖外表面对齐 `Z = 0`）。

---

## 一、 5 大类拆分结果与子组件清单（共 31 个子组件，1,446 个实体）

| 大类 | 实体数 | 总包络尺寸 (mm) | 汇总 STEP 文件 |
| :--- | :---: | :---: | :--- |
| **1. 模组 (`01-modules`)** | 29 | 72.345 × 150.122 × 15.500 | [01-modules.step](file:///c:/Projects/layout-edit/assets/split/01-modules.step) |
| **2. PCB (`02-pcb`)** | 1362 | 69.442 × 149.471 × 8.881 | [02-pcb.step](file:///c:/Projects/layout-edit/assets/split/02-pcb.step) |
| **3. 中框 (`03-midframe`)** | 20 | 75.100 × 153.000 × 12.300 | [03-midframe.step](file:///c:/Projects/layout-edit/assets/split/03-midframe.step) |
| **4. 电池 (`04-battery`)** | 8 | 60.000 × 57.000 × 10.700 | [04-battery.step](file:///c:/Projects/layout-edit/assets/split/04-battery.step) |
| **5. 其他定制件 (`05-custom-parts`)** | 27 | 76.600 × 152.800 × 14.720 | [05-custom-parts.step](file:///c:/Projects/layout-edit/assets/split/05-custom-parts.step) |

### 1. 模组 (`01-modules`, 16 个子组件 / 29 实体)

| 子组件 ID | 说明 | STEP 零件名 | 实体数 | 包络尺寸 W×D×H (mm) | STEP 坐标范围 `[min]..[max]` | 拆分文件 |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `display_lcm` | 显示模组 (LCM 总成) | `LIBREM5_LCM001`, `LIBREM5_LCM` | 2 | 69.900 × 147.720 × 4.250 | `[-34.95,-75.36,4.05]..[34.95,72.36,8.30]` | [display_lcm.step](file:///c:/Projects/layout-edit/assets/split/components/display_lcm.step) |
| `front_camera` | 前置摄像头模组 | `LIBREM5_FRONT_CA_SOLID_1..2` | 2 | 7.300 × 14.932 × 4.177 | `[14.37,57.62,3.12]..[21.67,72.56,7.30]` | [front_camera.step](file:///c:/Projects/layout-edit/assets/split/components/front_camera.step) |
| `rear_camera` | 后置摄像头模组 | `LIBREM5_BAKC_CA_SOLID_1..2` | 2 | 29.250 × 11.000 × 6.595 | `[-1.89,56.04,-5.12]..[27.36,67.04,1.48]` | [rear_camera.step](file:///c:/Projects/layout-edit/assets/split/components/rear_camera.step) |
| `speaker_box` | 底部扬声器音腔 BOX | `16_7`, `17_8`, `19_3` | 3 | 68.999 × 14.719 × 9.950 | `[-34.75,-76.42,-4.25]..[34.25,-61.70,5.70]` | [speaker_box.step](file:///c:/Projects/layout-edit/assets/split/components/speaker_box.step) |
| `earpiece` | 顶部听筒 (REC) | `REC_SB_0612` | 1 | 12.000 × 6.000 × 2.691 | `[-6.00,65.96,2.40]..[6.00,71.96,5.09]` | [earpiece.step](file:///c:/Projects/layout-edit/assets/split/components/earpiece.step) |
| `wifi_m2_2230` | Wi-Fi / BT M.2 2230 卡 | `TYPE_2230_S3_E_2` | 1 | 22.002 × 30.002 × 2.900 | `[-31.64,25.16,-3.85]..[-9.64,55.16,-0.95]` | [wifi_m2_2230.step](file:///c:/Projects/layout-edit/assets/split/components/wifi_m2_2230.step) |
| `modem_4g_m2` | 4G 基带 M.2 模块 | `00_LIBREM5_4G_MODULE_0213` | 1 | 30.007 × 42.008 × 2.600 | `[1.40,10.03,-4.08]..[31.41,52.03,-1.48]` | [modem_4g_m2.step](file:///c:/Projects/layout-edit/assets/split/components/modem_4g_m2.step) |
| `sim_sd_assembly` | Nano-SIM / microSD 卡座与卡托 | `_SA2101110135-103-01_*`, `_TR2007001`, `LIBREM5_KAMAO` | 4 | 32.322 × 19.088 × 3.000 | `[-37.35,-2.00,1.77]..[-5.03,17.09,4.77]` | [sim_sd_assembly.step](file:///c:/Projects/layout-edit/assets/split/components/sim_sd_assembly.step) |
| `smartcard_reader` | 智能卡读卡器 | `SA0701127150-105` | 1 | 16.751 × 17.330 × 1.501 | `[-23.45,-1.48,0.23]..[-6.70,15.85,1.73]` | [smartcard_reader.step](file:///c:/Projects/layout-edit/assets/split/components/smartcard_reader.step) |
| `usb_c_port` | USB Type-C 母座 | `US-3107-011` | 1 | 11.340 × 8.101 × 3.160 | `[-5.69,-76.44,0.99]..[5.65,-68.34,4.15]` | [usb_c_port.step](file:///c:/Projects/layout-edit/assets/split/components/usb_c_port.step) |
| `audio_jack_35mm` | 3.5mm 耳机座 | `7_1` | 1 | 8.300 × 4.433 × 3.100 | `[-22.65,69.25,1.57]..[-14.35,73.68,4.67]` | [audio_jack_35mm.step](file:///c:/Projects/layout-edit/assets/split/components/audio_jack_35mm.step) |
| `haptic_motor` | 贴片振动马达 | `SMD-MOTO_1` | 1 | 4.610 × 10.920 × 3.600 | `[-6.07,55.51,-1.93]..[-1.46,66.43,1.67]` | [haptic_motor.step](file:///c:/Projects/layout-edit/assets/split/components/haptic_motor.step) |
| `microphones` | 主/副数字麦克风 | `3SM222FMT`, `3SM222FMT_0` | 2 | 9.228 × 144.300 × 2.787 | `[2.78,-73.60,0.61]..[12.00,70.70,3.40]` | [microphones.step](file:///c:/Projects/layout-edit/assets/split/components/microphones.step) |
| `kill_switches` | 硬件隐私拨动开关 (3颗) | `SLIDE_KEY_1*` | 3 | 4.250 × 29.800 × 1.900 | `[-33.30,19.31,0.33]..[-29.05,49.11,2.23]` | [kill_switches.step](file:///c:/Projects/layout-edit/assets/split/components/kill_switches.step) |
| `side_key_fpc` | 侧键 FPC 软排线 | `LIBREM5_SK_FPC` | 1 | 7.120 × 38.300 × 5.750 | `[27.88,16.85,-0.85]..[35.00,55.15,4.90]` | [side_key_fpc.step](file:///c:/Projects/layout-edit/assets/split/components/side_key_fpc.step) |
| `als_led_flash` | 环境光/LED状态灯/闪光灯 | `LIBREM5_H5_LENS`, `LIBREM5_LED-3SE`, `LIBREM5_FLASH_LAMP` | 3 | 28.366 × 12.338 × 13.723 | `[-4.01,57.94,-7.20]..[24.36,70.28,6.52]` | [als_led_flash.step](file:///c:/Projects/layout-edit/assets/split/components/als_led_flash.step) |

### 2. PCB (`02-pcb`, 6 个子组件 / 1,362 实体)

| 子组件 ID | 说明 | 核心 STEP 零件 | 实体数 | 包络尺寸 W×D×H (mm) | STEP 坐标范围 `[min]..[max]` | 拆分文件 |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `main_pcb_bare` | 主板裸板 (1.2mm 厚) | `LIBREM5_MAIN_V102_20200903` | 1 | 65.600 × 74.300 × 1.200 | `[-32.80,-1.85,1.67]..[32.80,72.45,2.87]` | [main_pcb_bare.step](file:///c:/Projects/layout-edit/assets/split/components/main_pcb_bare.step) |
| `main_pcb_shields` | 7 个屏蔽罩 + 39 个屏蔽夹 | `LIBREM5_TOP_01..04`, `LIBREM5_BOT_01..03`, `CA0103021-R_1*` | 47 | 65.314 × 55.442 × 4.650 | `[-32.72,6.64,-0.18]..[32.60,62.08,4.47]` | [main_pcb_shields.step](file:///c:/Projects/layout-edit/assets/split/components/main_pcb_shields.step) |
| `main_pcb_connectors` | M.2 / BTB / FPC / 电池座 / 弹片 | `NGFF_H48_B_1`, `APCI0103`, `BA32-111203-01`, `OK-*`, `81800050*` | 36 | 62.968 × 78.116 × 8.661 | `[-31.57,-4.32,-3.55]..[31.40,73.80,5.11]` | [main_pcb_connectors.step](file:///c:/Projects/layout-edit/assets/split/components/main_pcb_connectors.step) |
| `usb_subboard_bare` | 底部 USB 副板裸板 (0.88mm) | `LIBREM5_USBBOARD_V106` | 1 | 69.442 × 14.375 × 0.880 | `[-35.44,-75.68,3.40]..[34.00,-61.30,4.28]` | [usb_subboard_bare.step](file:///c:/Projects/layout-edit/assets/split/components/usb_subboard_bare.step) |
| `usb_subboard_components` | 副板 40pin 座 / 弹片 / ESD / 阻容 | `AT10-*`, `24_5857_*_0`, `TPD6S300AA_1`, `RES/CAP` | 65 | 65.183 × 15.443 × 3.261 | `[-35.38,-74.44,2.07]..[29.81,-59.00,5.33]` | [usb_subboard_components.step](file:///c:/Projects/layout-edit/assets/split/components/usb_subboard_components.step) |
| `main_pcb_smd` | 主板正反面 IC 与阻容感器件 | `BGA*`, `MAX-8`, `BD71837`, `RES-*`, `CAP-*` 等 | 1212 | 64.216 × 69.608 × 5.300 | `[-31.65,-1.45,-0.63]..[32.57,68.15,4.67]` | [main_pcb_smd.step](file:///c:/Projects/layout-edit/assets/split/components/main_pcb_smd.step) |

### 3. 中框 (`03-midframe`, 3 个子组件 / 20 实体)

| 子组件 ID | 说明 | STEP 零件名 | 实体数 | 包络尺寸 W×D×H (mm) | STEP 坐标范围 `[min]..[max]` | 拆分文件 |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `midframe_al_6063` | 6063-T6 铝合金中框 (5 段隔离) | `LIBREM5_MF_AL_6063_T6_SOLID_1..5` | 5 | 75.100 × 153.000 × 8.700 | `[-37.55,-78.00,-0.90]..[37.55,75.00,7.80]` | [midframe_al_6063.step](file:///c:/Projects/layout-edit/assets/split/components/midframe_al_6063.step) |
| `midframe_pbt_40gf` | PBT-40GF 纳米注塑骨架 | `LIBREM5_PBT_40_GF` | 1 | 75.100 × 153.000 × 9.500 | `[-37.55,-78.00,-1.70]..[37.55,75.00,7.80]` | [midframe_pbt_40gf.step](file:///c:/Projects/layout-edit/assets/split/components/midframe_pbt_40gf.step) |
| `midframe_inserts` | 天线金属触片 / 铜螺母 / 定位销 | `LIBREM5_ANT_1/2_304*`, `LIBREM5_LUOMU_CU*`, `PG20-*` | 14 | 67.900 × 147.004 × 9.350 | `[-35.65,-75.05,-4.50]..[32.25,71.95,4.85]` | [midframe_inserts.step](file:///c:/Projects/layout-edit/assets/split/components/midframe_inserts.step) |

### 4. 电池 (`04-battery`, 1 个总成 / 8 实体)

| 子组件 ID | 说明 | STEP 零件名 | 实体数 | 包络尺寸 W×D×H (mm) | STEP 坐标范围 `[min]..[max]` | 拆分文件 |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `battery_pack` | 电池包总成（电芯/胶框/PCB/镍片/钢片/表贴/拉手） | `DIANXIN_10`, `JIAOKUANG_24`, `PCB_10`, `L-NIEPIAN-*`, `GANGPIAN_7`, `BIAOTIE_8`, `LASHOU_3` | 8 | 60.000 × 57.000 × 10.700 | `[-30.00,-60.18,-6.20]..[30.00,-3.18,4.50]` | [battery_pack.step](file:///c:/Projects/layout-edit/assets/split/components/battery_pack.step) |

### 5. 其他定制件 (`05-custom-parts`, 5 个子组件 / 27 实体)

| 子组件 ID | 说明 | STEP 零件名 | 实体数 | 包络尺寸 W×D×H (mm) | STEP 坐标范围 `[min]..[max]` | 拆分文件 |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- |
| `enclosure_covers` | 电池后盖 / 底部壳体 / 4G盖 / 相机镜片 | `LIBREM5_BATTERY_COVER`, `LIBREM5_BOTTOM_COVER`, `LIBREM5_4G_COVER`, `LIBREM5_CA_LENS` | 4 | 74.900 × 152.800 × 11.700 | `[-37.45,-77.90,-7.20]..[37.45,74.90,4.50]` | [enclosure_covers.step](file:///c:/Projects/layout-edit/assets/split/components/enclosure_covers.step) |
| `internal_brackets` | 主板背面压盖支架 / 右侧支架 | `LIBREM5_BRACKET`, `LIBREM5-FR-FRAME` | 2 | 70.251 × 73.698 × 9.750 | `[-34.00,-1.83,-4.85]..[36.25,71.87,4.90]` | [internal_brackets.step](file:///c:/Projects/layout-edit/assets/split/components/internal_brackets.step) |
| `thermal_parts` | 铜热管 / 石墨片 / BGA散热片 / 导热铝块 | `LIBREM5_D5_HP_1`, `LIBREM5_SANRE_SHIMO_1`, `LIBREM5_FAREN_BGA621_HEATSINK_5`, `LIBREM5_SANRE_AL` | 4 | 66.700 × 131.110 × 10.000 | `[-33.35,-65.60,-4.00]..[33.35,65.51,6.00]` | [thermal_parts.step](file:///c:/Projects/layout-edit/assets/split/components/thermal_parts.step) |
| `mechanical_keys` | 音量电源键 / 导电胶 / 隐私拨片键帽 | `LIBREM5_OF_POM`, `LIBREM5_OF_KEY_TAKING_SOLID_1..3`, `GUOQ21B49D24VGNU_1..4` | 8 | 76.600 × 35.000 × 5.830 | `[-38.15,18.50,-2.23]..[38.45,53.50,3.60]` | [mechanical_keys.step](file:///c:/Projects/layout-edit/assets/split/components/mechanical_keys.step) |
| `seals_meshes_optics` | 听筒/喇叭网布 / 硅胶圈 / 泡棉 / 导光柱 | `LIBREM5_REC_NET`, `LIBREM5_SP_NET`, `LIBREM5_SP_GUIJIAO`, `LIBREM5_MAIN_MIC_SET*`, `LIBREM5_TZXUYJ_PORON*`, `LIBREM5_INFORMATION_LAMP_SILICA`, `LIBREM5_LIGHT_PERCEPTION_SET` | 9 | 59.483 × 149.327 × 9.607 | `[-31.62,-76.23,-2.09]..[27.87,73.10,7.52]` | [seals_meshes_optics.step](file:///c:/Projects/layout-edit/assets/split/components/seals_meshes_optics.step) |

---

## 二、 组件间空间约束拓扑与规则体系（共 34 条约束）

```mermaid
flowchart LR
  subgraph ENV["整机外廓约束 (G2)"]
    MF["中框 (Al 6063 + PBT-40GF)"]
    COV["后盖 & 小盖板"]
    LCM["显示总成 (LCM)"]
  end

  subgraph MOD["外部开口/光声接口 (G3)"]
    FCAM["前摄 / ALS / 听筒"]
    RCAM["后摄 / 闪光灯"]
    BOTIO["Type-C / 扬声器 / 麦克风"]
    SIDEIO["SIM卡托 / 隐私开关 / 侧键"]
  end

  subgraph PCB["电路板与电气互联 (G4)"]
    MPC["主板 PCB + 屏蔽罩 + BTB/M.2座"]
    SUB["底部 USB 副板"]
    RFM["Wi-Fi M.2 & 4G M.2"]
  end

  subgraph BAT["剩余空间填充 (G5)"]
    BATT["可拆卸电池包"]
  end

  subgraph THM["散热与天线隔离 (G6/G7)"]
    TH["BGA散热片 -> 热管 -> 石墨片"]
    ANT["5段中框PBT断缝 & 9颗天线弹片"]
  end

  MF -->|"包覆台阶"| LCM
  MF -->|"背面扣合 (-7.2mm)"| COV
  FCAM -->|"正面开孔/声道对齐"| LCM
  RCAM -->|"背面镜片开孔对齐"| COV
  BOTIO -->|"底壁开孔/密封圈"| MF
  SIDEIO -->|"±X侧壁开孔/抽拔行程"| MF
  MPC -->|"Z=1.67..2.87 螺柱安装"| MF
  RFM -->|"M.2 插接 + 4G盖压紧"| MPC
  FCAM -->|"BTB <= 3mm"| MPC
  RCAM -->|"BTB <= 3mm"| MPC
  MPC -->|"40pin 跨电池FPC"| SUB
  MPC -->|"北侧 >= 1.0mm / PCM对电池座"| BATT
  BOTIO -->|"南侧 >= 1.0mm"| BATT
  MPC -->|"Z向导热链路"| TH
  TH -->|"均热传导"| LCM
  MF -->|"4处PBT断缝禁止金属跨接"| ANT
```

### 7 大约束分组明细（全部数值取自实测 STEP 几何）

1. **`G1_global_non_overlap`（全局非重叠与接口豁免）**
   - 所有非豁免组件之间必须保持 `>= 0.18 mm` 最小净距（实体-实体、实体-禁布区均不可干涉；禁布区-禁布区允许重叠）。
   - 对 267 对实测包围盒天然嵌套/插接的配对（如屏幕坐落中框台阶、M.2 卡插入连接器、USB-C 焊在副板上、热管贴合石墨片等）显式声明为**结构配合豁免（Mating Exemption）**，其余任何配对出现侵入即判为硬冲突。

2. **`G2_chassis_envelope`（整机包络与厚度约束）**
   - `midframe_al_6063`（5 段金属）与 `midframe_pbt_40gf` 共模嵌合（`Z = -1.70..7.80 mm`），界定整机 `75.1 × 153.0 mm` 刚性边界。
   - `display_lcm` 贴装在正面台阶面（`Z = 4.05..8.30 mm`）；`LIBREM5_BATTERY_COVER` 扣合在背面（`Z = -7.20 mm`），两者锁定整机 `15.50 mm` 总厚。

3. **`G3_aperture_and_datum`（开孔同轴、声学密封与侧面操作行程约束）**
   - **光学对位**：前摄镜头凸台对准屏幕开孔台阶（XY 公差 `±0.20 mm`）；后摄镜头对准 `LIBREM5_CA_LENS`（实测 Z 间距 `0.98 mm`）；环境光传感器/LED 对准 `LIBREM5_LIGHT_PERCEPTION_SET` 与导光柱；闪光灯罩与后盖底面 `Z = -7.20 mm` 齐平。
   - **声学密封**：听筒 `REC_SB_0612` 经 `LIBREM5_REC_NET` 对准屏幕顶部狭槽；底部扬声器 BOX 经硅胶圈 `LIBREM5_SP_GUIJIAO` 与 `LIBREM5_SP_NET` 密封接到底框侧出音孔；主/副麦克风耦合硅胶音腔套。
   - **IO 与开关行程**：Type-C 母座居中对齐底边开口（`X ≈ -0.02 mm`）；3.5mm 耳机孔对齐顶边左上方（保留插头插入轴向空间）；`-X` 侧 3 颗隐私拨动开关对齐拨片键帽（预留 `2.0 mm` 滑动行程）；SIM/SD 卡托贴合 `-X` 外壁（外侧保留 `20.0 mm` 抽拔净空）；`+X` 侧键与 FPC 锅仔片对位（偏移 `<= 1.0 mm`）。

4. **`G4_pcb_and_electrical_mating`（电路板堆叠与电气连接距离约束）**
   - 主板裸板（`Z = 1.673..2.873 mm`）作为基准层，正反面屏蔽罩最高不得超过 `Z = 4.473 mm`（屏幕背让区外）。
   - **近距连接（`max_gap`）**：Wi-Fi 2230 卡插接 `NGFF_H48_B_1`、4G 模块插接 `APCI0103`；前摄 FPC 至 `OK-06F024-04`、后摄 FPC 至 `OK-06F034-04_0`、LCM FPC 至 `OK-06F034-04` 均要求 `max_gap <= 2.0~3.0 mm`；电池保护板 `PCB_10` 至主板电池座 `BA32-111203-01` 紧邻对插。
   - **跨区排线通道（软约束）**：主板 40pin 座（`Y = 1.7..3.6 mm`）至 USB 副板 40pin 座（`Y = -64.0..-62.1 mm`，跨度 `63.804 mm`）需在 `+X` 侧保留跨电池区 FPC 通道。

5. **`G5_battery_bay_autofill`（电池仓 2.5D 剩余空间自动填充约束）**
   - 电池包 `battery_pack` 抽象为 **`fill_remaining` 区域**：
     - 北侧（`+Y`）：距离 `main_pcb_bare` 南边缘 `>= 1.0 mm`（实测 `1.324 mm`）。
     - 南侧（`-Y`）：距离 `speaker_box` 北边缘 `>= 1.0 mm`（实测 `1.522 mm`），距离 `usb_subboard_bare` `>= 1.0 mm`（实测 `1.122 mm`）。
     - 东西（`±X`）：受中框铝合金侧壁夹持，两侧留 `>= 0.5 mm` 装配/膨胀间隙。
     - 厚度（`Z`）：背面受 `LIBREM5_BATTERY_COVER` 限制，正面受石墨片/屏幕背面限制，并保留拉手 `LASHOU_3` 拆卸空间。

6. **`G6_thermal_stack_and_brackets`（散热链路与结构压紧）**
   - Z 向导热链：`SoC (BGA)` -> `LIBREM5_FAREN_BGA621_HEATSINK_5`（`Z=3.0..5.0`）-> `LIBREM5_D5_HP_1`（`Z=5.2..5.7`）-> `LIBREM5_SANRE_SHIMO_1`（`Z=5.7..6.0`）-> `display_lcm` 背面。
   - `LIBREM5_BRACKET` 锁附在 3 颗中框铜螺母（`LIBREM5_LUOMU_CU`）上压紧主板背面接口；`LIBREM5_4G_COVER` 从背面扣合保护 4G/Wi-Fi 模块区。

7. **`G7_rf_antenna_keepout`（射频天线断缝净空约束）**
   - 铝合金中框由 PBT 塑胶隔断为 5 段金属，底部与顶部共 4 处断缝处布置 9 颗不锈钢馈电弹片（`LIBREM5_ANT_1/2_304`），断缝区域内禁止电池钢片（`GANGPIAN_7`）、屏蔽罩或导热金属块跨接短路。

---

## 三、 与通用堆叠工作台抽象的映射

| 实际工程对象 | 工作台抽象类型 | 关键约束映射 |
| :--- | :--- | :--- |
| 摄像头、听筒、扬声器、USB-C、SIM卡座、M.2模块 | `rigid`（组合长方体：`body` + `keepout`） | `G1` 非重叠 + `G3` 固定开口/同轴 + `G4` BTB `max_gap` |
| 主板 PCB、USB 副板 | `elastic` 或 `rigid`（可定义 BTB 局部基准点） | `G4` `mount_z` + 屏蔽罩 Z 高度限值 |
| 电池包 `battery_pack` | `fill`（`max_box` / `free_region`） | `G5` 自动扣除主板/扬声器/副板/后盖净空占满最大体积 |
| 中框、后盖、屏幕总成 | `Envelope` + `locked` 基准体 + 后壳高度场 | `G2` 边界包含与 Z 向限高 |

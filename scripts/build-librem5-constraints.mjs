import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aabbGap3D } from '../src/core/geometry.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = path.join(ROOT, 'assets/data/librem5-step-manifest.json');
const OUT_PATH = path.join(ROOT, 'assets/data/librem5-constraints.json');

function round3(v) {
  return Math.round(v * 1000) / 1000;
}

function getCompBox(manifest, compId) {
  const c = manifest.components[compId];
  if (!c || !c.bboxStepMm) throw new Error(`Missing component bbox: ${compId}`);
  return { min: c.bboxStepMm.min, max: c.bboxStepMm.max };
}

function getPartBox(manifest, compId, partName) {
  const c = manifest.components[compId];
  if (!c) throw new Error(`Missing component: ${compId}`);
  const p = c.parts.find((x) => x.name === partName);
  if (!p || !p.bboxStepMm) throw new Error(`Missing part ${partName} in ${compId}`);
  return { min: p.bboxStepMm.min, max: p.bboxStepMm.max };
}

function measurePair(manifest, idA, idB, partA = null, partB = null) {
  const boxA = partA ? getPartBox(manifest, idA, partA) : getCompBox(manifest, idA);
  const boxB = partB ? getPartBox(manifest, idB, partB) : getCompBox(manifest, idB);
  const res = aabbGap3D(boxA, boxB);
  const axisGap = [0, 1, 2].map((i) => {
    if (boxA.max[i] < boxB.min[i]) return round3(boxB.min[i] - boxA.max[i]);
    if (boxB.max[i] < boxA.min[i]) return round3(boxA.min[i] - boxB.max[i]);
    return round3(-(Math.min(boxA.max[i], boxB.max[i]) - Math.max(boxA.min[i], boxB.min[i])));
  });
  return {
    measuredStepGapMm: round3(res.gap),
    measuredOverlapMm: res.overlapping ? round3(res.penetration) : 0,
    axisGapsMm: axisGap,
    centerDeltaMm: [0, 1, 2].map((i) =>
      round3((boxA.min[i] + boxA.max[i]) * 0.5 - (boxB.min[i] + boxB.max[i]) * 0.5)
    ),
  };
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));

  function rule({
    id,
    group,
    type,
    source,
    target,
    sourcePart = null,
    targetPart = null,
    hard = true,
    params = {},
    description,
  }) {
    const metrics = measurePair(manifest, source, target, sourcePart, targetPart);
    return {
      id,
      group,
      type,
      hard,
      source,
      target,
      ...(sourcePart ? { sourcePart } : {}),
      ...(targetPart ? { targetPart } : {}),
      params,
      ...metrics,
      description,
    };
  }

  // Compute all real pairwise AABB overlaps across the 31 components to document mating exemptions accurately
  const compIds = Object.keys(manifest.components);
  const overlappingPairs = [];
  for (let i = 0; i < compIds.length; i++) {
    for (let j = i + 1; j < compIds.length; j++) {
      const a = compIds[i];
      const b = compIds[j];
      const m = measurePair(manifest, a, b);
      if (m.measuredOverlapMm > 0) {
        overlappingPairs.push({
          a,
          b,
          overlapMm: m.measuredOverlapMm,
          axisGapsMm: m.axisGapsMm,
        });
      }
    }
  }

  const batteryBox = getCompBox(manifest, 'battery_pack');
  const mainPcbBox = getCompBox(manifest, 'main_pcb_bare');
  const speakerBox = getCompBox(manifest, 'speaker_box');
  const usbBoardBox = getCompBox(manifest, 'usb_subboard_bare');
  const mfBox = getCompBox(manifest, 'midframe_al_6063');
  const backCoverBox = getPartBox(manifest, 'enclosure_covers', 'LIBREM5_BATTERY_COVER');

  const constraints = [
    // G1: Global non-overlap & intentional mating exemptions
    {
      id: 'G1-non-overlap-global',
      group: 'G1_global_non_overlap',
      type: 'global_non_overlap',
      hard: true,
      source: 'main_pcb_bare',
      target: 'battery_pack',
      params: {
        minGapMm: 0.18,
        scope: 'all_31_components',
        exemptedOverlapPairsCount: overlappingPairs.length,
      },
      measuredStepGapMm: round3(measurePair(manifest, 'main_pcb_bare', 'battery_pack').measuredStepGapMm),
      measuredOverlapMm: 0,
      description:
        '除明确标定为结构嵌套、孔位穿出、插件插接或同一装配大包络的豁免配对外，所有实体与 Keepout 禁布区之间必须满足 >= 0.18 mm 安全净距。',
    },

    // G2: Chassis Envelope
    rule({
      id: 'G2-midframe-pbt-molding',
      group: 'G2_chassis_envelope',
      type: 'co_molded_envelope',
      source: 'midframe_al_6063',
      target: 'midframe_pbt_40gf',
      hard: true,
      params: { zRangeStepMm: [-1.7, 7.8] },
      description: '5 段 6063-T6 铝合金中框嵌入 PBT-40GF 纳米注塑骨架内，共同构成整机刚性外廓 (-37.55..37.55 × -78..75 mm)。',
    }),
    rule({
      id: 'G2-display-in-midframe',
      group: 'G2_chassis_envelope',
      type: 'mount_z',
      source: 'display_lcm',
      target: 'midframe_al_6063',
      hard: true,
      params: { axis: 'z', anchor: 'front_step', zStepRangeMm: [4.05, 8.3] },
      description: '显示总成 (69.9×147.72×4.25 mm) 坐落在中框正面台阶面 (+Z 端至 8.30 mm)，外框四边由中框侧壁包覆。',
    }),
    rule({
      id: 'G2-rear-cover-mating',
      group: 'G2_chassis_envelope',
      type: 'envelope_rear',
      source: 'enclosure_covers',
      sourcePart: 'LIBREM5_BATTERY_COVER',
      target: 'midframe_pbt_40gf',
      hard: true,
      params: { rearOuterZStepMm: -7.2, targetTotalThicknessMm: 15.5 },
      description: '电池后盖从背面 (Z=-7.20 mm) 扣合中框底面，与显示正面 (Z=8.30 mm) 共同限定整机名义 15.5 mm 空间包络。',
    }),

    // G3: Aperture & Datum alignment
    rule({
      id: 'G3-frontcam-display-bore',
      group: 'G3_aperture_and_datum',
      type: 'coaxial_align',
      source: 'front_camera',
      target: 'display_lcm',
      hard: true,
      params: { axis: 'xy_z_step', xyTolMm: 0.2, zTolMm: 0.22 },
      description: '前摄镜头凸台 (Z=3.123..7.30) 插入显示总成开孔台阶面，需严格保持光轴同轴与 Z 向贴合。',
    }),
    rule({
      id: 'G3-rearcam-lens-window',
      group: 'G3_aperture_and_datum',
      type: 'coaxial_align',
      source: 'rear_camera',
      target: 'enclosure_covers',
      targetPart: 'LIBREM5_CA_LENS',
      hard: true,
      params: { axis: 'xy_z_back', xyTolMm: 0.2, zTolMm: 0.45 },
      description: '后摄镜头从后壳方向对准后摄保护镜片 (LIBREM5_CA_LENS, X=8.6..15.6, Y=61.5, Z=-7.1..-6.1)。',
    }),
    rule({
      id: 'G3-earpiece-mesh-display',
      group: 'G3_aperture_and_datum',
      type: 'acoustic_stack',
      source: 'earpiece',
      target: 'seals_meshes_optics',
      targetPart: 'LIBREM5_REC_NET',
      hard: true,
      params: { axis: 'z', alignAxis: 'xy' },
      description: '顶部听筒 (REC_SB_0612, X=-6..6, Y=65.96..71.96) 上表面紧贴听筒防尘网 (LIBREM5_REC_NET) 并对准屏幕顶部出音槽。',
    }),
    rule({
      id: 'G3-als-led-optics',
      group: 'G3_aperture_and_datum',
      type: 'optical_align',
      source: 'als_led_flash',
      sourcePart: 'LIBREM5_H5_LENS',
      target: 'seals_meshes_optics',
      targetPart: 'LIBREM5_LIGHT_PERCEPTION_SET',
      hard: true,
      params: { xyTolMm: 0.25 },
      description: '顶部环境光/接近传感器与遮光硅胶导光组件 (LIBREM5_LIGHT_PERCEPTION_SET) 同轴对位，LED 状态灯对准导光柱。',
    }),
    rule({
      id: 'G3-flash-rear-window',
      group: 'G3_aperture_and_datum',
      type: 'optical_align',
      source: 'als_led_flash',
      sourcePart: 'LIBREM5_FLASH_LAMP',
      target: 'enclosure_covers',
      targetPart: 'LIBREM5_BATTERY_COVER',
      hard: true,
      params: { zBackMm: -7.2 },
      description: '闪光灯灯罩 (LIBREM5_FLASH_LAMP, Z=-7.2..-4.3) 外表面与电池后盖开孔齐平。',
    }),
    rule({
      id: 'G3-speaker-acoustic-seal',
      group: 'G3_aperture_and_datum',
      type: 'acoustic_stack',
      source: 'speaker_box',
      target: 'seals_meshes_optics',
      targetPart: 'LIBREM5_SP_GUIJIAO',
      hard: true,
      params: { sealCompressionMm: 0.2 },
      description: '底部扬声器音腔侧出音口通过硅胶密封圈 (LIBREM5_SP_GUIJIAO) 与防尘网 (LIBREM5_SP_NET) 密封耦合至底框出音孔。',
    }),
    rule({
      id: 'G3-usbc-bottom-aperture',
      group: 'G3_aperture_and_datum',
      type: 'aperture_align',
      source: 'usb_c_port',
      target: 'midframe_al_6063',
      hard: true,
      params: { xCenterMm: -0.02, yEdgeMm: -76.44, xyTolMm: 0.25 },
      description: 'Type-C 母座居中对齐中框底边开口 (-5.69..5.65 mm)，前端面贴合底框外沿，后侧需预留内部走线与结构余量。',
    }),
    rule({
      id: 'G3-audio-jack-top-aperture',
      group: 'G3_aperture_and_datum',
      type: 'aperture_align',
      source: 'audio_jack_35mm',
      target: 'midframe_al_6063',
      hard: true,
      params: { yTopMm: 73.681, keepoutInsertMm: 14.0 },
      description: '3.5mm 耳机座对准机身顶边左上方开口 (X=-22.65..-14.35, Y=69.25..73.68)，顶面与中框顶壁开孔对齐。',
    }),
    rule({
      id: 'G3-kill-switches-keys',
      group: 'G3_aperture_and_datum',
      type: 'mechanical_linkage',
      source: 'kill_switches',
      target: 'mechanical_keys',
      targetPart: 'LIBREM5_OF_KEY_TAKING_SOLID_1',
      hard: true,
      params: { side: '-X', slideStrokeMm: 2.0 },
      description: '3 颗硬件隐私拨动开关位于主板左侧 (-33.3..-29.0 mm)，与 POM 导轨和 3 个外露拨动键帽一一对应联动。',
    }),
    rule({
      id: 'G3-side-keys-fpc',
      group: 'G3_aperture_and_datum',
      type: 'mechanical_linkage',
      source: 'side_key_fpc',
      target: 'mechanical_keys',
      targetPart: 'GUOQ21B49D24VGNU_1',
      hard: true,
      params: { side: '+X', fpcMaxOffsetMm: 1.0 },
      description: '右侧音量/电源按键与导电胶 (GUOQ21B49D24VGNU) 顶触侧键 FPC (LIBREM5_SK_FPC) 上的锅仔片，并扣合在右侧支架。',
    }),
    rule({
      id: 'G3-sim-tray-ejection',
      group: 'G3_aperture_and_datum',
      type: 'aperture_align',
      source: 'sim_sd_assembly',
      sourcePart: 'LIBREM5_KAMAO',
      target: 'midframe_al_6063',
      hard: true,
      params: { side: '-X', trayInsertAxis: '+X', keepoutClearanceMm: 20.0 },
      description: 'SIM/microSD 卡托帽 (LIBREM5_KAMAO) 贴合左侧中框 (-37.35 mm) 外表面，垂直于左侧边留出抽拔行程空间。',
    }),
    rule({
      id: 'G3-mics-acoustic-path',
      group: 'G3_aperture_and_datum',
      type: 'acoustic_stack',
      source: 'microphones',
      target: 'seals_meshes_optics',
      targetPart: 'LIBREM5_MAIN_MIC_SET',
      hard: true,
      params: { count: 2, positions: ['top_main', 'bottom_usb'] },
      description: '顶部与底部两颗数字麦克风分别耦合至主/副硅胶麦克风音腔密封套，不得被中框壁或电池遮挡声孔。',
    }),

    // G4: PCB & Electrical Mating
    rule({
      id: 'G4-main-pcb-z-stack',
      group: 'G4_pcb_and_electrical_mating',
      type: 'mount_z',
      source: 'main_pcb_bare',
      target: 'midframe_al_6063',
      hard: true,
      params: { pcbZStepMm: [1.673, 2.873], thicknessMm: 1.2 },
      description: '主板裸板厚度 1.2 mm (Z_step=1.673..2.873 mm) 安装在中框腹板台阶与铜螺母柱上，作为上下两面元器件的装配基准。',
    }),
    rule({
      id: 'G4-pcb-shields-z-envelope',
      group: 'G4_pcb_and_electrical_mating',
      type: 'stack_height',
      source: 'main_pcb_shields',
      target: 'main_pcb_bare',
      hard: true,
      params: { topMaxZStepMm: 4.473, botMinZStepMm: -0.177 },
      description: '主板正反面 7 个金属屏蔽罩及 39 个屏蔽夹贴焊于主板铜皮，其高度不得顶触显示总成 (Z>=4.05 避让区) 或后盖。',
    }),
    rule({
      id: 'G4-wifi-m2-socket',
      group: 'G4_pcb_and_electrical_mating',
      type: 'board_mating',
      source: 'wifi_m2_2230',
      target: 'main_pcb_connectors',
      targetPart: 'NGFF_H48_B_1',
      hard: true,
      params: { socketType: 'M.2_2230_KeyE', maxGapMm: 0.5 },
      description: '2230 Wi-Fi/BT 卡插接于主板背面 M.2 连接器 (NGFF_H48_B_1)，卡尾螺孔锁附在铜螺母/紧固柱上。',
    }),
    rule({
      id: 'G4-modem-m2-socket',
      group: 'G4_pcb_and_electrical_mating',
      type: 'board_mating',
      source: 'modem_4g_m2',
      target: 'main_pcb_connectors',
      targetPart: 'APCI0103',
      hard: true,
      params: { socketType: 'M.2_WWAN', maxGapMm: 0.5 },
      description: '4G 基带模块插接于主板背面 APCI0103 M.2 座，四周留出同轴射频线与散热压盖空间。',
    }),
    rule({
      id: 'G4-battery-pcm-connector',
      group: 'G4_pcb_and_electrical_mating',
      type: 'max_gap',
      source: 'battery_pack',
      sourcePart: 'PCB_10',
      target: 'main_pcb_connectors',
      targetPart: 'BA32-111203-01',
      hard: true,
      params: { maxGapMm: 4.0 },
      description: '电池保护板 (PCB_10, Y=-4.8..-3.5) 需紧邻主板底边缘的电池连接器 (BA32-111203-01, Y=-4.3..3.5)，确保可插拔且无干涉。',
    }),
    rule({
      id: 'G4-frontcam-btb-reach',
      group: 'G4_pcb_and_electrical_mating',
      type: 'max_gap',
      source: 'front_camera',
      target: 'main_pcb_connectors',
      targetPart: 'OK-06F024-04',
      hard: true,
      params: { maxGapMm: 3.0 },
      description: '前置摄像头 FPC 尾部 (Y≈57.6) 就近扣合主板正面的 OK-06F024-04 (24pin BTB 座)。',
    }),
    rule({
      id: 'G4-rearcam-btb-reach',
      group: 'G4_pcb_and_electrical_mating',
      type: 'max_gap',
      source: 'rear_camera',
      target: 'main_pcb_connectors',
      targetPart: 'OK-06F034-04_0',
      hard: true,
      params: { maxGapMm: 3.0 },
      description: '后置摄像头 FPC 就近扣合主板背面的 OK-06F034-04_0 (34pin BTB 座)。',
    }),
    rule({
      id: 'G4-lcm-btb-reach',
      group: 'G4_pcb_and_electrical_mating',
      type: 'max_gap',
      source: 'display_lcm',
      sourcePart: 'LIBREM5_LCM',
      target: 'main_pcb_connectors',
      targetPart: 'OK-06F034-04',
      hard: true,
      params: { maxGapMm: 2.0 },
      description: '显示总成 FPC 扣合板对板公/母座 (LIBREM5_LCM <-> OK-06F034-04 / 06M034)。',
    }),
    rule({
      id: 'G4-usb-subboard-usbc-mount',
      group: 'G4_pcb_and_electrical_mating',
      type: 'board_mating',
      source: 'usb_c_port',
      target: 'usb_subboard_bare',
      hard: true,
      params: { solderMount: true },
      description: 'Type-C 母座沉板焊接在底部 USB 副板 (LIBREM5_USBBOARD_V106) 上，受副板位置与厚度共同约束。',
    }),
    rule({
      id: 'G4-main-to-subboard-fpc-link',
      group: 'G4_pcb_and_electrical_mating',
      type: 'fpc_corridor',
      source: 'main_pcb_connectors',
      sourcePart: '24_5857_040_201_829',
      target: 'usb_subboard_components',
      targetPart: '24_5857_040_201_829_0',
      hard: false,
      params: { corridorSide: '+X', note: 'Cross-battery FPC bridge between main PCB and USB sub-board' },
      description: '主板底部的 40pin 排线座 (X=8.1..18.0, Y=1.7..3.6) 通过跨电池区的长 FPC 连接到 USB 副板对应底座 (Y=-64.0..-62.1)。',
    }),

    // G5: Battery Bay Auto-Fill
    rule({
      id: 'G5-battery-north-pcb-gap',
      group: 'G5_battery_bay_autofill',
      type: 'min_gap',
      source: 'battery_pack',
      target: 'main_pcb_bare',
      hard: true,
      params: { axis: 'y', minGapMm: 1.0 },
      description: '电池包北侧 (+Y=-3.178) 与主板南边缘 (Y=-1.854) 之间保留间距，防止电池膨胀挤压主板及电池座。',
    }),
    rule({
      id: 'G5-battery-south-speaker-gap',
      group: 'G5_battery_bay_autofill',
      type: 'min_gap',
      source: 'battery_pack',
      target: 'speaker_box',
      hard: true,
      params: { axis: 'y', minGapMm: 1.0 },
      description: '电池包南侧 (-Y=-60.178) 与扬声器 BOX 北边缘 (Y=-61.700) 之间保留净距 (实测约 1.522 mm)。',
    }),
    rule({
      id: 'G5-battery-south-subboard-gap',
      group: 'G5_battery_bay_autofill',
      type: 'min_gap',
      source: 'battery_pack',
      target: 'usb_subboard_bare',
      hard: true,
      params: { axis: 'y', minGapMm: 1.0 },
      description: '电池包南侧与底部 USB 副板北边缘 (Y=-61.300) 保留净距 (实测约 1.122 mm)。',
    }),
    rule({
      id: 'G5-battery-fill-envelope',
      group: 'G5_battery_bay_autofill',
      type: 'fill_remaining',
      source: 'battery_pack',
      target: 'midframe_al_6063',
      hard: true,
      params: {
        bayBoundsStepMm: {
          xRange: [round3(mfBox.min[0] + 7.55), round3(mfBox.max[0] - 7.55)],
          yRange: [round3(Math.max(speakerBox.max[1], usbBoardBox.max[1]) + 1.0), round3(mainPcbBox.min[1] - 1.0)],
          zRange: [round3(backCoverBox.min[2] + 1.0), 4.5],
        },
        actualBatteryStepMm: batteryBox,
        sideClearanceMm: 0.5,
      },
      description: '电池仓表现为 2.5D 剩余空间自动填充区：南北受主板与扬声器/USB副板夹持，东西受铝合金中框侧壁限制，上下受后盖与屏幕/散热片限制。',
    }),

    // G6: Thermal Stack & Brackets
    rule({
      id: 'G6-soc-heatsink-heatpipe',
      group: 'G6_thermal_stack_and_brackets',
      type: 'thermal_stack',
      source: 'thermal_parts',
      sourcePart: 'LIBREM5_FAREN_BGA621_HEATSINK_5',
      target: 'thermal_parts',
      targetPart: 'LIBREM5_D5_HP_1',
      hard: true,
      params: { zOrder: ['SoC(BGA)', 'HEATSINK_5', 'D5_HP_1', 'SANRE_SHIMO_1', 'LCM'] },
      description: '主芯片 SoC 热量经 BGA 散热片 (Z=3.0..5.0) 传导至长铜热管 (D5_HP_1, Z=5.2..5.7) 及石墨均热片 (SANRE_SHIMO_1, Z=5.7..6.0)。',
    }),
    rule({
      id: 'G6-bracket-pcb-retention',
      group: 'G6_thermal_stack_and_brackets',
      type: 'structural_mate',
      source: 'internal_brackets',
      sourcePart: 'LIBREM5_BRACKET',
      target: 'midframe_inserts',
      targetPart: 'LIBREM5_LUOMU_CU',
      hard: true,
      params: { fastenerCount: 3 },
      description: '大面积内部结构支架 (LIBREM5_BRACKET) 覆盖主板背面模块并锁附在中框预埋铜螺母 (LIBREM5_LUOMU_CU) 上。',
    }),
    rule({
      id: 'G6-4g-cover-closure',
      group: 'G6_thermal_stack_and_brackets',
      type: 'structural_mate',
      source: 'enclosure_covers',
      sourcePart: 'LIBREM5_4G_COVER',
      target: 'modem_4g_m2',
      hard: true,
      params: { zBackMm: -6.0 },
      description: '4G 模块小盖板罩在主板背面的 4G M.2 与 Wi-Fi M.2 区域上方 (Z=-6.0..-3.5)，形成独立防护与散热压紧面。',
    }),

    // G7: RF & Antenna Keepout
    rule({
      id: 'G7-antenna-pbt-slit-keepout',
      group: 'G7_rf_antenna_keepout',
      type: 'rf_keepout',
      source: 'midframe_al_6063',
      sourcePart: 'LIBREM5_MF_AL_6063_T6_SOLID_4',
      target: 'midframe_inserts',
      targetPart: 'LIBREM5_ANT_2_304_SOLID_1',
      hard: true,
      params: {
        alSegmentCount: 5,
        pbtIsolator: 'LIBREM5_PBT_40_GF',
        slitCount: 4,
      },
      description: '铝合金中框被 PBT-40GF 切成 5 段独立金属段；顶部和底部的天线断缝处通过 9 颗不锈钢弹片 (ANT_1/ANT_2) 馈电，禁止金属屏蔽罩或电池钢片跨接断缝。',
    }),
  ];

  const output = {
    schema: 'librem5-constraints.v1',
    sourceManifest: 'assets/data/librem5-step-manifest.json',
    units: 'mm',
    coordinateFrame: manifest.coordinateFrame,
    summary: {
      totalComponents: compIds.length,
      totalConstraints: constraints.length,
      hardConstraints: constraints.filter((c) => c.hard).length,
      softConstraints: constraints.filter((c) => !c.hard).length,
      groups: [...new Set(constraints.map((c) => c.group))],
      intentionalOverlapPairsCount: overlappingPairs.length,
    },
    intentionalOverlapPairs: overlappingPairs,
    constraints,
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify(output, null, 2));
  console.log(
    `Wrote ${OUT_PATH}: ${constraints.length} constraints (${output.summary.hardConstraints} hard, ${output.summary.softConstraints} soft), ${overlappingPairs.length} measured overlapping AABB pairs.`
  );
}

main();

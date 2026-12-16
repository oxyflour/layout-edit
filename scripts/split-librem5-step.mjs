import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE_STEP = path.join(ROOT, 'assets/vendor/librem-5.step');
const SPLIT_DIR = path.join(ROOT, 'assets/split');
const COMP_DIR = path.join(SPLIT_DIR, 'components');
const MANIFEST_PATH = path.join(ROOT, 'assets/data/librem5-step-manifest.json');

const WORKBENCH_OFFSET = [0, 1.5, 7.2];

const CATEGORIES = [
  { id: '01-modules', title: '模组 (Camera / Speaker / Display / RF / IO)' },
  { id: '02-pcb', title: 'PCB (主板 / USB副板 / 屏蔽罩 / 连接器 / 贴片器件)' },
  { id: '03-midframe', title: '中框 (6063铝合金主框 / PBT塑胶 / 天线与铜螺母嵌件)' },
  { id: '04-battery', title: '电池 (电芯 / 胶框 / 保护板 / 镍片 / 钢片 / 拉手)' },
  { id: '05-custom-parts', title: '其他定制件 (后盖与镜头 / 支架 / 散热 / 按键 / 声学防尘密封)' },
];

const COMPONENT_DEFS = {
  // 01-modules
  display_lcm: { category: '01-modules', title: '显示模组 (LCM 屏幕总成)' },
  front_camera: { category: '01-modules', title: '前置摄像头模组' },
  rear_camera: { category: '01-modules', title: '后置摄像头模组' },
  speaker_box: { category: '01-modules', title: '底部扬声器音腔 BOX' },
  earpiece: { category: '01-modules', title: '顶部听筒 (REC)' },
  wifi_m2_2230: { category: '01-modules', title: 'Wi-Fi / BT M.2 2230 模组' },
  modem_4g_m2: { category: '01-modules', title: '4G 基带 M.2 模组' },
  sim_sd_assembly: { category: '01-modules', title: 'Nano-SIM / microSD 卡座与卡托' },
  smartcard_reader: { category: '01-modules', title: '智能卡 (SmartCard) 读卡器' },
  usb_c_port: { category: '01-modules', title: 'USB Type-C 母座' },
  audio_jack_35mm: { category: '01-modules', title: '3.5mm 耳机孔座' },
  haptic_motor: { category: '01-modules', title: '贴片振动马达' },
  microphones: { category: '01-modules', title: '主/副数字麦克风 (2颗)' },
  kill_switches: { category: '01-modules', title: '硬件隐私拨动开关 (3颗)' },
  side_key_fpc: { category: '01-modules', title: '侧键 FPC 软排线' },
  als_led_flash: { category: '01-modules', title: '环境光传感器 / 状态灯 / 闪光灯' },

  // 02-pcb
  main_pcb_bare: { category: '02-pcb', title: '主板 PCB 裸板' },
  main_pcb_shields: { category: '02-pcb', title: '主板屏蔽罩与屏蔽夹 (7罩 + 39夹)' },
  main_pcb_connectors: { category: '02-pcb', title: '主板连接器 (M.2/BTB/FPC/电池座/弹片)' },
  usb_subboard_bare: { category: '02-pcb', title: '底部 USB 副板 PCB 裸板' },
  usb_subboard_components: { category: '02-pcb', title: '底部 USB 副板连接器与贴片器件' },
  main_pcb_smd: { category: '02-pcb', title: '主板 IC 芯片与阻容感贴片器件' },

  // 03-midframe
  midframe_al_6063: { category: '03-midframe', title: '6063-T6 铝合金中框主体 (5段隔离)' },
  midframe_pbt_40gf: { category: '03-midframe', title: 'PBT-40GF 注塑纳米注塑中框塑胶' },
  midframe_inserts: { category: '03-midframe', title: '中框不锈钢天线弹片/铜螺母/定位销' },

  // 04-battery
  battery_pack: { category: '04-battery', title: '可拆卸电池包总成 (电芯/胶框/保护板/镍片/钢片/表贴/拉手)' },

  // 05-custom-parts
  enclosure_covers: { category: '05-custom-parts', title: '电池后盖 / 底部壳体 / 4G小盖 / 后摄镜片' },
  internal_brackets: { category: '05-custom-parts', title: '内部结构压片与辅助支架' },
  thermal_parts: { category: '05-custom-parts', title: '散热系统 (铜热管 / 石墨片 / 导热铝块 / BGA散热片)' },
  mechanical_keys: { category: '05-custom-parts', title: '音量电源按键 / POM导光架 / 隐私拨片按键' },
  seals_meshes_optics: { category: '05-custom-parts', title: '声学网布 / 硅胶密封圈 / 导光柱 / 泡棉缓冲' },
};

const SMD_ALLOW_RE =
  /^(RES-|CAP-|IND[-_]|TVS-|WLCSP|U-DFN|DFN|QFN|BGA|FBGA|SOT|SOD|SC70|SC89|3D-SOD|FILTER-|NTBA|WL2836|MXD8543|32768|LED|XTAL|LGA|TSSOP|MSOP|SOIC|QFP|FB|DIODE|MOS|TRAN|SW-|TP|MH|FID|SIP-1P|3D-R0603|3D-R0402|DTC123|74LVC|AH3663|WLP21|PZ3216|SMD_CRY|B4327|OSC6|CRYSTALA|LM3560|MAX-8|WM8962|RV-4162|BQ25895|USON|USB2642|BD71837|WSON|MICROPACK|NSR20F)/i;

/**
 * Classify a leaf product definition by exact product name and direct parent assembly pdId.
 */
function classifyLeaf(name, parentPd, bboxStep) {
  // 01-modules
  if (name === 'LIBREM5_LCM001' || name === 'LIBREM5_LCM') return 'display_lcm';
  if (/^LIBREM5_FRONT_CA_SOLID_/.test(name)) return 'front_camera';
  if (/^LIBREM5_BAKC_CA_SOLID_/.test(name)) return 'rear_camera';
  if (name === '16_7' || name === '17_8' || name === '19_3') return 'speaker_box';
  if (name === 'REC_SB_0612') return 'earpiece';
  if (name === 'TYPE_2230_S3_E_2') return 'wifi_m2_2230';
  if (name === '00_LIBREM5_4G_MODULE_0213') return 'modem_4g_m2';
  if (/^_SA2101110135-103-01_SOLID_/.test(name) || name === '_TR2007001' || name === 'LIBREM5_KAMAO') {
    return 'sim_sd_assembly';
  }
  if (name === 'SA0701127150-105') return 'smartcard_reader';
  if (name === 'US-3107-011') return 'usb_c_port';
  if (name === '7_1') return 'audio_jack_35mm';
  if (name === 'SMD-MOTO_1') return 'haptic_motor';
  if (name === '3SM222FMT' || name === '3SM222FMT_0') return 'microphones';
  if (/^SLIDE_KEY_1/.test(name)) return 'kill_switches';
  if (name === 'LIBREM5_SK_FPC') return 'side_key_fpc';
  if (name === 'LIBREM5_H5_LENS' || name === 'LIBREM5_LED-3SE' || name === 'LIBREM5_FLASH_LAMP') {
    return 'als_led_flash';
  }

  // 03-midframe
  if (/^LIBREM5_MF_AL_6063_T6_SOLID_/.test(name)) return 'midframe_al_6063';
  if (name === 'LIBREM5_PBT_40_GF') return 'midframe_pbt_40gf';
  if (
    /^LIBREM5_ANT_/.test(name) ||
    /^LIBREM5_LUOMU_CU/.test(name) ||
    /^PG20-112001-03/.test(name)
  ) {
    return 'midframe_inserts';
  }

  // 04-battery
  if (
    name === 'DIANXIN_10' ||
    name === 'JIAOKUANG_24' ||
    name === 'PCB_10' ||
    /^L-NIEPIAN-QUEKOU-ZHANKAI_19/.test(name) ||
    name === 'GANGPIAN_7' ||
    name === 'BIAOTIE_8' ||
    name === 'LASHOU_3'
  ) {
    return 'battery_pack';
  }

  // 05-custom-parts
  if (
    name === 'LIBREM5_BATTERY_COVER' ||
    name === 'LIBREM5_BOTTOM_COVER' ||
    name === 'LIBREM5_4G_COVER' ||
    name === 'LIBREM5_CA_LENS'
  ) {
    return 'enclosure_covers';
  }
  if (name === 'LIBREM5_BRACKET' || name === 'LIBREM5-FR-FRAME') return 'internal_brackets';
  if (
    name === 'LIBREM5_FAREN_BGA621_HEATSINK_5' ||
    name === 'LIBREM5_D5_HP_1' ||
    name === 'LIBREM5_SANRE_SHIMO_1' ||
    name === 'LIBREM5_SANRE_AL'
  ) {
    return 'thermal_parts';
  }
  if (
    name === 'LIBREM5_OF_POM' ||
    /^LIBREM5_OF_KEY_TAKING_SOLID_/.test(name) ||
    /^GUOQ21B49D24VGNU_/.test(name)
  ) {
    return 'mechanical_keys';
  }
  if (
    name === 'LIBREM5_REC_NET' ||
    name === 'LIBREM5_SP_NET' ||
    name === 'LIBREM5_SP_GUIJIAO' ||
    /^LIBREM5_MAIN_MIC_SET/.test(name) ||
    /^LIBREM5_TZXUYJ_PORON_SOLID_/.test(name) ||
    name === 'LIBREM5_INFORMATION_LAMP_SILICA' ||
    name === 'LIBREM5_LIGHT_PERCEPTION_SET'
  ) {
    return 'seals_meshes_optics';
  }

  // 02-pcb
  if (name === 'LIBREM5_MAIN_V102_20200903') return 'main_pcb_bare';
  if (name === 'LIBREM5_USBBOARD_V106') return 'usb_subboard_bare';
  if (
    /^LIBREM5_TOP_0[1-4]$/.test(name) ||
    /^LIBREM5_BOT_0[1-3]$/.test(name) ||
    /^CA0103021-R_1/.test(name)
  ) {
    return 'main_pcb_shields';
  }

  // USB sub-board items are placed directly under pd#5 (root) or its sub-board groups (NOT under pd#95 / pd#1713166)
  if (parentPd !== 95 && parentPd !== 1713166) {
    return 'usb_subboard_components';
  }

  // Main PCB connectors & clips
  if (
    name === 'NGFF_H48_B_1' ||
    name === 'APCI0103' ||
    name === 'BA32-111203-01' ||
    /^OK-501/.test(name) ||
    /^OK-06F/.test(name) ||
    /^06M024/.test(name) ||
    /^06M034/.test(name) ||
    name === '14_5857_040_201_829___1_1' ||
    name === '24_5857_040_201_829' ||
    /^818000500-3D/.test(name) ||
    /^818000501-3D/.test(name) ||
    name === '818010429' ||
    /^AT10-110001/.test(name) ||
    name === 'AT0331-R' ||
    /^CLIP/.test(name)
  ) {
    return 'main_pcb_connectors';
  }

  // Main PCB SMD passives and ICs (any SMD placed on the bottom USB sub-board Y < -20 goes to usb_subboard_components)
  if (SMD_ALLOW_RE.test(name)) {
    if (bboxStep && bboxStep.max[1] < -20) return 'usb_subboard_components';
    return 'main_pcb_smd';
  }

  throw new Error(`Unclassified leaf product: name="${name}" parentPd=${parentPd}`);
}

/**
 * Scan STEP DATA section into byte-offset arrays without copying all entity strings.
 */
function indexStepFile(buf) {
  const dataMarker = Buffer.from('DATA;');
  const dataPos = buf.indexOf(dataMarker);
  if (dataPos < 0) throw new Error('Missing DATA; section in STEP file');

  const headerEnd = dataPos + dataMarker.length;
  const headerText = buf.subarray(0, headerEnd).toString('utf8');

  // Pre-allocate up to 2,600,000 entity IDs
  const CAP = 2600000;
  const startOff = new Int32Array(CAP);
  const endOff = new Int32Array(CAP);
  startOff.fill(-1);

  const len = buf.length;
  let pos = headerEnd;
  let maxId = 0;

  while (pos < len) {
    // Skip whitespace/newlines to next '#'
    while (pos < len && buf[pos] !== 35 /* '#' */) pos++;
    if (pos >= len) break;

    const stmtStart = pos;
    pos++; // skip '#'
    let id = 0;
    let digits = 0;
    while (pos < len && buf[pos] >= 48 && buf[pos] <= 57) {
      id = id * 10 + (buf[pos] - 48);
      digits++;
      pos++;
    }
    if (digits === 0) continue;

    // Scan to ';' respecting single-quoted STEP strings
    let inStr = false;
    while (pos < len) {
      const ch = buf[pos];
      if (ch === 39 /* '\'' */) {
        if (inStr && pos + 1 < len && buf[pos + 1] === 39) {
          pos += 2;
          continue;
        }
        inStr = !inStr;
      } else if (!inStr && ch === 59 /* ';' */) {
        pos++;
        break;
      }
      pos++;
    }

    if (id < CAP) {
      startOff[id] = stmtStart;
      endOff[id] = pos;
      if (id > maxId) maxId = id;
    }
  }

  return { headerText, startOff, endOff, maxId };
}

function parseFirstString(str) {
  const m = /'([^']*)'/.exec(str);
  return m ? m[1] : '';
}

function parseRefs(str) {
  const refs = [];
  const re = /#(\d+)/g;
  let m;
  while ((m = re.exec(str)) !== null) {
    refs.push(Number(m[1]));
  }
  return refs;
}

function main() {
  const t0 = Date.now();
  console.log('Reading', SOURCE_STEP);
  const buf = fs.readFileSync(SOURCE_STEP);
  const { headerText, startOff, endOff, maxId } = indexStepFile(buf);
  console.log(`Indexed maxId=${maxId} in ${Date.now() - t0}ms`);

  const prodName = new Map(); // prodId -> name
  const pdfToProd = new Map(); // pdfId -> prodId
  const pdToProd = new Map(); // pdId -> prodId
  const pdsToPd = new Map(); // pdsId -> pdId
  const pdToSdr = new Map(); // pdId -> { sdrId, pdsId, srId }
  const prodToPrpc = new Map(); // prodId -> prpcId
  const childrenMap = new Map(); // parentPd -> [{ pd, parentPd }]
  const parentMap = new Map(); // childPd -> parentPd
  const solidToMdgpr = new Map(); // solidId -> [mdgprId]
  const styledTargets = []; // { mdgprId, styledId }

  // Pass 1: parse structural and geometry-bbox entities
  const cpMap = new Map(); // cpId -> [x, y, z] (only for VERTEX_POINTs or all CARTESIAN_POINTs)
  const vpToCp = new Map(); // vpId -> cpId
  const srSolids = new Map(); // srId -> [solidId]

  for (let id = 1; id <= maxId; id++) {
    const s = startOff[id];
    if (s < 0) continue;
    const stmt = buf.subarray(s, endOff[id]).toString('utf8');
    const eq = stmt.indexOf('=');
    if (eq < 0) continue;
    const body = stmt.slice(eq + 1).trim();

    if (body.startsWith('CARTESIAN_POINT(')) {
      const m = /\(\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*\)/.exec(body);
      if (m) cpMap.set(id, [Number(m[1]), Number(m[2]), Number(m[3])]);
    } else if (body.startsWith('VERTEX_POINT(')) {
      const refs = parseRefs(body);
      if (refs.length >= 1) vpToCp.set(id, refs[0]);
    } else if (body.startsWith('PRODUCT(')) {
      prodName.set(id, parseFirstString(body));
    } else if (body.startsWith('PRODUCT_DEFINITION_FORMATION')) {
      const refs = parseRefs(body);
      if (refs.length >= 1) pdfToProd.set(id, refs[0]);
    } else if (body.startsWith('PRODUCT_DEFINITION(')) {
      const refs = parseRefs(body);
      if (refs.length >= 1) pdToProd.set(id, refs[0]);
    } else if (body.startsWith('PRODUCT_DEFINITION_SHAPE(')) {
      const refs = parseRefs(body);
      if (refs.length >= 1) pdsToPd.set(id, refs[0]);
    } else if (body.startsWith('SHAPE_DEFINITION_REPRESENTATION(')) {
      const refs = parseRefs(body);
      if (refs.length >= 2) {
        pdToSdr.set(refs[0], { sdrId: id, pdsId: refs[0], srId: refs[1] });
      }
    } else if (body.startsWith('PRODUCT_RELATED_PRODUCT_CATEGORY(')) {
      const refs = parseRefs(body);
      for (const pId of refs) prodToPrpc.set(pId, id);
    } else if (body.startsWith('NEXT_ASSEMBLY_USAGE_OCCURRENCE(')) {
      const refs = parseRefs(body);
      if (refs.length >= 2) {
        const par = refs[0];
        const chi = refs[1];
        if (!childrenMap.has(par)) childrenMap.set(par, []);
        childrenMap.get(par).push(chi);
        parentMap.set(chi, par);
      }
    } else if (body.startsWith('ADVANCED_BREP_SHAPE_REPRESENTATION(')) {
      const refs = parseRefs(body);
      // refs = [axisId, ...solidIds, ctxId]
      if (refs.length >= 3) {
        srSolids.set(id, refs.slice(1, refs.length - 1));
      }
    } else if (body.startsWith('MECHANICAL_DESIGN_GEOMETRIC_PRESENTATION_REPRESENTATION(')) {
      const refs = parseRefs(body);
      if (refs.length >= 2) {
        styledTargets.push({ mdgprId: id, styledId: refs[0] });
      }
    }
  }

  // Resolve pdToProd via pdfToProd and pdToSdr via pdsToPd
  for (const [pdId, pdfId] of pdToProd.entries()) {
    pdToProd.set(pdId, pdfToProd.get(pdfId));
  }
  const realPdToSdr = new Map();
  for (const [pdsId, info] of pdToSdr.entries()) {
    const pdId = pdsToPd.get(pdsId);
    if (pdId !== undefined) {
      realPdToSdr.set(pdId, { sdrId: info.sdrId, pdsId, srId: info.srId });
    }
  }

  // Link STYLED_ITEM target solid -> mdgprId
  for (const { mdgprId, styledId } of styledTargets) {
    const s = startOff[styledId];
    if (s < 0) continue;
    const stmt = buf.subarray(s, endOff[styledId]).toString('utf8');
    const refs = parseRefs(stmt.slice(stmt.indexOf('=') + 1));
    const targetSolid = refs[refs.length - 1];
    if (targetSolid) {
      if (!solidToMdgpr.has(targetSolid)) solidToMdgpr.set(targetSolid, []);
      solidToMdgpr.get(targetSolid).push(mdgprId);
    }
  }

  // Identify all leaf product definitions (have an ADVANCED_BREP_SHAPE_REPRESENTATION and 0 assembly children)
  const leafPds = [];
  for (const [pdId, sdr] of realPdToSdr.entries()) {
    const ch = childrenMap.get(pdId) || [];
    if (ch.length === 0 && srSolids.has(sdr.srId)) {
      leafPds.push(pdId);
    }
  }
  leafPds.sort((a, b) => a - b);
  console.log(`Found ${leafPds.length} leaf BREP solids.`);

  // Helper: compute BFS closure & exact vertex AABB for a single leaf pd
  function collectLeafGeometry(pdId) {
    const sdr = realPdToSdr.get(pdId);
    const prodId = pdToProd.get(pdId);
    const prpcId = prodToPrpc.get(prodId);
    const solids = srSolids.get(sdr.srId) || [];
    const mdgprs = [];
    for (const sol of solids) {
      for (const m of solidToMdgpr.get(sol) || []) mdgprs.push(m);
    }

    const seeds = [sdr.sdrId];
    if (prpcId) seeds.push(prpcId);
    for (const m of mdgprs) seeds.push(m);

    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    let vpCount = 0;

    // Fast scan of VERTEX_POINTs in closure of srId
    const visited = new Set(seeds);
    const queue = [...seeds];
    let qi = 0;
    while (qi < queue.length) {
      const cur = queue[qi++];
      if (vpToCp.has(cur)) {
        const pt = cpMap.get(vpToCp.get(cur));
        if (pt) {
          vpCount++;
          if (pt[0] < min[0]) min[0] = pt[0];
          if (pt[1] < min[1]) min[1] = pt[1];
          if (pt[2] < min[2]) min[2] = pt[2];
          if (pt[0] > max[0]) max[0] = pt[0];
          if (pt[1] > max[1]) max[1] = pt[1];
          if (pt[2] > max[2]) max[2] = pt[2];
        }
      }
      const s = startOff[cur];
      if (s < 0) continue;
      const bodySlice = buf.subarray(s, endOff[cur]);
      const eqPos = bodySlice.indexOf(61 /* '=' */);
      if (eqPos < 0) continue;
      const sub = bodySlice.subarray(eqPos + 1).toString('latin1');
      const re = /#(\d+)/g;
      let m;
      while ((m = re.exec(sub)) !== null) {
        const refId = Number(m[1]);
        if (!visited.has(refId)) {
          visited.add(refId);
          queue.push(refId);
        }
      }
    }

    return {
      pdId,
      name: prodName.get(prodId),
      parentPd: parentMap.get(pdId) || null,
      seeds,
      srId: sdr.srId,
      solidsCount: solids.length,
      vpCount,
      bboxStep: vpCount > 0 ? { min, max } : null,
    };
  }

  // Classify every leaf
  const byComponent = new Map(Object.keys(COMPONENT_DEFS).map((id) => [id, []]));
  const leafInfos = [];

  for (const pdId of leafPds) {
    const info = collectLeafGeometry(pdId);
    const compId = classifyLeaf(info.name, info.parentPd, info.bboxStep);
    info.componentId = compId;
    info.categoryId = COMPONENT_DEFS[compId].category;
    byComponent.get(compId).push(info);
    leafInfos.push(info);

    // Sanity check: flag any unexpectedly huge part in main_pcb_smd
    if (compId === 'main_pcb_smd' && info.bboxStep) {
      const dx = info.bboxStep.max[0] - info.bboxStep.min[0];
      const dy = info.bboxStep.max[1] - info.bboxStep.min[1];
      const dz = info.bboxStep.max[2] - info.bboxStep.min[2];
      if (Math.max(dx, dy, dz) > 18) {
        console.warn(`WARNING large part in main_pcb_smd: ${info.name} dims=(${dx.toFixed(2)}, ${dy.toFixed(2)}, ${dz.toFixed(2)})`);
      }
    }
  }

  // Write subset STEP files
  fs.mkdirSync(COMP_DIR, { recursive: true });

  function writeStepSubset(outPath, assemblyName, items) {
    // Global root entities to always include
    const closure = new Set([1, 2, 11, 12, 13, 14, 87, 88, 89, 90, 91]);
    const queue = [];

    for (const item of items) {
      for (const sId of item.seeds) {
        if (!closure.has(sId)) {
          closure.add(sId);
          queue.push(sId);
        }
      }
    }

    let qi = 0;
    while (qi < queue.length) {
      const cur = queue[qi++];
      const s = startOff[cur];
      if (s < 0) continue;
      const bodySlice = buf.subarray(s, endOff[cur]);
      const eqPos = bodySlice.indexOf(61 /* '=' */);
      if (eqPos < 0) continue;
      const sub = bodySlice.subarray(eqPos + 1).toString('latin1');
      const re = /#(\d+)/g;
      let m;
      while ((m = re.exec(sub)) !== null) {
        const refId = Number(m[1]);
        if (!closure.has(refId)) {
          closure.add(refId);
          queue.push(refId);
        }
      }
    }

    const sortedIds = Array.from(closure).sort((a, b) => a - b);
    const fd = fs.openSync(outPath, 'w');
    fs.writeSync(fd, headerText + '\n');

    // Stream original entities in chunks
    const chunks = [];
    let chunkBytes = 0;
    for (const id of sortedIds) {
      const s = startOff[id];
      if (s < 0) throw new Error(`Dangling entity #${id} in ${assemblyName}`);
      const slice = buf.subarray(s, endOff[id]);
      chunks.push(slice, Buffer.from('\n'));
      chunkBytes += slice.length + 1;
      if (chunkBytes >= 1024 * 1024) {
        fs.writeSync(fd, Buffer.concat(chunks));
        chunks.length = 0;
        chunkBytes = 0;
      }
    }
    if (chunks.length > 0) fs.writeSync(fd, Buffer.concat(chunks));

    // Emit synthetic root assembly & placement links starting at 9000001
    let nextSyn = 9000001;
    const rootSdr = nextSyn++;
    const rootPds = nextSyn++;
    const rootPd = nextSyn++;
    const rootPdf = nextSyn++;
    const rootProd = nextSyn++;
    const rootPdc = nextSyn++;
    const rootSr = nextSyn++;
    const rootPc = nextSyn++;
    const rootPrpc = nextSyn++;

    const safeAsm = assemblyName.replace(/'/g, "''");
    const synLines = [
      `#${rootSdr} = SHAPE_DEFINITION_REPRESENTATION(#${rootPds},#${rootSr});`,
      `#${rootPds} = PRODUCT_DEFINITION_SHAPE('','',#${rootPd});`,
      `#${rootPd} = PRODUCT_DEFINITION('design','',#${rootPdf},#${rootPdc});`,
      `#${rootPdf} = PRODUCT_DEFINITION_FORMATION('','',#${rootProd});`,
      `#${rootProd} = PRODUCT('${safeAsm}','${safeAsm}','',(#${rootPc}));`,
      `#${rootPc} = PRODUCT_CONTEXT('',#2,'mechanical');`,
      `#${rootPdc} = PRODUCT_DEFINITION_CONTEXT('part definition',#2,'design');`,
      `#${rootSr} = SHAPE_REPRESENTATION('',(#11),#87);`,
      `#${rootPrpc} = PRODUCT_RELATED_PRODUCT_CATEGORY('part',$,(#${rootProd}));`,
    ];

    items.forEach((item, idx) => {
      const cdsr = nextSyn++;
      const rel = nextSyn++;
      const idt = nextSyn++;
      const pds = nextSyn++;
      const nauo = nextSyn++;
      const safeName = item.name.replace(/'/g, "''");
      synLines.push(
        `#${cdsr} = CONTEXT_DEPENDENT_SHAPE_REPRESENTATION(#${rel},#${pds});`,
        `#${rel} = ( REPRESENTATION_RELATIONSHIP('','',#${item.srId},#${rootSr}) REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${idt}) SHAPE_REPRESENTATION_RELATIONSHIP() );`,
        `#${idt} = ITEM_DEFINED_TRANSFORMATION('','',#11,#11);`,
        `#${pds} = PRODUCT_DEFINITION_SHAPE('Placement','Placement of an item',#${nauo});`,
        `#${nauo} = NEXT_ASSEMBLY_USAGE_OCCURRENCE('${idx + 1}','${safeName}','',#${rootPd},#${item.pdId},$);`
      );
    });

    synLines.push('ENDSEC;', 'END-ISO-10303-21;', '');
    fs.writeSync(fd, synLines.join('\n'));
    fs.closeSync(fd);
  }

  function mergeBbox(items) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const it of items) {
      if (!it.bboxStep) continue;
      for (let i = 0; i < 3; i++) {
        if (it.bboxStep.min[i] < min[i]) min[i] = it.bboxStep.min[i];
        if (it.bboxStep.max[i] > max[i]) max[i] = it.bboxStep.max[i];
      }
    }
    if (!Number.isFinite(min[0])) return null;
    const round3 = (v) => Math.round(v * 1000) / 1000;
    const rMin = min.map(round3);
    const rMax = max.map(round3);
    const wbMin = [
      round3(rMin[0] + WORKBENCH_OFFSET[0]),
      round3(rMin[1] + WORKBENCH_OFFSET[1]),
      round3(rMin[2] + WORKBENCH_OFFSET[2]),
    ];
    const wbMax = [
      round3(rMax[0] + WORKBENCH_OFFSET[0]),
      round3(rMax[1] + WORKBENCH_OFFSET[1]),
      round3(rMax[2] + WORKBENCH_OFFSET[2]),
    ];
    return {
      bboxStepMm: { min: rMin, max: rMax },
      bboxWorkbenchMm: { min: wbMin, max: wbMax },
      dimsMm: [round3(rMax[0] - rMin[0]), round3(rMax[1] - rMin[1]), round3(rMax[2] - rMin[2])],
      centerStepMm: [
        round3((rMin[0] + rMax[0]) * 0.5),
        round3((rMin[1] + rMax[1]) * 0.5),
        round3((rMin[2] + rMax[2]) * 0.5),
      ],
      centerWorkbenchMm: [
        round3((wbMin[0] + wbMax[0]) * 0.5),
        round3((wbMin[1] + wbMax[1]) * 0.5),
        round3((wbMin[2] + wbMax[2]) * 0.5),
      ],
    };
  }

  // Export 5 category STEP files
  const categorySummaries = [];
  for (const cat of CATEGORIES) {
    const items = leafInfos.filter((x) => x.categoryId === cat.id);
    const stepFile = `assets/split/${cat.id}.step`;
    console.log(`Writing ${stepFile} (${items.length} solids)...`);
    writeStepSubset(path.join(ROOT, stepFile), `librem5_${cat.id}`, items);
    const geom = mergeBbox(items);
    categorySummaries.push({
      id: cat.id,
      title: cat.title,
      stepFile,
      solidCount: items.length,
      ...geom,
    });
  }

  // Export all sub-component STEP files
  const components = {};
  for (const [compId, def] of Object.entries(COMPONENT_DEFS)) {
    const items = byComponent.get(compId) || [];
    const stepFile = `assets/split/components/${compId}.step`;
    writeStepSubset(path.join(ROOT, stepFile), compId, items);
    const geom = mergeBbox(items);
    components[compId] = {
      id: compId,
      category: def.category,
      title: def.title,
      stepFile,
      partCount: items.length,
      ...geom,
      parts: items.map((it) => ({
        name: it.name,
        pdId: it.pdId,
        bboxStepMm: it.bboxStep
          ? {
              min: it.bboxStep.min.map((v) => Math.round(v * 1000) / 1000),
              max: it.bboxStep.max.map((v) => Math.round(v * 1000) / 1000),
            }
          : null,
      })),
    };
  }

  const manifest = {
    schema: 'librem5-step-manifest.v1',
    sourceFile: 'assets/vendor/librem-5.step',
    totalLeafSolids: leafPds.length,
    workbenchOffsetMm: WORKBENCH_OFFSET,
    coordinateFrame:
      'STEP coordinates: origin near chassis center; +Z toward display (front), +Y toward phone top, +X toward right edge. Workbench coordinates = STEP + [0, 1.5, 7.2] mm.',
    categories: categorySummaries,
    components,
  };

  fs.mkdirSync(path.dirname(MANIFEST_PATH), { recursive: true });
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2));
  console.log(`Done in ${Date.now() - t0}ms. Manifest written to ${MANIFEST_PATH}`);
}

main();

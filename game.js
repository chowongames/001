(() => {
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  // =========================================================================
  // 0. 하단 패널의 요금·배차 슬라이더 영역을 '직관적 차량 증차(-/+)' UI로 자동 교체
  // =========================================================================
  const slidersWrap = document.querySelector('#linePanel .sliders');
  if (slidersWrap) {
    slidersWrap.style.display = 'flex';
    slidersWrap.style.alignItems = 'center';
    slidersWrap.style.justifyContent = 'space-between';
    slidersWrap.style.gap = '10px';
    slidersWrap.style.padding = '8px 12px';
    slidersWrap.style.borderRadius = '13px';
    slidersWrap.style.background = 'rgba(128, 128, 128, 0.08)';
    slidersWrap.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:2px;">
        <span style="font-size:12px;font-weight:800;color:var(--ink);" id="lblFleetLine">투입 차량: 1대</span>
        <span style="font-size:10.5px;font-weight:700;color:var(--muted);" id="lblFleetAvail">도시 여유 차량: 0대</span>
      </div>
      <div style="display:flex;align-items:center;gap:6px;">
        <button type="button" class="undo-btn" id="btnVehMinus" style="padding:5px 12px;font-size:13px;font-weight:900;">−</button>
        <button type="button" class="undo-btn" id="btnVehPlus" style="padding:5px 12px;font-size:13px;font-weight:900;">＋</button>
      </div>
    `;
  }

  // =========================================================================
  // 1. 절차적 펜타토닉 사운드 엔진
  // =========================================================================
  class ProceduralAudio {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.scale = [293.66, 329.63, 369.99, 440.0, 493.88, 587.33, 659.25, 739.99, 880.0];
    }
    init() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
    }
    playPluck(idx = 0, dur = 0.34, type = 'sine', peak = 0.11) {
      if (!this.enabled) return;
      this.init();
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(this.scale[idx % this.scale.length], now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }
    playAutoMerge() { this.playPluck(2, 0.28, 'sine', 0.12); setTimeout(() => this.playPluck(4, 0.36, 'sine', 0.12), 75); }
    playTransferPrompt() { this.playPluck(3, 0.32, 'triangle', 0.11); setTimeout(() => this.playPluck(5, 0.4, 'triangle', 0.11), 85); }
    playWeekly() { [0, 2, 4, 7].forEach((n, i) => setTimeout(() => this.playPluck(n, 0.6, 'sine', 0.1), i * 75)); }
    playCancel() { this.playPluck(1, 0.15, 'triangle', 0.06); }
    playTick() { this.playPluck(6, 0.06, 'sine', 0.04); }
  }
  const audio = new ProceduralAudio();

  // =========================================================================
  // 2. 고정 비율 월드 좌표계 (하단 패널 가림 방지 + 휠 줌/배경 팬)
  // =========================================================================
  const WORLD_W = 1600;
  const WORLD_H = 960;
  const RIVER_X = 1075;

  let W = 0, H = 0, DPR = 1;
  let baseScale = 1, baseOffX = 0, baseOffY = 0;
  let camZoom = 1.0, camPanX = 0, camPanY = 0;

  function updateViewTransform() {
    const padX = 28;
    const padTop = W <= 1040 ? 136 : 96;
    const padBottom = 216;
    const availW = Math.max(300, W - padX * 2);
    const availH = Math.max(220, H - padTop - padBottom);
    baseScale = Math.min(availW / WORLD_W, availH / WORLD_H);
    baseOffX = (W - WORLD_W * baseScale) / 2;
    baseOffY = padTop + (availH - WORLD_H * baseScale) / 2;
  }

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = W * DPR;
    canvas.height = H * DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    updateViewTransform();
  }
  window.addEventListener('resize', resize);
  resize();

  const getScale = () => baseScale * camZoom;
  const toPx = (wx, wy) => {
    const cx = baseOffX + (WORLD_W / 2) * baseScale;
    const cy = baseOffY + (WORLD_H / 2) * baseScale;
    return { x: cx + (wx - WORLD_W / 2) * getScale() + camPanX, y: cy + (wy - WORLD_H / 2) * getScale() + camPanY };
  };
  const toWorld = (px, py) => {
    const cx = baseOffX + (WORLD_W / 2) * baseScale;
    const cy = baseOffY + (WORLD_H / 2) * baseScale;
    const sc = getScale();
    return { wx: (px - cx - camPanX) / sc + WORLD_W / 2, wy: (py - cy - camPanY) / sc + WORLD_H / 2 };
  };

  // =========================================================================
  // 3. 기하학 & 유기적 비정형 다각형 유틸
  // =========================================================================
  function distToSegment(px, py, ax, ay, bx, by) {
    const abx = bx - ax, aby = by - ay, lenSq = abx * abx + aby * aby;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq)) : 0;
    const projX = ax + t * abx, projY = ay + t * aby;
    return { dist: Math.hypot(px - projX, py - projY), t, projX, projY };
  }

  function pointInPolygon(wx, wy, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].wx, yi = poly[i].wy, xj = poly[j].wx, yj = poly[j].wy;
      if (((yi > wy) !== (yj > wy)) && (wx < (xj - xi) * (wy - yi) / ((yj - yi) || 1e-9) + xi)) inside = !inside;
    }
    return inside;
  }

  function polygonArea(poly) {
    if (poly.length < 3) return 0;
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      area += poly[i].wx * poly[j].wy - poly[j].wx * poly[i].wy;
    }
    return Math.abs(area) * 0.5;
  }

  function polygonCentroid(poly) {
    if (!poly.length) return { wx: 0, wy: 0 };
    let area = 0, cx = 0, cy = 0;
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      const cross = poly[i].wx * poly[j].wy - poly[j].wx * poly[i].wy;
      area += cross;
      cx += (poly[i].wx + poly[j].wx) * cross;
      cy += (poly[i].wy + poly[j].wy) * cross;
    }
    if (Math.abs(area) < 1e-5) {
      let sx = 0, sy = 0;
      poly.forEach(p => { sx += p.wx; sy += p.wy; });
      return { wx: sx / poly.length, wy: sy / poly.length };
    }
    return { wx: cx / (3 * area), wy: cy / (3 * area) };
  }

  function getZoneBounds(zone) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    zone.polygon.forEach(p => {
      if (p.wx < minX) minX = p.wx;
      if (p.wx > maxX) maxX = p.wx;
      if (p.wy < minY) minY = p.wy;
      if (p.wy > maxY) maxY = p.wy;
    });
    return { minX, maxX, minY, maxY };
  }

  function createFlexibleZonePolygon(rawPts, targetCount = 44) {
    const chamfered = [];
    for (let i = 0; i < rawPts.length; i++) {
      const a = rawPts[i], b = rawPts[(i + 1) % rawPts.length];
      chamfered.push({ wx: a.wx * 0.84 + b.wx * 0.16, wy: a.wy * 0.84 + b.wy * 0.16 });
      chamfered.push({ wx: a.wx * 0.16 + b.wx * 0.84, wy: a.wy * 0.16 + b.wy * 0.84 });
    }
    const segLens = [];
    let totalLen = 0;
    for (let i = 0; i < chamfered.length; i++) {
      const a = chamfered[i], b = chamfered[(i + 1) % chamfered.length];
      const len = Math.hypot(b.wx - a.wx, b.wy - a.wy);
      segLens.push(len);
      totalLen += len;
    }
    const resampled = [];
    for (let k = 0; k < targetCount; k++) {
      const targetDist = (k / targetCount) * totalLen;
      let acc = 0;
      for (let i = 0; i < chamfered.length; i++) {
        const len = segLens[i];
        if (acc + len >= targetDist || i === chamfered.length - 1) {
          const t = len > 1e-6 ? Math.max(0, Math.min(1, (targetDist - acc) / len)) : 0;
          const a = chamfered[i], b = chamfered[(i + 1) % chamfered.length];
          resampled.push({ wx: a.wx + (b.wx - a.wx) * t, wy: a.wy + (b.wy - a.wy) * t });
          break;
        }
        acc += len;
      }
    }
    return resampled;
  }

  function traceSmoothClosedPoly(c, ptsPx) {
    const n = ptsPx.length;
    if (n < 3) return;
    c.beginPath();
    c.moveTo((ptsPx[n - 1].x + ptsPx[0].x) / 2, (ptsPx[n - 1].y + ptsPx[0].y) / 2);
    for (let i = 0; i < n; i++) {
      const curr = ptsPx[i], next = ptsPx[(i + 1) % n];
      c.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
    }
    c.closePath();
  }

  function clampPointInsideZone(wx, wy, zone) {
    if (pointInPolygon(wx, wy, zone.polygon)) return { wx, wy };
    let bestPt = { wx: zone.wx, wy: zone.wy }, minD = Infinity;
    const poly = zone.polygon;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const res = distToSegment(wx, wy, a.wx, a.wy, b.wx, b.wy);
      if (res.dist < minD) { minD = res.dist; bestPt = { wx: res.projX, wy: res.projY }; }
    }
    const dx = zone.wx - bestPt.wx, dy = zone.wy - bestPt.wy, len = Math.hypot(dx, dy) || 1;
    return { wx: bestPt.wx + (dx / len) * 14, wy: bestPt.wy + (dy / len) * 14 };
  }

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function autoExpandZoneOrganically(zone) {
    if (zone.expandCount >= 2) return false;
    let bestPoly = null, bestScore = -Infinity;
    for (let k = 0; k < 12; k++) {
      const ang = (k / 12) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
      const sigma = 0.46, push = 70;
      const cand = zone.polygon.map(v => {
        const vx = v.wx - zone.wx, vy = v.wy - zone.wy;
        const dAng = normalizeAngle(Math.atan2(vy, vx) - ang);
        const w = Math.exp(-(dAng * dAng) / (2 * sigma * sigma));
        const vLen = Math.hypot(vx, vy) || 1;
        return {
          wx: Math.max(36, Math.min(WORLD_W - 36, v.wx + (vx / vLen) * push * w)),
          wy: Math.max(52, Math.min(WORLD_H - 52, v.wy + (vy / vLen) * push * w))
        };
      });
      const n = cand.length;
      const smooth = cand.map((p, i) => {
        const prev = cand[(i - 1 + n) % n], next = cand[(i + 1) % n];
        return { wx: p.wx * 0.76 + (prev.wx + next.wx) * 0.12, wy: p.wy * 0.76 + (prev.wy + next.wy) * 0.12 };
      });

      let invalid = false;
      for (const other of zones.filter(o => o.unlocked && o.id !== zone.id)) {
        if (smooth.some(pt => pointInPolygon(pt.wx, pt.wy, other.polygon))) { invalid = true; break; }
      }
      if (!invalid && smooth.some(pt => Math.abs(pt.wx - RIVER_X) < 52)) invalid = true;
      if (invalid) continue;

      const score = (polygonArea(smooth) - polygonArea(zone.polygon)) + Math.random() * 400;
      if (score > bestScore) { bestScore = score; bestPoly = smooth; }
    }

    if (!bestPoly) return false;
    const oldArea = polygonArea(zone.polygon), newArea = polygonArea(bestPoly);
    const growRatio = Math.max(1.07, newArea / Math.max(1, oldArea));
    zone.polygon = bestPoly;
    const nc = polygonCentroid(bestPoly);
    if (pointInPolygon(nc.wx, nc.wy, bestPoly)) { zone.wx = nc.wx; zone.wy = nc.wy; }
    zone.basePop = Math.round(zone.basePop * (0.45 + 0.55 * growRatio));
    zone.expandCount++;
    buildZoneSampleGrid(zone);
    return true;
  }

  // =========================================================================
  // 4. 3대 수단 정의 (요금·배차 슬라이더 제거, 보유 차량 직관 배치)
  // =========================================================================
  const MAX_LINES = { VILLAGE: 3, TRUNK: 2, SUBWAY: 3 };
  const MAX_VEHICLES_PER_LINE = 5;

  const MODE_CONFIG = {
    VILLAGE: {
      label: '마을버스', superMode: 'BUS', coverageR: 72,
      capPerVehicle: 1100, laneW: 5.8,
      palette: ['#16a34a', '#65a30d', '#0d9488'],
      physics: { vMax: 155, dOpt: 170, tBase: 0.85, gamma: 0.45, t0: 0.38, alpha: 0.0009, beta: 1.6 }
    },
    TRUNK: {
      label: '간선버스', superMode: 'BUS', coverageR: 98,
      capPerVehicle: 1850, laneW: 7.4,
      palette: ['#2563eb', '#0284c7'],
      physics: { vMax: 205, dOpt: 280, tBase: 1.35, gamma: 0.85, t0: 0.45, alpha: 0.00075, beta: 1.8 }
    },
    SUBWAY: {
      label: '지하철', superMode: 'SUBWAY', coverageR: 136,
      capPerVehicle: 4400, laneW: 9.0,
      palette: ['#f97316', '#9333ea', '#e11d48'],
      physics: { vMax: 350, dOpt: 400, tBase: 2.1, gamma: 1.6, t0: 0.55, alpha: 0.00045, beta: 2.2 }
    }
  };

  // 한정 전략 자원 (노선 상한, 보유 차량 수, 강 횡단 통행권, 환승역 처리 효율)
  const lineAllowance = { VILLAGE: 1, TRUNK: 1, SUBWAY: 0 };
  const fleetAllowance = { BUS: 4, SUBWAY: 0 };
  let riverCrossingsAllowed = 1;
  let hubCapacityBonus = 1.0;

  function getRemainingAllowance(modeKey) {
    const used = transitLines.filter(l => l.modeKey === modeKey).length;
    return Math.max(0, Math.min(lineAllowance[modeKey], MAX_LINES[modeKey]) - used);
  }

  // 투입 차량 수 -> 내부 유효 배차간격 자동 환산 (UI 비노출)
  function getEffectiveHeadway(line) {
    const cnt = Math.max(1, line.vehicleCount);
    return Math.max(3.0, 16.0 / cnt);
  }

  function getUsedFleet(superMode, excludeLineId = null) {
    return transitLines
      .filter(l => l.superMode === superMode && l.stationIds.length >= 2 && l.id !== excludeLineId)
      .reduce((sum, l) => sum + Math.max(1, l.vehicleCount), 0);
  }

  function getRemainingFleet(superMode, excludeLineId = null) {
    return Math.max(0, fleetAllowance[superMode] - getUsedFleet(superMode, excludeLineId));
  }

  function countLineRiverCrossings(stationIds) {
    let cnt = 0;
    for (let i = 0; i < stationIds.length - 1; i++) {
      const a = stations.find(s => s.id === stationIds[i]);
      const b = stations.find(s => s.id === stationIds[i + 1]);
      if (a && b && ((a.wx < RIVER_X) !== (b.wx < RIVER_X))) cnt++;
    }
    return cnt;
  }

  function getUsedRiverCrossings() {
    return transitLines.reduce((sum, l) => sum + countLineRiverCrossings(l.stationIds), 0);
  }

  function getRemainingRiverCrossings() {
    return Math.max(0, riverCrossingsAllowed - getUsedRiverCrossings());
  }

  // 정류장 고유명 & 강제 후부요소 규칙
  const STATION_NAME_POOL = [
    '솔밭', '새빛', '은하', '버들', '청계', '한울', '가람', '다솜', '나래', '해오름',
    '푸른', '고운', '별빛', '마루', '도담', '아람', '노을', '동백', '매화', '목련',
    '산들', '물빛', '달빛', '꽃길', '햇살', '여울', '강변', '언덕', '숲길', '광장',
    '중앙시장', '은행나무', '느티나무', '어울림', '참샘', '온누리', '들꽃', '송림', '청솔', '백합'
  ];
  let namePoolCursor = 0;

  function generateStationBaseName(zoneId) {
    const used = new Set(stations.map(s => s.baseName));
    for (let i = 0; i < STATION_NAME_POOL.length; i++) {
      const cand = STATION_NAME_POOL[(namePoolCursor + i) % STATION_NAME_POOL.length];
      if (!used.has(cand)) { namePoolCursor = (namePoolCursor + i + 1) % STATION_NAME_POOL.length; return cand; }
    }
    const z = zoneId ? getZone(zoneId) : null;
    return `${z ? z.name : '교차'}${stationSeq}`;
  }

  function getStationSuffix(station) {
    const stLines = station.lines.map(lid => transitLines.find(l => l.id === lid)).filter(Boolean);
    const hasSubway = stLines.some(l => l.modeKey === 'SUBWAY');
    const hasTrunk = stLines.some(l => l.modeKey === 'TRUNK');
    const hasVillage = stLines.some(l => l.modeKey === 'VILLAGE');
    if (hasSubway) return (hasTrunk || hasVillage) ? '역(환승정류장)' : '역';
    if (hasTrunk) return '버스정류장';
    return '마을버스정류장';
  }

  const getStationFullName = st => `${st.baseName}${getStationSuffix(st)}`;

  function getStationCoverageRadiusWorld(station) {
    let maxR = MODE_CONFIG.VILLAGE.coverageR;
    station.lines.forEach(lid => {
      const l = transitLines.find(x => x.id === lid);
      if (l && MODE_CONFIG[l.modeKey].coverageR > maxR) maxR = MODE_CONFIG[l.modeKey].coverageR;
    });
    return maxR;
  }

  function getStationPrimaryColor(station) {
    const l = transitLines.find(x => x.id === station.lines[0]);
    return l ? l.color : '#64748b';
  }

  const rawZoneDefs = [
    {
      id: 'RES1', name: '주거지', category: 'RESIDENTIAL', unlocked: true,
      trait: '구릉 주거벨트 (외곽 확산 성향)',
      rawPoly: [
        { wx: 95, wy: 155 }, { wx: 260, wy: 88 }, { wx: 475, wy: 120 },
        { wx: 545, wy: 245 }, { wx: 440, wy: 325 }, { wx: 350, wy: 295 },
        { wx: 285, wy: 405 }, { wx: 120, wy: 375 }
      ],
      dayFill: '#dcead7', dayStroke: '#92bd87', buildColor: '#568759',
      nightFill: '#203024', nightStroke: '#3b5942',
      level: 1, maxLevel: 5, basePop: 2400
    },
    {
      id: 'COM1', name: '상업지', category: 'COMMERCIAL', unlocked: true,
      trait: '도심 핵심 상권 (고밀화·복합화 성향)',
      rawPoly: [
        { wx: 655, wy: 355 }, { wx: 825, wy: 295 }, { wx: 965, wy: 380 },
        { wx: 995, wy: 530 }, { wx: 910, wy: 635 }, { wx: 750, wy: 590 },
        { wx: 690, wy: 510 }, { wx: 625, wy: 455 }
      ],
      dayFill: '#f7e8c8', dayStroke: '#dfbc75', buildColor: '#d49422',
      nightFill: '#362d1e', nightStroke: '#634f2e',
      level: 1, maxLevel: 6, basePop: 1400
    },
    {
      id: 'BIZ1', name: '업무지', category: 'BUSINESS', unlocked: false,
      trait: '강동 오피스 타운 (장거리 통근 집중)',
      rawPoly: [
        { wx: 1175, wy: 515 }, { wx: 1350, wy: 465 }, { wx: 1515, wy: 565 },
        { wx: 1480, wy: 785 }, { wx: 1310, wy: 845 }, { wx: 1170, wy: 740 },
        { wx: 1215, wy: 635 }
      ],
      dayFill: '#f5dcd8', dayStroke: '#de9f96', buildColor: '#c75242',
      nightFill: '#36211f', nightStroke: '#663833',
      level: 1, maxLevel: 6, basePop: 2800
    },
    {
      id: 'NEW1', name: '주거지 2', category: 'RESIDENTIAL', unlocked: false,
      trait: '남서 계획 신도시 (대규모 인구 유입)',
      rawPoly: [
        { wx: 105, wy: 585 }, { wx: 295, wy: 540 }, { wx: 495, wy: 615 },
        { wx: 545, wy: 785 }, { wx: 375, wy: 865 }, { wx: 255, wy: 780 },
        { wx: 120, wy: 820 }
      ],
      dayFill: '#dce6f2', dayStroke: '#9ab7de', buildColor: '#4875a6',
      nightFill: '#1e2836', nightStroke: '#374c66',
      level: 1, maxLevel: 6, basePop: 3400
    },
    {
      id: 'OUT1', name: '복합지', category: 'MIXED', unlocked: false,
      trait: '북동 테크노밸리 (직주근접 첨단단지)',
      rawPoly: [
        { wx: 1170, wy: 145 }, { wx: 1370, wy: 92 }, { wx: 1515, wy: 190 },
        { wx: 1465, wy: 365 }, { wx: 1295, wy: 390 }, { wx: 1235, wy: 300 },
        { wx: 1145, wy: 270 }
      ],
      dayFill: '#e7dff2', dayStroke: '#b9a2d9', buildColor: '#795ea1',
      nightFill: '#282133', nightStroke: '#4c3c63',
      level: 1, maxLevel: 5, basePop: 3000
    }
  ];

  function buildZoneSampleGrid(zone) {
    const b = getZoneBounds(zone), pts = [], steps = 14;
    for (let ix = 0; ix < steps; ix++) {
      for (let iy = 0; iy < steps; iy++) {
        const wx = b.minX + ((ix + 0.5) / steps) * (b.maxX - b.minX);
        const wy = b.minY + ((iy + 0.5) / steps) * (b.maxY - b.minY);
        if (pointInPolygon(wx, wy, zone.polygon)) pts.push({ wx, wy });
      }
    }
    if (!pts.length) pts.push({ wx: zone.wx, wy: zone.wy });
    zone.samplePoints = pts;
  }

  const zones = rawZoneDefs.map(def => {
    const flexPoly = createFlexibleZonePolygon(def.rawPoly, 44);
    const c = polygonCentroid(flexPoly);
    const safeC = pointInPolygon(c.wx, c.wy, flexPoly) ? c : def.rawPoly[0];
    const z = {
      ...def, polygon: flexPoly, wx: safeC.wx, wy: safeC.wy,
      expandCount: 0, samplePoints: [], coveredPct: 0, labelBox: { x: 0, y: 0, w: 0, h: 0 }
    };
    buildZoneSampleGrid(z);
    return z;
  });
  const getZone = id => zones.find(z => z.id === id);

  function evaluateZoneCircularCoverage(zone, extraGhost = null) {
    const activeStops = stations
      .filter(s => s.zoneId === zone.id && s.lines.some(lid => transitLines.find(l => l.id === lid)))
      .map(s => ({ id: s.id, wx: s.wx, wy: s.wy, rWorld: getStationCoverageRadiusWorld(s) }));
    if (extraGhost) activeStops.push({ id: extraGhost.id || 'GHOST', wx: extraGhost.wx, wy: extraGhost.wy, rWorld: extraGhost.rWorld });

    const counts = {};
    activeStops.forEach(s => counts[s.id] = 0);
    let coveredCount = 0;

    for (const pt of zone.samplePoints) {
      let bestId = null, bestNorm = Infinity;
      for (const st of activeStops) {
        const d = Math.hypot(pt.wx - st.wx, pt.wy - st.wy);
        if (d <= st.rWorld && d / st.rWorld < bestNorm) { bestNorm = d / st.rWorld; bestId = st.id; }
      }
      if (bestId !== null) { counts[bestId]++; coveredCount++; }
    }
    const total = Math.max(1, zone.samplePoints.length), stationShares = {};
    Object.keys(counts).forEach(id => stationShares[id] = counts[id] / total);
    return { coveredRatio: coveredCount / total, uncoveredRatio: Math.max(0, 1 - coveredCount / total), stationShares };
  }

  const arterialRoads = [
    { id: 'R_RES1_COM1', zA: 'RES1', zB: 'COM1', cap: 950, carVol: 600, speedRatio: 0.55 },
    { id: 'R_NEW1_COM1', zA: 'NEW1', zB: 'COM1', cap: 1200, carVol: 0, speedRatio: 1.0 },
    { id: 'R_COM1_BIZ1', zA: 'COM1', zB: 'BIZ1', cap: 1300, carVol: 0, speedRatio: 1.0, bridge: true },
    { id: 'R_RES1_OUT1', zA: 'RES1', zB: 'OUT1', cap: 1100, carVol: 0, speedRatio: 1.0, bridge: true },
    { id: 'R_OUT1_BIZ1', zA: 'OUT1', zB: 'BIZ1', cap: 1200, carVol: 0, speedRatio: 1.0 },
    { id: 'R_RES1_NEW1', zA: 'RES1', zB: 'NEW1', cap: 1000, carVol: 0, speedRatio: 1.0 }
  ];

  const carPool = Array.from({ length: 140 }, (_, i) => ({
    t: (i * 0.137) % 1, dir: i % 2 === 0 ? 1 : -1,
    laneOffset: i % 2 === 0 ? -3.4 : 3.4, baseSpd: 0.11 + (i % 5) * 0.012
  }));

  const walkParticles = Array.from({ length: 56 }, (_, i) => ({
    ang: (i * 2.39996) % (Math.PI * 2), t: (i * 0.17) % 1, spd: 0.24 + (i % 4) * 0.05
  }));

  let stations = [
    { id: 'ST_1', baseName: '솔밭', zoneId: 'RES1', wx: 295, wy: 215, lines: ['L1'], queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유' },
    { id: 'ST_2', baseName: '새빛', zoneId: 'COM1', wx: 815, wy: 460, lines: ['L1'], queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유' }
  ];
  namePoolCursor = 2;
  let stationSeq = 3, lineSeq = 2;

  let transitLines = [
    {
      id: 'L1', name: '마을 01', modeKey: 'VILLAGE', superMode: 'BUS',
      color: MODE_CONFIG.VILLAGE.palette[0],
      stationIds: ['ST_1', 'ST_2'], vehicleCount: 2,
      segTravelMin: {}, segLoad: {}, stopDwellSec: {}, vehicles: [],
      dailyRiders: 0, popularityPct: 100, peakLoad: 0.4, congestionLabel: '여유'
    }
  ];

  function createNewTransitLine(modeKey) {
    const cfg = MODE_CONFIG[modeKey];
    if (getRemainingAllowance(modeKey) <= 0) {
      const used = transitLines.filter(l => l.modeKey === modeKey).length;
      showToast(used >= MAX_LINES[modeKey]
        ? `${cfg.label} 최대 노선 수(${MAX_LINES[modeKey]}개)에 도달했습니다.`
        : `${cfg.label} 노선권이 부족합니다. 주간 정산에서 확보하세요.`);
      return;
    }
    if (getRemainingFleet(cfg.superMode) <= 0) {
      showToast(`잔여 ${cfg.superMode === 'SUBWAY' ? '전동차' : '버스'}가 없습니다! 기존 노선 차량을 줄여 여유 차량을 확보하세요.`);
      return;
    }
    const existing = transitLines.filter(l => l.modeKey === modeKey);
    const usedColors = new Set(existing.map(l => l.color));
    const color = cfg.palette.find(c => !usedColors.has(c)) || cfg.palette[existing.length % cfg.palette.length];
    const num = String(existing.length + 1).padStart(2, '0');
    const prefix = modeKey === 'VILLAGE' ? '마을' : modeKey === 'TRUNK' ? '간선' : '';

    const newLine = {
      id: `L${lineSeq++}`,
      name: modeKey === 'SUBWAY' ? `${existing.length + 1}호선` : `${prefix} ${num}`,
      modeKey, superMode: cfg.superMode, color,
      stationIds: [], vehicleCount: 1,
      segTravelMin: {}, segLoad: {}, stopDwellSec: {}, vehicles: [],
      dailyRiders: 0, popularityPct: 0, peakLoad: 0, congestionLabel: '미개통'
    };
    transitLines.push(newLine);
    selectedLineId = newLine.id;
    selectedStationId = null;
    audio.playPluck(4, 0.3);
    openLinePanel();
    syncUI();
    showToast(`[${newLine.name}] 개설! 권역이나 기존 정류장을 클릭해 연결하세요.`);
  }

  function deleteTransitLine(lineId) {
    if (transitLines.length <= 1) { showToast('최소 1개의 노선은 유지되어야 합니다.'); return; }
    const line = transitLines.find(l => l.id === lineId);
    if (!line) return;
    line.stationIds.forEach(stId => {
      const st = stations.find(s => s.id === stId);
      if (st) { st.lines = st.lines.filter(id => id !== lineId); cleanupOrphanStation(stId); }
    });
    transitLines = transitLines.filter(l => l.id !== lineId);
    if (selectedLineId === lineId) selectedLineId = null;
    audio.playCancel();
    openLinePanel();
    rebuildCohorts();
    recalculateAll();
    showToast(`[${line.name}] 삭제 완료 (노선권·차량·강 횡단권 반환)`);
  }

  function adjustLineVehicles(delta) {
    const line = transitLines.find(l => l.id === selectedLineId);
    if (!line) return;
    const next = line.vehicleCount + delta;
    if (next < 1) { showToast('운행 노선에는 최소 1대의 차량이 필요합니다.'); return; }
    if (next > MAX_VEHICLES_PER_LINE) { showToast(`노선당 최대 ${MAX_VEHICLES_PER_LINE}${line.superMode === 'SUBWAY' ? '편성' : '대'}까지 투입할 수 있습니다.`); return; }
    if (delta > 0 && line.stationIds.length >= 2 && getRemainingFleet(line.superMode) <= 0) {
      audio.playCancel();
      showToast(`여유 ${line.superMode === 'SUBWAY' ? '전동차' : '버스'}가 없습니다! 다른 노선에서 감차하거나 주간 정산을 기다리세요.`);
      return;
    }
    line.vehicleCount = next;
    audio.playPluck(delta > 0 ? 5 : 2, 0.22);
    recalculateAll();
  }

  const CATEGORY_WEIGHT = { RESIDENTIAL: 0.55, COMMERCIAL: 1.35, BUSINESS: 1.65, MIXED: 2.05 };
  let globalBusSpeedRatio = 0.62;
  let pendingTransfer = null;

  // =========================================================================
  // 5. 코호트, 통계, 클릭 연동 뉴스 티커, 시차 스코어링 (요금 요소 제거)
  // =========================================================================
  let cohorts = [], activeFlowGroups = [];
  let highlightedFlowId = null, pinnedFlowId = null, flowFilterLineId = null;
  let highlightedZoneId = null, highlightedZoneTimer = 0;

  function rebuildCohorts() {
    const next = [];
    zones.filter(z => z.unlocked).forEach(z => {
      const cov = evaluateZoneCircularCoverage(z);
      z.coveredPct = Math.round(cov.coveredRatio * 100);
      if (z.category !== 'RESIDENTIAL' && z.category !== 'MIXED') return;
      const totalPop = Math.round(z.basePop * (1 + (z.level - 1) * 0.28));
      Object.entries(cov.stationShares).forEach(([stId, share]) => {
        if (share <= 0.005) return;
        next.push({ id: `${z.id}_${stId}`, homeZoneId: z.id, homeStationId: stId, citizens: Math.round(totalPop * share), transitShare: 0.65, avgCommuteMin: 28, transitSat: 0.62, lifeSat: 0.58, reachableCount: 1 });
      });
      if (cov.uncoveredRatio > 0.02) {
        next.push({ id: `${z.id}_UNCOVERED`, homeZoneId: z.id, homeStationId: null, citizens: Math.round(totalPop * cov.uncoveredRatio), transitShare: 0, avgCommuteMin: 55, transitSat: 0.22, lifeSat: 0.34, reachableCount: 0 });
      }
    });
    cohorts = next;
  }

  let targetScore = { grandTotal: 2640, totalPop: 2400, transitScore: 1340, transitPct: 56, lifeScore: 1300, lifePct: 54 };
  let displayScore = { ...targetScore };
  let scoreDelayTimer = 0, scoreInitialized = false;
  const domScoreCache = { grand: -1, pop: -1, transit: -1, transitPct: -1, life: -1, lifePct: -1 };

  function updateScoreDisplay(dt) {
    if (scoreDelayTimer > 0) scoreDelayTimer = Math.max(0, scoreDelayTimer - dt);
    else {
      const f = Math.min(1, dt * 1.35);
      ['grandTotal', 'totalPop', 'transitScore', 'transitPct', 'lifeScore', 'lifePct'].forEach(k => {
        const diff = targetScore[k] - displayScore[k];
        displayScore[k] = Math.abs(diff) < 0.4 ? targetScore[k] : displayScore[k] + diff * f;
      });
    }
    const rGrand = Math.round(displayScore.grandTotal), rPop = Math.round(displayScore.totalPop);
    const rTr = Math.round(displayScore.transitScore), rTrP = Math.round(displayScore.transitPct);
    const rLf = Math.round(displayScore.lifeScore), rLfP = Math.round(displayScore.lifePct);

    if (rGrand !== domScoreCache.grand) { domScoreCache.grand = rGrand; document.getElementById('grandScoreVal').textContent = rGrand.toLocaleString(); }
    if (rPop !== domScoreCache.pop) { domScoreCache.pop = rPop; document.getElementById('popMetricVal').textContent = rPop.toLocaleString(); }
    if (rTr !== domScoreCache.transit) { domScoreCache.transit = rTr; document.getElementById('transitScoreVal').textContent = rTr.toLocaleString(); }
    if (rTrP !== domScoreCache.transitPct) { domScoreCache.transitPct = rTrP; document.getElementById('transitPctVal').textContent = `(${rTrP}%)`; }
    if (rLf !== domScoreCache.life) { domScoreCache.life = rLf; document.getElementById('lifeScoreVal').textContent = rLf.toLocaleString(); }
    if (rLfP !== domScoreCache.lifePct) { domScoreCache.lifePct = rLfP; document.getElementById('lifePctVal').textContent = `(${rLfP}%)`; }

    const grandEl = document.getElementById('grandScoreVal'), arrowEl = document.getElementById('trendArrow');
    const gap = targetScore.grandTotal - displayScore.grandTotal;
    if (scoreDelayTimer <= 0 && gap > 6) {
      grandEl.classList.add('rising'); grandEl.classList.remove('falling');
      arrowEl.textContent = '▲'; arrowEl.className = 'trend-arrow show-up';
    } else if (scoreDelayTimer <= 0 && gap < -6) {
      grandEl.classList.add('falling'); grandEl.classList.remove('rising');
      arrowEl.textContent = '▼'; arrowEl.className = 'trend-arrow show-down';
    } else {
      grandEl.classList.remove('rising', 'falling');
      arrowEl.textContent = ''; arrowEl.className = 'trend-arrow';
    }
  }

  // 클릭 연동 1줄 뉴스 티커
  let newsItems = [{ tag: '도시 뉴스', cls: '', targetType: 'LINE', targetId: 'L1', text: '첫 노선 [마을 01]이 개통되어 시민들이 출퇴근을 시작했습니다.' }];
  let currentNewsItem = newsItems[0], newsIdx = 0, newsTimer = 0;

  const newsBarEl = document.getElementById('newsTickerBar');
  newsBarEl.style.cursor = 'pointer';
  newsBarEl.title = '클릭하면 뉴스 속 노선·정류장·권역을 지도에서 바로 강조합니다';

  newsBarEl.addEventListener('click', () => {
    if (!currentNewsItem || !currentNewsItem.targetType) return;
    audio.playPluck(5, 0.24);
    if (currentNewsItem.targetType === 'LINE') {
      const line = transitLines.find(l => l.id === currentNewsItem.targetId);
      if (line) { selectedLineId = line.id; selectedStationId = null; openLinePanel(); syncUI(); showToast(`뉴스 대상 노선 [${line.name}] 강조 중`); }
    } else if (currentNewsItem.targetType === 'STATION') {
      const st = stations.find(s => s.id === currentNewsItem.targetId);
      if (st) { selectedStationId = st.id; selectedLineId = null; openStationPopup(); syncUI(); showToast(`뉴스 대상 정류장 [${getStationFullName(st)}] 확인`); }
    } else if (currentNewsItem.targetType === 'ZONE') {
      const z = getZone(currentNewsItem.targetId);
      if (z) { highlightedZoneId = z.id; highlightedZoneTimer = 3.2; showToast(`뉴스 대상 권역 [${z.name}] 강조 중`); }
    }
  });

  function renderNewsBanner(item) {
    currentNewsItem = item;
    const tagEl = document.getElementById('newsTickerTag'), txtEl = document.getElementById('newsTickerText');
    tagEl.textContent = item.tag;
    tagEl.className = 'news-tag' + (item.cls ? ` ${item.cls}` : '');
    newsBarEl.style.cursor = item.targetType ? 'pointer' : 'default';
    txtEl.style.opacity = '0.25';
    setTimeout(() => { txtEl.textContent = item.text + (item.targetType ? '  ▸' : ''); txtEl.style.opacity = '1'; }, 110);
  }

  function pushPriorityNews(tag, cls, text, targetType = null, targetId = null) {
    renderNewsBanner({ tag, cls, text, targetType, targetId });
    newsTimer = -3.0;
  }

  function rebuildNewsTickerPool() {
    const pool = [];
    transitLines.filter(l => l.stationIds.length >= 2 && l.peakLoad >= 1.05).forEach(l => {
      pool.push({ tag: '혼잡 경보', cls: 'alert', targetType: 'LINE', targetId: l.id, text: `[${l.name}] 노선에 승객이 몰려 출퇴근길이 극심한 혼잡을 빚고 있습니다. 차량 증차를 검토해 보세요.` });
    });
    const busySt = [...stations].sort((a, b) => b.queueLoad - a.queueLoad)[0];
    if (busySt && busySt.queueLoad >= 1000) {
      pool.push({ tag: '정류장 과밀', cls: 'warn', targetType: 'STATION', targetId: busySt.id, text: `[${getStationFullName(busySt)}]에 대기 인파가 몰려 환승과 승차가 지연되고 있습니다.` });
    }
    zones.filter(z => z.unlocked && (z.category === 'RESIDENTIAL' || z.category === 'MIXED') && z.coveredPct < 60).forEach(z => {
      pool.push({ tag: '교통 민원', cls: 'warn', targetType: 'ZONE', targetId: z.id, text: `${z.name} 외곽 주민들이 정류장이 멀어(커버리지 ${z.coveredPct}%) 자가용 출근을 택하고 있습니다.` });
    });
    if (globalBusSpeedRatio < 0.72) {
      const bus = transitLines.find(l => l.superMode === 'BUS' && l.stationIds.length >= 2);
      pool.push({ tag: '도로 정체', cls: 'alert', targetType: bus ? 'LINE' : null, targetId: bus ? bus.id : null, text: '자가용 증가로 간선도로가 정체되면서 시내버스 통행 속도가 크게 떨어졌습니다.' });
    } else if (globalBusSpeedRatio >= 0.98 && targetScore.transitPct >= 68) {
      pool.push({ tag: '교통 호평', cls: 'good', targetType: null, targetId: null, text: '대중교통 이용률이 높아 도로 정체가 해소되고 버스 운행이 매우 쾌적합니다.' });
    }
    const topLine = [...transitLines].sort((a, b) => b.dailyRiders - a.dailyRiders)[0];
    if (topLine && topLine.dailyRiders >= 400 && topLine.peakLoad < 1.05) {
      pool.push({ tag: '시민 호평', cls: 'good', targetType: 'LINE', targetId: topLine.id, text: `[${topLine.name}] 노선이 하루 ${topLine.dailyRiders.toLocaleString()}명의 발이 되며 호평받고 있습니다.` });
    }
    if (!pool.length) pool.push({ tag: '도시 소식', cls: '', targetType: null, targetId: null, text: `현재 도시 인구 ${targetScore.totalPop.toLocaleString()}명이 안정적으로 이동하고 있습니다.` });
    newsItems = pool;
  }

  function tickNewsTicker(dt) {
    newsTimer += dt;
    if (newsTimer >= 5.5) {
      newsTimer = 0;
      if (newsItems.length) { newsIdx = (newsIdx + 1) % newsItems.length; renderNewsBanner(newsItems[newsIdx]); }
    }
  }

  function calcSegmentMinutes(line, stA, stB, boardingCount, loadFactor, busRoadFactor) {
    const p = MODE_CONFIG[line.modeKey].physics;
    const dist = Math.hypot(stA.wx - stB.wx, stA.wy - stB.wy);
    const effectiveVMax = line.superMode === 'BUS' ? p.vMax * busRoadFactor : p.vMax;
    const cruiseMin = (dist / Math.max(25, effectiveVMax)) * 6.0;
    const shortRatio = Math.max(0, 1 - dist / p.dOpt);
    const accelLoss = p.tBase * (1 + p.gamma * shortRatio);
    const crowdMult = 1 + p.beta * Math.pow(Math.max(0, loadFactor - 0.85), 2);
    const dwellMin = p.t0 + (p.alpha / hubCapacityBonus) * boardingCount * crowdMult;
    return { totalMin: cruiseMin + accelLoss + dwellMin, dwellMin };
  }

  function findShortestTransitPath(startStationId, destZoneId, segTimesMap) {
    const startSt = stations.find(s => s.id === startStationId);
    if (!startSt || !startSt.lines.length) return null;
    const dist = {}, prev = {}, visited = new Set(), queue = [];

    startSt.lines.forEach(lid => {
      const l = transitLines.find(x => x.id === lid);
      if (!l || l.stationIds.length < 2) return;
      const key = `${startStationId}|${lid}`;
      const initTime = getEffectiveHeadway(l) * 0.5 + 3.0;
      dist[key] = { cost: initTime, minutes: initTime, transfers: 0, stopsTraversed: 0 };
      queue.push(key);
    });

    let bestGoalKey = null, bestGoalCost = Infinity;
    while (queue.length) {
      queue.sort((a, b) => dist[a].cost - dist[b].cost);
      const uKey = queue.shift();
      if (visited.has(uKey)) continue;
      visited.add(uKey);

      const [uStId, uLineId] = uKey.split('|');
      const uSt = stations.find(s => s.id === uStId), uLine = transitLines.find(l => l.id === uLineId);
      const uState = dist[uKey];
      if (!uSt || !uLine) continue;
      if (uSt.zoneId === destZoneId) { if (uState.cost < bestGoalCost) { bestGoalCost = uState.cost; bestGoalKey = uKey; } continue; }

      const idx = uLine.stationIds.indexOf(uStId), neighbors = [];
      if (idx > 0) neighbors.push(uLine.stationIds[idx - 1]);
      if (idx >= 0 && idx < uLine.stationIds.length - 1) neighbors.push(uLine.stationIds[idx + 1]);

      neighbors.forEach(vStId => {
        const segMin = segTimesMap[`${uLineId}_${uStId}_${vStId}`] || 5;
        const vKey = `${vStId}|${uLineId}`, nextCost = uState.cost + segMin;
        if (!dist[vKey] || nextCost < dist[vKey].cost) {
          dist[vKey] = { cost: nextCost, minutes: uState.minutes + segMin, transfers: uState.transfers, stopsTraversed: uState.stopsTraversed + 1 };
          prev[vKey] = { fromKey: uKey, type: 'RIDE', lineId: uLineId, fromSt: uStId, toSt: vStId };
          queue.push(vKey);
        }
      });

      if (uState.transfers < 2 && uSt.lines.length >= 2) {
        uSt.lines.forEach(nextLid => {
          if (nextLid === uLineId) return;
          const nextLine = transitLines.find(l => l.id === nextLid);
          if (!nextLine || nextLine.stationIds.length < 2) return;
          const waitMin = getEffectiveHeadway(nextLine) * 0.5 + (nextLine.superMode === uLine.superMode ? 2.0 : 3.0) / hubCapacityBonus;
          const nextCost = uState.cost + waitMin;
          const vKey = `${uStId}|${nextLid}`;
          if (!dist[vKey] || nextCost < dist[vKey].cost) {
            dist[vKey] = { cost: nextCost, minutes: uState.minutes + waitMin, transfers: uState.transfers + 1, stopsTraversed: uState.stopsTraversed };
            prev[vKey] = { fromKey: uKey, type: 'TRANSFER' };
            queue.push(vKey);
          }
        });
      }
    }

    if (!bestGoalKey) return null;
    const segments = [];
    let cur = bestGoalKey;
    while (prev[cur]) {
      const p = prev[cur];
      if (p.type === 'RIDE') segments.unshift({ lineId: p.lineId, fromSt: p.fromSt, toSt: p.toSt });
      cur = p.fromKey;
    }
    return { ...dist[bestGoalKey], segments };
  }

  function syncVehiclesForLines() {
    transitLines.forEach(l => {
      if (l.stationIds.length < 2) { l.vehicles = []; return; }
      const desiredCount = Math.max(1, l.vehicleCount);
      while (l.vehicles.length < desiredCount) {
        const idx = l.vehicles.length;
        l.vehicles.push({ segIdx: Math.min(l.stationIds.length - 2, idx % Math.max(1, l.stationIds.length - 1)), dir: idx % 2 === 0 ? 1 : -1, t: (idx * 0.27) % 1, dwellTimer: 0, px: 0, py: 0 });
      }
      if (l.vehicles.length > desiredCount) l.vehicles.length = desiredCount;
    });
  }

  function formatCongestionLabel(ratio) {
    if (ratio >= 1.25) return `과밀 (${Math.round(ratio * 100)}%)`;
    if (ratio >= 0.90) return `혼잡 (${Math.round(ratio * 100)}%)`;
    if (ratio >= 0.55) return `보통 (${Math.round(ratio * 100)}%)`;
    return `여유 (${Math.round(ratio * 100)}%)`;
  }

  function recalculateAll() {
    const unlockedZones = zones.filter(z => z.unlocked);
    const zoneAttr = {};
    unlockedZones.forEach(z => {
      const linesHere = new Set();
      stations.filter(s => s.zoneId === z.id).forEach(s => s.lines.forEach(lid => linesHere.add(lid)));
      zoneAttr[z.id] = (CATEGORY_WEIGHT[z.category] || 1.0) * Math.pow(z.level, 1.5) * (1 + 0.14 * Math.max(0, linesHere.size - 1));
    });

    let linkFlows = {}, stopBoardings = {}, segTimesMap = {}, flowAcc = {}, lineRiders = {}, stRiders = {};

    for (let pass = 0; pass < 2; pass++) {
      segTimesMap = {};
      transitLines.filter(l => l.stationIds.length >= 2).forEach(l => {
        const hourlyCap = MODE_CONFIG[l.modeKey].capPerVehicle * Math.max(1, l.vehicleCount);
        let peakL = 0;
        for (let i = 0; i < l.stationIds.length - 1; i++) {
          const sA = stations.find(s => s.id === l.stationIds[i]), sB = stations.find(s => s.id === l.stationIds[i + 1]);
          if (!sA || !sB) continue;

          const lfF = pass === 0 ? 0.6 : (linkFlows[`${l.id}_${sA.id}_${sB.id}`] || 0) / Math.max(350, hourlyCap);
          const resF = calcSegmentMinutes(l, sA, sB, stopBoardings[`${l.id}_${sA.id}`] || 0, lfF, globalBusSpeedRatio);
          segTimesMap[`${l.id}_${sA.id}_${sB.id}`] = resF.totalMin;
          l.segTravelMin[`${sA.id}_${sB.id}`] = resF.totalMin;
          l.segLoad[`${sA.id}_${sB.id}`] = lfF;

          const lfB = pass === 0 ? 0.6 : (linkFlows[`${l.id}_${sB.id}_${sA.id}`] || 0) / Math.max(350, hourlyCap);
          const resB = calcSegmentMinutes(l, sB, sA, stopBoardings[`${l.id}_${sB.id}`] || 0, lfB, globalBusSpeedRatio);
          segTimesMap[`${l.id}_${sB.id}_${sA.id}`] = resB.totalMin;
          l.segTravelMin[`${sB.id}_${sA.id}`] = resB.totalMin;
          l.segLoad[`${sB.id}_${sA.id}`] = lfB;

          peakL = Math.max(peakL, lfF, lfB);
          l.stopDwellSec[sA.id] = Math.min(2.4, 0.24 + resF.dwellMin * 0.3);
          l.stopDwellSec[sB.id] = Math.min(2.4, 0.24 + resB.dwellMin * 0.3);
        }
        l.peakLoad = peakL;
      });

      const nextLinkFlows = {}, nextStopBoardings = {};
      arterialRoads.forEach(r => r.carVol = 0);
      stations.forEach(s => s.queueLoad = 0);
      if (pass === 1) { flowAcc = {}; lineRiders = {}; stRiders = {}; }

      cohorts.forEach(c => {
        const homeZ = getZone(c.homeZoneId);
        const candidates = unlockedZones.filter(z => z.id !== c.homeZoneId).map(destZ => {
          const path = c.homeStationId ? findShortestTransitPath(c.homeStationId, destZ.id, segTimesMap) : null;
          return { destZ, path, utility: (zoneAttr[destZ.id] || 1) * Math.exp(-0.032 * (path ? path.cost : 85)) };
        });

        const totalUtil = candidates.reduce((s, x) => s + x.utility, 0) || 1;
        const reachableZones = candidates.filter(x => x.path !== null).length;
        let wMin = 0, wShare = 0, wTSat = 0, wLSat = 0;

        candidates.forEach(item => {
          const prob = item.utility / totalUtil, subFlow = c.citizens * prob;
          const idealMin = 10 + (Math.hypot(homeZ.wx - item.destZ.wx, homeZ.wy - item.destZ.wy) / 1200) * 34;
          let min = idealMin * 2.1, share = 0.0, tSat = 0.2, lSat = 0.3;

          if (item.path) {
            min = item.path.minutes;
            const delayRatio = min / Math.max(10, idealMin);
            const timePen = Math.max(0, delayRatio - 1.02) * 0.28;
            share = Math.max(0.24, Math.min(0.95, 0.88 - timePen));

            let pathMaxLoad = 0;
            const transitUsers = subFlow * share * (delayRatio <= 1.25 ? 1.15 : 1.0);
            const usedLines = new Set();

            item.path.segments.forEach((seg, sIdx) => {
              const sk = `${seg.lineId}_${seg.fromSt}_${seg.toSt}`;
              nextLinkFlows[sk] = (nextLinkFlows[sk] || 0) + transitUsers;
              usedLines.add(seg.lineId);

              if (sIdx === 0 || item.path.segments[sIdx - 1].lineId !== seg.lineId) {
                nextStopBoardings[`${seg.lineId}_${seg.fromSt}`] = (nextStopBoardings[`${seg.lineId}_${seg.fromSt}`] || 0) + transitUsers;
                const stObj = stations.find(s => s.id === seg.fromSt);
                if (stObj) stObj.queueLoad += transitUsers;
                if (pass === 1) stRiders[seg.fromSt] = (stRiders[seg.fromSt] || 0) + transitUsers;
              }
              if (pass === 1 && sIdx === item.path.segments.length - 1) stRiders[seg.toSt] = (stRiders[seg.toSt] || 0) + transitUsers;

              const lf = transitLines.find(l => l.id === seg.lineId)?.segLoad[`${seg.fromSt}_${seg.toSt}`] || 0.6;
              if (lf > pathMaxLoad) pathMaxLoad = lf;
            });

            if (pass === 1) usedLines.forEach(lid => lineRiders[lid] = (lineRiders[lid] || 0) + transitUsers);

            const crowdPen = Math.min(0.32, Math.max(0, pathMaxLoad - 1.05) * 0.24);
            const effSat = Math.max(0.32, Math.min(1.0, 1.0 - Math.max(0, delayRatio - 0.95) * 0.34));
            tSat = Math.max(0.22, Math.min(1.0, effSat - crowdPen));
            const leisureBonus = (delayRatio <= 1.25 && share >= 0.55) ? 0.18 : (delayRatio <= 1.55 ? 0.06 : -0.05);
            lSat = Math.max(0.25, Math.min(1.0, 0.56 + leisureBonus + (item.destZ.level - 1) * 0.04));

            if (pass === 1 && transitUsers >= 25) {
              const lineSeq = [];
              item.path.segments.forEach(seg => { if (lineSeq[lineSeq.length - 1] !== seg.lineId) lineSeq.push(seg.lineId); });
              const gKey = `${c.homeZoneId}_${item.destZ.id}_${lineSeq.join('>')}`;
              if (!flowAcc[gKey]) flowAcc[gKey] = { id: gKey, type: 'TRANSIT', fromZoneId: c.homeZoneId, toZoneId: item.destZ.id, lineSeq, riders: 0, minW: 0, satW: 0, segments: item.path.segments };
              flowAcc[gKey].riders += transitUsers;
              flowAcc[gKey].minW += min * transitUsers;
              flowAcc[gKey].satW += tSat * transitUsers;
            }
          }

          const carUsers = subFlow * (1 - share);
          const road = arterialRoads.find(r => (r.zA === c.homeZoneId && r.zB === item.destZ.id) || (r.zB === c.homeZoneId && r.zA === item.destZ.id)) || arterialRoads[0];
          road.carVol += carUsers;

          if (pass === 1 && carUsers >= 60) {
            const cKey = `CAR_${c.homeZoneId}_${item.destZ.id}_${c.homeStationId ? 'OPT' : 'OUT'}`;
            if (!flowAcc[cKey]) flowAcc[cKey] = { id: cKey, type: 'CAR', fromZoneId: c.homeZoneId, toZoneId: item.destZ.id, lineSeq: [], reason: c.homeStationId ? '이동시간·혼잡 이탈' : '동심원 커버리지 밖', riders: 0, minW: 0, satW: 0 };
            flowAcc[cKey].riders += carUsers;
            flowAcc[cKey].minW += (idealMin * 1.65) * carUsers;
            flowAcc[cKey].satW += 0.25 * carUsers;
          }
          wMin += min * prob; wShare += share * prob; wTSat += tSat * prob; wLSat += lSat * prob;
        });

        c.reachableCount = reachableZones;
        c.avgCommuteMin = Math.round(wMin);
        c.transitShare = wShare;
        c.transitSat = Math.min(1.0, wTSat + Math.max(0, reachableZones - 1) * 0.04);
        c.lifeSat = Math.min(1.0, wLSat + Math.max(0, reachableZones - 1) * 0.09);
      });

      let avgRoadSpd = 0, activeRoadCnt = 0;
      arterialRoads.forEach(r => {
        if (getZone(r.zA).unlocked && getZone(r.zB).unlocked) {
          r.speedRatio = Math.max(0.32, Math.min(1.22, 1.22 / (1 + 1.45 * Math.pow(r.carVol / r.cap, 2))));
          avgRoadSpd += r.speedRatio; activeRoadCnt++;
        } else r.speedRatio = 1.0;
      });
      const targetSpd = activeRoadCnt ? avgRoadSpd / activeRoadCnt : 1.0;
      globalBusSpeedRatio = pass === 0 ? globalBusSpeedRatio * 0.35 + targetSpd * 0.65 : targetSpd;
      linkFlows = nextLinkFlows; stopBoardings = nextStopBoardings;
    }

    const totalLineRiders = Object.values(lineRiders).reduce((a, b) => a + b, 0) || 1;
    transitLines.forEach(l => {
      l.dailyRiders = Math.round(lineRiders[l.id] || 0);
      l.popularityPct = l.stationIds.length < 2 ? 0 : Math.min(100, Math.round((l.dailyRiders / totalLineRiders) * 100));
      l.congestionLabel = l.stationIds.length < 2 ? '미개통' : formatCongestionLabel(l.peakLoad);
    });

    const maxStRiders = Math.max(1, ...Object.values(stRiders));
    stations.forEach(st => {
      st.dailyRiders = Math.round(stRiders[st.id] || 0);
      const pr = st.dailyRiders / maxStRiders;
      st.popularityLabel = st.dailyRiders < 50 ? '한산' : pr >= 0.78 ? '최고 인기' : pr >= 0.45 ? '인기 높음' : '보통';
      const capSum = st.lines.reduce((acc, lid) => {
        const l = transitLines.find(x => x.id === lid);
        return acc + (l ? MODE_CONFIG[l.modeKey].capPerVehicle * Math.max(1, l.vehicleCount) : 0);
      }, 0);
      st.congestionLabel = formatCongestionLabel(st.queueLoad / Math.max(400, capSum * 0.55 * hubCapacityBonus));
    });

    activeFlowGroups = Object.values(flowAcc)
      .map(g => ({ ...g, riders: Math.round(g.riders), avgMin: Math.round(g.minW / Math.max(1, g.riders)), avgSat: Math.round((g.satW / Math.max(1, g.riders)) * 100) }))
      .sort((a, b) => (a.type !== b.type ? (a.type === 'TRANSIT' ? -1 : 1) : b.riders - a.riders));
    if (pinnedFlowId && !activeFlowGroups.some(g => g.id === pinnedFlowId)) { pinnedFlowId = null; highlightedFlowId = null; }

    const totalPop = cohorts.reduce((s, c) => s + c.citizens, 0);
    const rawTr = cohorts.reduce((s, c) => s + c.citizens * c.transitSat, 0);
    const rawLf = cohorts.reduce((s, c) => s + c.citizens * c.lifeSat, 0);
    const avgReach = cohorts.reduce((s, c) => s + c.reachableCount * c.citizens, 0) / Math.max(1, totalPop);
    const synergy = 1 + Math.max(0, avgReach - 1) * 0.16;

    const transitScore = Math.round(rawTr * synergy), lifeScore = Math.round(rawLf * synergy);
    const nextTarget = {
      grandTotal: transitScore + lifeScore, totalPop, transitScore,
      transitPct: Math.round((rawTr / Math.max(1, totalPop)) * 100),
      lifeScore, lifePct: Math.round((rawLf / Math.max(1, totalPop)) * 100)
    };
    if (!scoreInitialized) { targetScore = { ...nextTarget }; displayScore = { ...nextTarget }; scoreInitialized = true; }
    else {
      if (Math.abs(nextTarget.grandTotal - targetScore.grandTotal) >= 3 || nextTarget.totalPop !== targetScore.totalPop) scoreDelayTimer = 0.6;
      targetScore = nextTarget;
    }

    rebuildNewsTickerPool();
    syncVehiclesForLines();
    syncUI();
  }

  // =========================================================================
  // 6. 주간 자동 도시 변동 + 타이트한 전략 자원 보상
  // =========================================================================
  let weekNum = 1, dayIdx = 0, dayProgress = 0, isPausedForWeekly = false;

  function grantLineIfUnderCap(modeKey) {
    if (lineAllowance[modeKey] < MAX_LINES[modeKey]) { lineAllowance[modeKey]++; return true; }
    return false;
  }

  function triggerWeeklyReport() {
    isPausedForWeekly = true;
    audio.playWeekly();

    const avgSat = (targetScore.transitPct + targetScore.lifePct) / 2;
    const logs = [], unlocked = zones.filter(z => z.unlocked), locked = zones.filter(z => !z.unlocked);

    if (avgSat < 44) {
      const tz = unlocked.find(z => z.level > 1) || unlocked[0];
      if (tz.level > 1) tz.level--;
      tz.basePop = Math.max(1000, Math.round(tz.basePop * 0.9));
      const msg = `교통 불편과 만족도 하락(${Math.round(avgSat)}%)으로 [${tz.name}]의 활력이 위축되었습니다.`;
      logs.push({ cls: '', text: msg }); pushPriorityNews('도시 위축', 'alert', msg, 'ZONE', tz.id);
    } else {
      const com = getZone('COM1');
      if (weekNum === 3 && locked.length && avgSat >= 55) {
        const nz = locked[0]; nz.unlocked = true;
        const msg = `시 광역개발 정책으로 강 동남쪽에 [${nz.name}](${nz.trait})가 새롭게 개발되었습니다.`;
        logs.push({ cls: '', text: msg }); pushPriorityNews('신도시 개발', 'good', msg, 'ZONE', nz.id);
      } else if (weekNum === 4 && com.category === 'COMMERCIAL' && avgSat >= 54) {
        com.category = 'MIXED'; if (com.name === '상업지') com.name = '복합 상업지';
        if (com.level < com.maxLevel) com.level++;
        const msg = `유동인구 급증으로 [${com.name}]가 업무·문화 결합 복합권역(Lv.${com.level})으로 전환되었습니다.`;
        logs.push({ cls: '', text: msg }); pushPriorityNews('복합화', 'good', msg, 'ZONE', com.id);
      } else if (weekNum >= 5 && locked.length && Math.random() < 0.45 && avgSat >= 56) {
        const nz = locked[0]; nz.unlocked = true;
        const msg = `주변 지가 상승과 인구 유입으로 외곽에 [${nz.name}](${nz.trait}) 구역이 자연 발생했습니다.`;
        logs.push({ cls: '', text: msg }); pushPriorityNews('신규 구역', 'good', msg, 'ZONE', nz.id);
      } else {
        const expCands = unlocked.filter(z => z.expandCount < 2);
        if (expCands.length && Math.random() < 0.48) {
          const tz = expCands[Math.floor(Math.random() * expCands.length)];
          if (autoExpandZoneOrganically(tz)) {
            const msg = `생활 인프라 확충으로 [${tz.name}]의 면적이 자연 확장되어 거주 인구가 늘었습니다.`;
            logs.push({ cls: '', text: msg }); pushPriorityNews('권역 확장', 'good', msg, 'ZONE', tz.id);
          } else {
            if (tz.level < tz.maxLevel) tz.level++;
            const msg = `높은 접근성으로 [${tz.name}]가 고밀도 구역(Lv.${tz.level})으로 재개발되었습니다.`;
            logs.push({ cls: '', text: msg }); pushPriorityNews('고밀화', 'good', msg, 'ZONE', tz.id);
          }
        } else {
          const low = unlocked.filter(z => z.level < z.maxLevel);
          const tz = low[Math.floor(Math.random() * low.length)] || unlocked[0];
          if (tz.level < tz.maxLevel) tz.level++; else tz.basePop = Math.round(tz.basePop * 1.12);
          const msg = `역세권 정비사업이 탄력을 받으며 [${tz.name}]가 고밀화(Lv.${tz.level})되었습니다.`;
          logs.push({ cls: '', text: msg }); pushPriorityNews('고밀화', 'good', msg, 'ZONE', tz.id);
        }
      }
    }

    let grantedText = '';
    if (weekNum === 1) { grantLineIfUnderCap('VILLAGE'); fleetAllowance.BUS += 2; grantedText = '🚌 교통 예산 승인: [마을버스 노선 +1] & [버스 차량 +2대]'; }
    else if (weekNum === 2) { fleetAllowance.BUS += 2; riverCrossingsAllowed += 1; grantedText = '🌉 도로·차량 확충: [버스 차량 +2대] & [강 횡단 통행권 +1]'; }
    else if (weekNum === 3) { grantLineIfUnderCap('SUBWAY'); fleetAllowance.SUBWAY += 2; riverCrossingsAllowed += 1; grantedText = '🚇 광역철도 착공: [지하철 노선 +1] · [전동차 +2편성] · [강 횡단 +1]'; }
    else if (weekNum === 5 && grantLineIfUnderCap('TRUNK')) { fleetAllowance.BUS += 2; grantedText = '🚍 간선망 확대: [간선버스 노선 +1] & [버스 차량 +2대]'; }
    else if (weekNum === 6 && grantLineIfUnderCap('VILLAGE')) { fleetAllowance.BUS += 2; grantedText = '🚌 지선망 확대: [마을버스 노선 +1] & [버스 차량 +2대]'; }
    else if (weekNum === 8 && grantLineIfUnderCap('SUBWAY')) { fleetAllowance.SUBWAY += 2; riverCrossingsAllowed += 1; grantedText = '🚇 2기 지하철 승인: [지하철 노선 +1] · [전동차 +2편성] · [강 횡단 +1]'; }
    else if (weekNum === 11 && grantLineIfUnderCap('SUBWAY')) { fleetAllowance.SUBWAY += 2; grantedText = '🚇 3기 지하철 승인: [지하철 노선 +1] & [전동차 +2편성]'; }
    else {
      const c = weekNum % 3;
      if (c === 0) { fleetAllowance.SUBWAY += 2; riverCrossingsAllowed += 1; grantedText = '🚇 수송력 증강: [전동차 +2편성] & [강 횡단 통행권 +1]'; }
      else if (c === 1) { fleetAllowance.BUS += 2; hubCapacityBonus = Math.min(1.6, +(hubCapacityBonus + 0.1).toFixed(2)); grantedText = '🔄 환승 인프라 개선: [버스 차량 +2대] & [환승역 효율 +10%]'; }
      else { fleetAllowance.BUS += 2; fleetAllowance.SUBWAY += 1; grantedText = '🚍 통합 증차 지원: [버스 차량 +2대] & [전동차 +1편성]'; }
    }
    logs.push({ cls: 'grant', text: grantedText });

    const hasRareDilemma = weekNum >= 4 && (weekNum - 4) % 3 === 0;
    document.getElementById('weeklyModalBadge').textContent = hasRareDilemma ? '특별 도시정책 심의' : '주간 자동 도시 리포트';
    document.getElementById('weeklyModalTitle').textContent = `${weekNum}주차 도시 변화 보고`;
    document.getElementById('weeklyModalSubtitle').textContent = hasRareDilemma
      ? '시의회 특별 안건이 상정되었습니다. 한정된 예산의 투자 방향을 선택하세요.'
      : `현재 평균 만족도 ${Math.round(avgSat)}%를 반영해 도시가 변화했습니다.`;
    document.getElementById('weeklyEventLog').innerHTML = logs.map(i => `<div class="event-log-item ${i.cls}">${i.text}</div>`).join('');

    const choicesEl = document.getElementById('weeklyChoiceCards'), confirmBtn = document.getElementById('btnWeeklyConfirm');
    if (hasRareDilemma) {
      choicesEl.style.display = 'grid'; confirmBtn.style.display = 'none';
      const nextLocked = zones.find(z => !z.unlocked);
      const dilemmas = [
        {
          title: nextLocked ? `신도시 조기 착공 ([${nextLocked.name}])` : '광역 교량·버스 집중 투자',
          desc: nextLocked ? `[${nextLocked.name}]을(를) 즉시 개방하고 강 횡단 통행권 +1, 버스 차량 +2대를 확보합니다.` : '강 횡단 통행권 +1과 버스 차량 +3대를 확보합니다.',
          apply: () => { if (nextLocked) { nextLocked.unlocked = true; fleetAllowance.BUS += 2; } else fleetAllowance.BUS += 3; riverCrossingsAllowed += 1; showToast('광역 교량·버스 투자 정책 적용!'); }
        },
        {
          title: '도심 고밀화 & 철도·환승 집중 투자',
          desc: '활성 권역 밀도를 높이고(Lv.+1), 전동차 +2편성과 환승역 처리효율 +15%를 확보합니다.',
          apply: () => { zones.filter(z => z.unlocked).forEach(z => { if (z.level < z.maxLevel) z.level++; }); fleetAllowance.SUBWAY += 2; hubCapacityBonus = Math.min(1.8, +(hubCapacityBonus + 0.15).toFixed(2)); showToast('도심 고밀화 및 철도·환승 투자 완료!'); }
        }
      ];
      choicesEl.innerHTML = '';
      dilemmas.forEach(d => {
        const btn = document.createElement('button');
        btn.className = 'choice-card';
        btn.innerHTML = `<div class="choice-card-title">${d.title}</div><div class="choice-card-desc">${d.desc}</div>`;
        btn.onclick = () => { audio.playWeekly(); d.apply(); closeWeeklyModal(); };
        choicesEl.appendChild(btn);
      });
    } else {
      choicesEl.style.display = 'none'; confirmBtn.style.display = 'block';
    }

    document.getElementById('weeklyModal').classList.add('open');
    rebuildCohorts(); recalculateAll();
  }

  function closeWeeklyModal() {
    weekNum++; isPausedForWeekly = false;
    document.getElementById('weeklyModal').classList.remove('open');
    rebuildCohorts(); recalculateAll();
  }
  document.getElementById('btnWeeklyConfirm').onclick = () => { audio.playTick(); closeWeeklyModal(); };

  // =========================================================================
  // 7. 공용 다색 버스 도로(Corridor Bundling) 좌표 계산 & 조랭이떡 환승역
  // =========================================================================
  // 같은 (stA, stB) 구간을 지나는 버스 노선들을 하나의 넓은 도로(다색 차선)로 묶고,
  // 지하철과 겹칠 경우 서로 가리지 않도록 살짝 분리해 정확한 차선 오프셋을 반환
  function getCorridorLayout(stAId, stBId, excludeDrag = null) {
    const id1 = stAId < stBId ? stAId : stBId;
    const id2 = stAId < stBId ? stBId : stAId;
    const key = `${id1}_${id2}`;

    const busLines = [];
    const subLines = [];

    transitLines.filter(l => l.stationIds.length >= 2).forEach(l => {
      for (let i = 0; i < l.stationIds.length - 1; i++) {
        if (excludeDrag && excludeDrag.lineId === l.id && excludeDrag.segIdx === i) continue;
        const a = l.stationIds[i], b = l.stationIds[i + 1];
        if ((a < b ? `${a}_${b}` : `${b}_${a}`) === key) {
          if (l.superMode === 'BUS') busLines.push(l);
          else subLines.push(l);
          break;
        }
      }
    });

    const hasBoth = busLines.length > 0 && subLines.length > 0;
    const laneGap = 1.6;
    const busLaneWidths = busLines.map(l => MODE_CONFIG[l.modeKey].laneW);
    const totalBusInnerW = busLaneWidths.reduce((s, w) => s + w, 0) + Math.max(0, busLines.length - 1) * laneGap;
    const totalSubSpan = Math.max(0, subLines.length - 1) * 12.5 + (subLines.length ? 12 : 0);

    const busCenterOff = hasBoth ? -(totalSubSpan * 0.45 + totalBusInnerW * 0.45 + 4) : 0;
    const subCenterOff = hasBoth ? (totalBusInnerW * 0.45 + totalSubSpan * 0.45 + 4) : 0;

    const offsets = {};
    const busDividers = [];
    let cur = busCenterOff - totalBusInnerW / 2;
    busLines.forEach((l, idx) => {
      const w = busLaneWidths[idx];
      offsets[l.id] = { off: cur + w / 2, w };
      cur += w;
      if (idx < busLines.length - 1) {
        busDividers.push(cur + laneGap / 2);
        cur += laneGap;
      }
    });

    subLines.forEach((l, idx) => {
      offsets[l.id] = { off: subCenterOff + (idx - (subLines.length - 1) / 2) * 12.5, w: MODE_CONFIG.SUBWAY.laneW };
    });

    return { id1, id2, busLines, subLines, totalBusInnerW, busCenterOff, busDividers, offsets };
  }

  function getLineSegmentPx(lineId, stA, stB, excludeDrag = null) {
    const rev = stA.id > stB.id;
    const s1 = rev ? stB : stA;
    const s2 = rev ? stA : stB;
    const p1 = toPx(s1.wx, s1.wy), p2 = toPx(s2.wx, s2.wy);
    const layout = getCorridorLayout(s1.id, s2.id, excludeDrag);
    const off = layout.offsets[lineId]?.off || 0;

    let ax = p1.x, ay = p1.y, bx = p2.x, by = p2.y;
    if (off !== 0) {
      const dx = p2.x - p1.x, dy = p2.y - p1.y, len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      ax += nx * off; ay += ny * off; bx += nx * off; by += ny * off;
    }
    return rev ? { ax: bx, ay: by, bx: ax, by: ay } : { ax, ay, bx, by };
  }

  function getJoraengyiLobeCenters(cx, cy, count) {
    const spacing = 12.2;
    if (count <= 1) return [{ x: cx, y: cy }];
    if (count <= 3) return Array.from({ length: count }, (_, i) => ({ x: cx, y: cy + (i - (count - 1) / 2) * spacing }));
    const cols = 2, rows = Math.ceil(count / cols);
    return Array.from({ length: count }, (_, i) => ({ x: cx + ((i % cols) - 0.5) * spacing, y: cy + (Math.floor(i / cols) - (rows - 1) / 2) * spacing }));
  }

  function drawJoraengyiHub(cx, cy, colors, alpha = 1.0) {
    const lobes = getJoraengyiLobeCenters(cx, cy, colors.length);
    ctx.save(); ctx.globalAlpha = alpha;
    ctx.fillStyle = '#181c24'; lobes.forEach(p => { ctx.beginPath(); ctx.arc(p.x, p.y, 9.4, 0, Math.PI * 2); ctx.fill(); });
    ctx.fillStyle = '#ffffff'; lobes.forEach(p => { ctx.beginPath(); ctx.arc(p.x, p.y, 7.0, 0, Math.PI * 2); ctx.fill(); });
    lobes.forEach((p, idx) => { ctx.beginPath(); ctx.arc(p.x, p.y, 4.4, 0, Math.PI * 2); ctx.fillStyle = colors[idx] || '#64748b'; ctx.fill(); });
    ctx.restore();
  }

  // =========================================================================
  // 8. 인터랙션 (역 이동, 노선 중간 드래그 환승역 생성, 권역명·역명 수정)
  // =========================================================================
  let selectedLineId = null, selectedStationId = null, simSpeed = 1, flowPanelOpen = false, renamingZoneId = null;

  const hoverPreview = { active: false, zoneId: null, wx: 0, wy: 0, snapStation: null, snapOtherSegment: null, hoverLineId: null, hoverSegIdx: -1, hoverZoneTitleId: null, hoverStationId: null };
  const pointerState = { down: false, startX: 0, startY: 0, currX: 0, currY: 0, moved: false, mode: null, lineId: null, segIdx: -1, stationId: null, origWx: 0, origWy: 0, origZoneId: null, origPanX: 0, origPanY: 0 };
  let lastSegClick = { lineId: null, segIdx: -1, time: 0, x: 0, y: 0 };

  function getZoneAtPx(px, py) {
    const w = toWorld(px, py);
    return zones.find(z => z.unlocked && pointInPolygon(w.wx, w.wy, z.polygon)) || null;
  }
  function findZoneTitleAtPx(px, py) {
    return zones.find(z => z.unlocked && px >= z.labelBox.x && px <= z.labelBox.x + z.labelBox.w && py >= z.labelBox.y && py <= z.labelBox.y + z.labelBox.h) || null;
  }
  function findStationAt(px, py, radius = 23) {
    let best = null, minD = radius;
    stations.forEach(st => {
      const sp = toPx(st.wx, st.wy);
      getJoraengyiLobeCenters(sp.x, sp.y, st.lines.length).forEach(l => {
        const d = Math.hypot(px - l.x, py - l.y);
        if (d < minD) { minD = d; best = st; }
      });
    });
    return best;
  }
  function findVehicleAt(px, py, radius = 16) {
    for (const l of transitLines.filter(x => x.stationIds.length >= 2)) {
      for (const v of l.vehicles) if (Math.hypot(px - v.px, py - v.py) <= radius) return { line: l, vehicle: v };
    }
    return null;
  }
  function findSegmentAt(px, py, threshold = 13, excludeLineId = null) {
    const candidates = transitLines.filter(l => l.stationIds.length >= 2 && l.id !== excludeLineId);
    const ordered = (selectedLineId && selectedLineId !== excludeLineId)
      ? [candidates.find(l => l.id === selectedLineId), ...candidates.filter(l => l.id !== selectedLineId)].filter(Boolean)
      : candidates;
    let bestHit = null;
    for (const line of ordered) {
      for (let i = 0; i < line.stationIds.length - 1; i++) {
        const stA = stations.find(s => s.id === line.stationIds[i]), stB = stations.find(s => s.id === line.stationIds[i + 1]);
        if (!stA || !stB) continue;
        const pts = getLineSegmentPx(line.id, stA, stB);
        if (Math.hypot(px - pts.ax, py - pts.ay) <= 20 || Math.hypot(px - pts.bx, py - pts.by) <= 20) continue;
        const res = distToSegment(px, py, pts.ax, pts.ay, pts.bx, pts.by);
        if (res.dist <= threshold && res.t > 0.05 && res.t < 0.95 && (!bestHit || (line.id === selectedLineId && bestHit.lineId !== selectedLineId) || res.dist < bestHit.dist)) {
          bestHit = { lineId: line.id, segIdx: i, dist: res.dist, projX: res.projX, projY: res.projY };
        }
      }
      if (bestHit && bestHit.lineId === selectedLineId) break;
    }
    return bestHit;
  }

  function cleanupOrphanStation(stId) {
    const st = stations.find(s => s.id === stId);
    if (st && !st.lines.length) {
      stations = stations.filter(s => s.id !== stId);
      if (selectedStationId === stId) { selectedStationId = null; openStationPopup(); }
    }
  }

  function validateRiverConstraint(line, newWx, insertIndex = null) {
    if (!line.stationIds.length) return { ok: true };
    if (line.modeKey === 'VILLAGE') {
      const firstSt = stations.find(s => s.id === line.stationIds[0]);
      if (firstSt && ((firstSt.wx < RIVER_X) !== (newWx < RIVER_X))) {
        return { ok: false, msg: '마을버스는 강을 건널 수 없습니다. 간선버스나 지하철과 환승해 연결하세요.' };
      }
      return { ok: true };
    }
    const oldCross = countLineRiverCrossings(line.stationIds);
    const mockIds = [...line.stationIds], tempId = '__T__';
    let idx = insertIndex;
    if (idx === null) {
      if (mockIds.length < 2) idx = mockIds.length;
      else {
        const f = stations.find(s => s.id === mockIds[0]), l = stations.find(s => s.id === mockIds[mockIds.length - 1]);
        idx = (f && l && Math.abs(newWx - f.wx) < Math.abs(newWx - l.wx)) ? 0 : mockIds.length;
      }
    }
    mockIds.splice(idx, 0, tempId);
    let newCross = 0;
    for (let i = 0; i < mockIds.length - 1; i++) {
      const aWx = mockIds[i] === tempId ? newWx : stations.find(s => s.id === mockIds[i])?.wx;
      const bWx = mockIds[i + 1] === tempId ? newWx : stations.find(s => s.id === mockIds[i + 1])?.wx;
      if (aWx !== undefined && bWx !== undefined && ((aWx < RIVER_X) !== (bWx < RIVER_X))) newCross++;
    }
    if (newCross - oldCross > getRemainingRiverCrossings()) {
      return { ok: false, msg: '강 횡단 통행권(교량·터널)이 부족합니다! 기존 도강 노선과 환승하거나 주간 정산을 기다리세요.' };
    }
    return { ok: true };
  }

  function ensureFleetAvailableForOpeningLine(line) {
    if (line.stationIds.length >= 2) return true;
    const avail = getRemainingFleet(line.superMode, line.id);
    if (avail <= 0) {
      audio.playCancel();
      showToast(`잔여 ${line.superMode === 'SUBWAY' ? '전동차' : '버스'}가 없습니다! 다른 노선 차량을 줄여 확보하세요.`);
      return false;
    }
    if (line.vehicleCount > avail) line.vehicleCount = avail;
    return true;
  }

  function insertStationIdIntoLine(line, stId, insertIndex = null) {
    if (line.stationIds.includes(stId)) return;
    if (insertIndex !== null) line.stationIds.splice(insertIndex, 0, stId);
    else if (line.stationIds.length < 2) line.stationIds.push(stId);
    else {
      const st = stations.find(s => s.id === stId);
      const f = stations.find(s => s.id === line.stationIds[0]), l = stations.find(s => s.id === line.stationIds[line.stationIds.length - 1]);
      if (f && l && Math.hypot(st.wx - f.wx, st.wy - f.wy) < Math.hypot(st.wx - l.wx, st.wy - l.wy)) line.stationIds.unshift(stId);
      else line.stationIds.push(stId);
    }
  }

  function createMidSegmentTransferStation(lineA, insertIdxA, otherSegHit) {
    const lineB = transitLines.find(l => l.id === otherSegHit.lineId);
    if (!lineB) return false;
    const wPt = toWorld(otherSegHit.projX, otherSegHit.projY);
    if (lineA.stationIds.length === 1 && !ensureFleetAvailableForOpeningLine(lineA)) return false;
    const rc = validateRiverConstraint(lineA, wPt.wx, insertIdxA);
    if (!rc.ok) { audio.playCancel(); showToast(rc.msg); return false; }

    const z = getZoneAtPx(otherSegHit.projX, otherSegHit.projY);
    const newSt = { id: `ST_${stationSeq++}`, baseName: generateStationBaseName(z ? z.id : null), zoneId: z ? z.id : null, wx: wPt.wx, wy: wPt.wy, lines: [lineB.id, lineA.id], queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유' };
    stations.push(newSt);
    insertStationIdIntoLine(lineB, newSt.id, otherSegHit.segIdx + 1);
    insertStationIdIntoLine(lineA, newSt.id, insertIdxA);

    if (lineA.superMode === lineB.superMode) {
      audio.playAutoMerge();
      showToast(`[${getStationFullName(newSt)}] 환승역 신설! (${lineA.name} ↔ ${lineB.name})`);
    } else {
      pendingTransfer = { type: 'CROSS_MID_SEG', station: newSt, lineA, lineB };
      document.getElementById('transferQuestion').textContent = `[${lineB.name}] 노선과의 교차 지점에 [${getStationFullName(newSt)}]을(를) 신설하시겠습니까?`;
      document.getElementById('transferModal').classList.add('open');
      audio.playTransferPrompt();
    }
    rebuildCohorts(); recalculateAll();
    return true;
  }

  function placeStationOnLine(line, px, py, insertIndex = null) {
    const snapSt = findStationAt(px, py, 26);
    if (snapSt) {
      if (snapSt.lines.includes(line.id)) { audio.playTick(); showToast(`[${getStationFullName(snapSt)}]은 이미 [${line.name}] 노선이 정차 중입니다.`); return false; }
      if (line.stationIds.length === 1 && !ensureFleetAvailableForOpeningLine(line)) return false;
      const rc = validateRiverConstraint(line, snapSt.wx, insertIndex);
      if (!rc.ok) { audio.playCancel(); showToast(rc.msg); return false; }

      const hasSameSuperMode = snapSt.lines.some(lid => transitLines.find(l => l.id === lid)?.superMode === line.superMode);
      const firstLine = transitLines.find(l => l.id === snapSt.lines[0]);
      snapSt.lines.push(line.id);
      insertStationIdIntoLine(line, snapSt.id, insertIndex);

      if (hasSameSuperMode) {
        audio.playAutoMerge();
        showToast(`[${getStationFullName(snapSt)}] 환승역으로 [${line.name}] 연결 완료!`);
      } else {
        pendingTransfer = { type: 'CROSS_EXISTING_ST', station: snapSt, lineA: line, existingLine: firstLine };
        document.getElementById('transferQuestion').textContent = `기존 [${getStationFullName(snapSt)}]에 [${line.name}] 환승역을 함께 묶으시겠습니까?`;
        document.getElementById('transferModal').classList.add('open');
        audio.playTransferPrompt();
      }
      rebuildCohorts(); recalculateAll();
      return true;
    }

    const otherSegHit = findSegmentAt(px, py, 19, line.id);
    if (otherSegHit) return createMidSegmentTransferStation(line, insertIndex, otherSegHit);

    const z = getZoneAtPx(px, py);
    if (!z) { audio.playCancel(); showToast('새 정류장은 권역 내부 또는 다른 노선·정류장 위에 설치할 수 있습니다.'); return false; }
    const wPt = toWorld(px, py);
    if (line.stationIds.length === 1 && !ensureFleetAvailableForOpeningLine(line)) return false;
    const rc = validateRiverConstraint(line, wPt.wx, insertIndex);
    if (!rc.ok) { audio.playCancel(); showToast(rc.msg); return false; }

    const newSt = { id: `ST_${stationSeq++}`, baseName: generateStationBaseName(z.id), zoneId: z.id, wx: wPt.wx, wy: wPt.wy, lines: [line.id], queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유' };
    stations.push(newSt);
    insertStationIdIntoLine(line, newSt.id, insertIndex);
    audio.playPluck(line.stationIds.length + 1, 0.36);
    showToast(line.stationIds.length === 1 ? `[${getStationFullName(newSt)}] 시작! 연결할 다음 지점을 클릭하세요.` : `[${line.name}] ${getStationFullName(newSt)} 신설`);
    rebuildCohorts(); recalculateAll();
    return true;
  }

  function updateHoverPreview(px, py) {
    if (isPausedForWeekly || renamingZoneId) {
      hoverPreview.active = false; hoverPreview.hoverLineId = null; hoverPreview.snapOtherSegment = null; hoverPreview.hoverStationId = null;
      canvas.style.cursor = 'default'; return;
    }
    const isStDrag = pointerState.down && pointerState.mode === 'STATION_DRAG';
    const isSegDrag = pointerState.down && pointerState.mode === 'SEGMENT_DRAG';
    const isRouteExt = pointerState.down && pointerState.mode === 'ROUTE_EXTEND_DRAG';
    const isPan = pointerState.down && pointerState.mode === 'PAN_MAP';
    const activeLine = transitLines.find(l => l.id === ((isSegDrag || isRouteExt) ? pointerState.lineId : selectedLineId));

    const titleZone = !pointerState.down ? findZoneTitleAtPx(px, py) : null;
    hoverPreview.hoverZoneTitleId = titleZone ? titleZone.id : null;

    if (!isStDrag && !isSegDrag && !isRouteExt && !isPan) {
      const segHit = findSegmentAt(px, py, 13);
      hoverPreview.hoverLineId = segHit ? segHit.lineId : null;
      hoverPreview.hoverSegIdx = segHit ? segHit.segIdx : -1;
    }

    const snapSt = !isStDrag && !isPan ? findStationAt(px, py, (isSegDrag || isRouteExt) ? 26 : 22) : null;
    hoverPreview.hoverStationId = snapSt ? snapSt.id : null;
    const otherSeg = (activeLine && !isStDrag && !isPan && !snapSt) ? findSegmentAt(px, py, (isSegDrag || isRouteExt) ? 22 : 14, activeLine.id) : null;
    const z = getZoneAtPx(px, py);

    hoverPreview.snapStation = snapSt;
    hoverPreview.snapOtherSegment = otherSeg;

    if (activeLine && !isStDrag && !isPan && (snapSt || otherSeg || z)) {
      hoverPreview.active = true;
      if (snapSt) { hoverPreview.wx = snapSt.wx; hoverPreview.wy = snapSt.wy; hoverPreview.zoneId = snapSt.zoneId; }
      else if (otherSeg) { const wp = toWorld(otherSeg.projX, otherSeg.projY); hoverPreview.wx = wp.wx; hoverPreview.wy = wp.wy; hoverPreview.zoneId = getZoneAtPx(otherSeg.projX, otherSeg.projY)?.id || null; }
      else { const wp = toWorld(px, py); hoverPreview.wx = wp.wx; hoverPreview.wy = wp.wy; hoverPreview.zoneId = z.id; }
    } else { hoverPreview.active = false; hoverPreview.zoneId = null; }

    canvas.style.cursor = (isStDrag || isSegDrag || isRouteExt || isPan) ? 'grabbing'
      : titleZone ? 'text'
      : (otherSeg && activeLine) || (snapSt && activeLine && !snapSt.lines.includes(activeLine.id)) || (activeLine && z) ? 'crosshair'
      : snapSt ? 'pointer'
      : hoverPreview.hoverLineId ? (hoverPreview.hoverLineId === selectedLineId ? 'grab' : 'pointer')
      : 'default';
  }

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    camZoom = Math.max(0.82, Math.min(1.85, camZoom * (e.deltaY < 0 ? 1.1 : 0.91)));
    if (camZoom <= 1.02) { camPanX *= 0.6; camPanY *= 0.6; }
  }, { passive: false });

  function openZoneRenameModal(zone) {
    renamingZoneId = zone.id;
    const input = document.getElementById('zoneRenameInput');
    input.value = zone.name;
    document.getElementById('zoneRenameModal').classList.add('open');
    setTimeout(() => { input.focus(); input.select(); }, 20);
  }
  function closeZoneRenameModal() { renamingZoneId = null; document.getElementById('zoneRenameModal').classList.remove('open'); }
  function saveZoneRename() {
    if (!renamingZoneId) return;
    const z = getZone(renamingZoneId), val = document.getElementById('zoneRenameInput').value.trim();
    if (z && val) { z.name = val; audio.playPluck(4, 0.25); showToast(`권역 이름을 [${val}](으)로 변경했습니다.`); syncUI(); }
    closeZoneRenameModal();
  }
  document.getElementById('btnSaveZoneRename').onclick = saveZoneRename;
  document.getElementById('btnCancelZoneRename').onclick = () => { audio.playCancel(); closeZoneRenameModal(); };
  document.getElementById('zoneRenameInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') saveZoneRename();
    if (e.key === 'Escape') { e.stopPropagation(); closeZoneRenameModal(); }
  });

  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (document.activeElement?.tagName === 'INPUT') { document.activeElement.blur(); if (renamingZoneId) closeZoneRenameModal(); return; }
    if (pointerState.down && pointerState.mode === 'STATION_DRAG') {
      const st = stations.find(s => s.id === pointerState.stationId);
      if (st) { st.wx = pointerState.origWx; st.wy = pointerState.origWy; st.zoneId = pointerState.origZoneId; }
      pointerState.down = false; pointerState.mode = null; pointerState.moved = false;
      canvas.style.cursor = 'default'; audio.playCancel(); showToast('정류장 이동을 취소했습니다.'); return;
    }
    if (pointerState.down && (pointerState.mode === 'SEGMENT_DRAG' || pointerState.mode === 'ROUTE_EXTEND_DRAG')) {
      pointerState.down = false; pointerState.mode = null; pointerState.moved = false;
      hoverPreview.active = false; hoverPreview.snapOtherSegment = null;
      canvas.style.cursor = 'default'; audio.playCancel(); showToast('노선 편집을 취소했습니다.'); return;
    }
    if (pendingTransfer) { document.getElementById('btnNoTransfer').click(); return; }
    if (selectedStationId) { selectedStationId = null; openStationPopup(); audio.playCancel(); return; }
    if (flowPanelOpen) { flowPanelOpen = false; pinnedFlowId = null; highlightedFlowId = null; flowFilterLineId = null; syncUI(); audio.playCancel(); return; }
    if (selectedLineId) { selectedLineId = null; hoverPreview.active = false; hoverPreview.snapOtherSegment = null; openLinePanel(); syncUI(); audio.playCancel(); }
  });

  function removeLineFromStation(stId, lineId) {
    const st = stations.find(s => s.id === stId), line = transitLines.find(l => l.id === lineId);
    if (!st || !line) return;
    if (transitLines.length === 1 && line.stationIds.length <= 2) { showToast('최소 2개 정류장이 필요합니다.'); return; }
    line.stationIds = line.stationIds.filter(id => id !== st.id);
    st.lines = st.lines.filter(id => id !== line.id);
    cleanupOrphanStation(st.id);
    audio.playCancel();
    showToast(`[${line.name}] 노선을 정류장에서 제외했습니다.`);
    rebuildCohorts(); recalculateAll();
  }

  function detachLineToSeparateStation(stId, lineId) {
    const st = stations.find(s => s.id === stId), line = transitLines.find(l => l.id === lineId);
    if (!st || !line || st.lines.length < 2) return;
    const idxInLine = line.stationIds.indexOf(st.id);
    st.lines = st.lines.filter(id => id !== line.id);
    let newWx = st.wx + 36, newWy = st.wy + 24;
    if (st.zoneId) { const c = clampPointInsideZone(newWx, newWy, getZone(st.zoneId)); newWx = c.wx; newWy = c.wy; }
    const newSt = { id: `ST_${stationSeq++}`, baseName: generateStationBaseName(st.zoneId), zoneId: st.zoneId, wx: newWx, wy: newWy, lines: [line.id], queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유' };
    stations.push(newSt);
    if (idxInLine >= 0) line.stationIds[idxInLine] = newSt.id;
    audio.playTick();
    showToast(`[${line.name}] 노선을 [${getStationFullName(newSt)}]으로 분리했습니다.`);
    rebuildCohorts(); recalculateAll();
  }

  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (isPausedForWeekly) return;
    const rect = canvas.getBoundingClientRect();
    const hitSt = findStationAt(e.clientX - rect.left, e.clientY - rect.top, 22);
    if (!hitSt) return;
    removeLineFromStation(hitSt.id, (selectedLineId && hitSt.lines.includes(selectedLineId)) ? selectedLineId : hitSt.lines[0]);
  });

  canvas.addEventListener('pointerdown', e => {
    if (e.button === 2) return;
    audio.init();
    if (isPausedForWeekly || renamingZoneId) return;
    const rect = canvas.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top, now = performance.now();

    const titleZone = findZoneTitleAtPx(px, py);
    if (titleZone) { audio.playTick(); openZoneRenameModal(titleZone); return; }

    pointerState.down = true; pointerState.startX = px; pointerState.startY = py; pointerState.currX = px; pointerState.currY = py;
    pointerState.moved = false; pointerState.mode = null;

    const hitSt = findStationAt(px, py, 22);
    if (hitSt) {
      const activeLine = selectedLineId ? transitLines.find(l => l.id === selectedLineId) : null;
      if (activeLine && !hitSt.lines.includes(activeLine.id)) {
        if (activeLine.stationIds.length === 1 && !ensureFleetAvailableForOpeningLine(activeLine)) { pointerState.down = false; return; }
        const rc = validateRiverConstraint(activeLine, hitSt.wx, null);
        if (!rc.ok) { pointerState.down = false; audio.playCancel(); showToast(rc.msg); return; }
        const hasSameSuperMode = hitSt.lines.some(lid => transitLines.find(l => l.id === lid)?.superMode === activeLine.superMode);
        if (hasSameSuperMode) {
          hitSt.lines.push(activeLine.id); insertStationIdIntoLine(activeLine, hitSt.id, null);
          audio.playAutoMerge(); rebuildCohorts(); recalculateAll();
          pointerState.mode = 'ROUTE_EXTEND_DRAG'; pointerState.lineId = activeLine.id; pointerState.stationId = hitSt.id;
          showToast(`[${getStationFullName(hitSt)}] 환승 연결! 다음 지점으로 드래그하거나 클릭하세요.`);
          return;
        }
        pointerState.down = false; placeStationOnLine(activeLine, px, py, null); return;
      }
      if (activeLine && activeLine.stationIds.length === 1 && activeLine.stationIds[0] === hitSt.id) {
        pointerState.mode = 'ROUTE_EXTEND_DRAG'; pointerState.lineId = activeLine.id; pointerState.stationId = hitSt.id; return;
      }
      pointerState.mode = 'STATION_PENDING'; pointerState.stationId = hitSt.id;
      pointerState.origWx = hitSt.wx; pointerState.origWy = hitSt.wy; pointerState.origZoneId = hitSt.zoneId;
      return;
    }

    if (!selectedLineId) {
      const hitVeh = findVehicleAt(px, py, 16);
      if (hitVeh) { audio.playPluck(5, 0.25); flowPanelOpen = true; flowFilterLineId = hitVeh.line.id; pointerState.down = false; syncUI(); return; }
    }

    if (selectedLineId) {
      const activeLine = transitLines.find(l => l.id === selectedLineId);
      if (activeLine && activeLine.stationIds.length < 2) {
        const otherSeg = findSegmentAt(px, py, 15, activeLine.id);
        if (otherSeg) { pointerState.down = false; createMidSegmentTransferStation(activeLine, null, otherSeg); return; }
      }
    }

    const segHit = findSegmentAt(px, py, 13);
    if (segHit) {
      const wasSelected = selectedLineId === segHit.lineId;
      selectedLineId = segHit.lineId; openLinePanel(); syncUI();
      if ((now - lastSegClick.time) < 380 && lastSegClick.lineId === segHit.lineId && lastSegClick.segIdx === segHit.segIdx && Math.hypot(px - lastSegClick.x, py - lastSegClick.y) < 22) {
        lastSegClick.time = 0; pointerState.down = false; pointerState.mode = null;
        placeStationOnLine(transitLines.find(l => l.id === segHit.lineId), px, py, segHit.segIdx + 1);
        return;
      }
      lastSegClick = { lineId: segHit.lineId, segIdx: segHit.segIdx, time: now, x: px, y: py };
      pointerState.mode = 'SEGMENT_PENDING'; pointerState.lineId = segHit.lineId; pointerState.segIdx = segHit.segIdx;
      if (!wasSelected) audio.playPluck(3, 0.22);
      return;
    }

    if (selectedLineId && getZoneAtPx(px, py)) { pointerState.mode = 'PLACE_NEW'; pointerState.lineId = selectedLineId; return; }
    pointerState.mode = 'PAN_MAP'; pointerState.origPanX = camPanX; pointerState.origPanY = camPanY;
  });

  canvas.addEventListener('pointermove', e => {
    const rect = canvas.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    if (pointerState.down) {
      pointerState.currX = px; pointerState.currY = py;
      if (!pointerState.moved && Math.hypot(px - pointerState.startX, py - pointerState.startY) > 6) {
        pointerState.moved = true;
        if (pointerState.mode === 'STATION_PENDING') { pointerState.mode = 'STATION_DRAG'; audio.playTick(); }
        else if (pointerState.mode === 'SEGMENT_PENDING') { pointerState.mode = 'SEGMENT_DRAG'; lastSegClick.time = 0; audio.playTick(); }
      }
      if (pointerState.mode === 'PAN_MAP') {
        camPanX = Math.max(-420, Math.min(420, pointerState.origPanX + (px - pointerState.startX)));
        camPanY = Math.max(-280, Math.min(280, pointerState.origPanY + (py - pointerState.startY)));
      } else if (pointerState.mode === 'STATION_DRAG') {
        const st = stations.find(s => s.id === pointerState.stationId);
        if (st) {
          const hoveredZ = getZoneAtPx(px, py), wp = toWorld(px, py);
          if (hoveredZ) { st.wx = wp.wx; st.wy = wp.wy; st.zoneId = hoveredZ.id; }
          else if (st.zoneId) { const c = clampPointInsideZone(wp.wx, wp.wy, getZone(st.zoneId)); st.wx = c.wx; st.wy = c.wy; }
          else { st.wx = Math.max(40, Math.min(WORLD_W - 40, wp.wx)); st.wy = Math.max(40, Math.min(WORLD_H - 40, wp.wy)); }
        }
      }
    }
    updateHoverPreview(px, py);
  });

  canvas.addEventListener('pointerup', e => {
    if (!pointerState.down) return;
    const rect = canvas.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    const { mode, moved, lineId, segIdx, stationId: stId } = pointerState;
    pointerState.down = false; pointerState.mode = null; pointerState.moved = false;

    if (mode === 'ROUTE_EXTEND_DRAG') {
      if (moved) {
        const line = transitLines.find(l => l.id === lineId), dropSt = findStationAt(px, py, 24);
        if (line && (!dropSt || dropSt.id !== stId)) placeStationOnLine(line, px, py, null);
      }
    } else if (mode === 'STATION_DRAG') {
      const st = stations.find(s => s.id === stId);
      const villageCrossed = st && st.lines.some(lid => {
        const l = transitLines.find(x => x.id === lid);
        return l && l.modeKey === 'VILLAGE' && countLineRiverCrossings(l.stationIds) > 0;
      });
      if (villageCrossed || getUsedRiverCrossings() > riverCrossingsAllowed) {
        if (st) { st.wx = pointerState.origWx; st.wy = pointerState.origWy; st.zoneId = pointerState.origZoneId; }
        audio.playCancel();
        showToast(villageCrossed ? '마을버스 정류장은 강 반대편으로 옮길 수 없습니다.' : '강 횡단 통행권이 부족해 이동할 수 없습니다.');
      } else { audio.playPluck(4, 0.28); showToast('정류장 위치를 이동했습니다.'); }
      rebuildCohorts(); recalculateAll();
    } else if (mode === 'SEGMENT_DRAG') {
      const line = transitLines.find(l => l.id === lineId);
      if (line) placeStationOnLine(line, px, py, segIdx + 1);
    } else if (mode === 'STATION_PENDING') {
      selectedStationId = stId; audio.playPluck(4, 0.22); openStationPopup();
    } else if (mode === 'PLACE_NEW') {
      const line = transitLines.find(l => l.id === lineId);
      if (line) placeStationOnLine(line, px, py, null);
    }
    updateHoverPreview(px, py);
  });

  document.getElementById('btnLinkTransfer').onclick = () => {
    if (!pendingTransfer) return;
    audio.playAutoMerge();
    showToast(`[${getStationFullName(pendingTransfer.station)}] 환승역으로 연결되었습니다!`);
    pendingTransfer = null; document.getElementById('transferModal').classList.remove('open');
    rebuildCohorts(); recalculateAll();
  };

  document.getElementById('btnNoTransfer').onclick = () => {
    if (!pendingTransfer) return;
    const { type, station, lineA, lineB } = pendingTransfer;
    station.lines = station.lines.filter(id => id !== lineA.id);
    const idxInA = lineA.stationIds.indexOf(station.id);
    let newWx = station.wx + 34, newWy = station.wy + 22;
    if (station.zoneId) { const c = clampPointInsideZone(newWx, newWy, getZone(station.zoneId)); newWx = c.wx; newWy = c.wy; }
    const separateSt = { id: `ST_${stationSeq++}`, baseName: generateStationBaseName(station.zoneId), zoneId: station.zoneId, wx: newWx, wy: newWy, lines: [lineA.id], queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유' };
    stations.push(separateSt);
    if (idxInA >= 0) lineA.stationIds[idxInA] = separateSt.id;
    if (type === 'CROSS_MID_SEG' && lineB) {
      lineB.stationIds = lineB.stationIds.filter(id => id !== station.id);
      station.lines = station.lines.filter(id => id !== lineB.id);
      cleanupOrphanStation(station.id);
    }
    audio.playTick(); pendingTransfer = null; document.getElementById('transferModal').classList.remove('open');
    rebuildCohorts(); recalculateAll();
  };

  // =========================================================================
  // 9. UI 동기화 (차량 증차 버튼, 노선·정류장 통계, 보유 자원 도크)
  // =========================================================================
  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._tid); t._tid = setTimeout(() => t.classList.remove('show'), 3200);
  }

  function openStationPopup() {
    const pop = document.getElementById('stationPopup');
    if (!selectedStationId) { pop.classList.remove('open'); return; }
    const st = stations.find(s => s.id === selectedStationId);
    if (!st) { selectedStationId = null; pop.classList.remove('open'); return; }

    pop.classList.add('open');
    const baseInput = document.getElementById('stationBaseNameInput');
    if (document.activeElement !== baseInput) baseInput.value = st.baseName;
    document.getElementById('stationSuffixBadge').textContent = getStationSuffix(st);
    document.getElementById('stStatRiders').textContent = `${st.dailyRiders.toLocaleString()}명`;
    document.getElementById('stStatPopularity').textContent = st.popularityLabel;
    document.getElementById('stStatCongestion').textContent = st.congestionLabel;

    const listEl = document.getElementById('stationLinesList');
    listEl.innerHTML = '';
    st.lines.forEach(lid => {
      const l = transitLines.find(x => x.id === lid);
      if (!l) return;
      const row = document.createElement('div');
      row.className = 'st-line-row';
      row.innerHTML = `<span class="route-chip" style="background:${l.color};">${l.name}</span>`;
      const actions = document.createElement('div');
      actions.className = 'st-line-actions';

      const selBtn = document.createElement('button');
      selBtn.className = 'mini-act-btn'; selBtn.textContent = '선택';
      selBtn.onclick = () => { selectedLineId = l.id; openLinePanel(); syncUI(); audio.playTick(); };
      actions.appendChild(selBtn);

      if (st.lines.length >= 2) {
        const splitBtn = document.createElement('button');
        splitBtn.className = 'mini-act-btn'; splitBtn.textContent = '분리';
        splitBtn.onclick = () => detachLineToSeparateStation(st.id, l.id);
        actions.appendChild(splitBtn);
      }

      const remBtn = document.createElement('button');
      remBtn.className = 'mini-act-btn danger'; remBtn.textContent = '제외';
      remBtn.onclick = () => removeLineFromStation(st.id, l.id);
      actions.appendChild(remBtn);

      row.appendChild(actions);
      listEl.appendChild(row);
    });
  }

  document.getElementById('stationBaseNameInput').addEventListener('input', e => {
    const st = stations.find(s => s.id === selectedStationId), val = e.target.value.trim();
    if (st && val) { st.baseName = val; rebuildNewsTickerPool(); }
  });
  document.getElementById('closeStationPopup').onclick = () => { selectedStationId = null; openStationPopup(); audio.playCancel(); };

  function openLinePanel() {
    const panel = document.getElementById('linePanel');
    if (!selectedLineId) { panel.classList.remove('open'); return; }
    const line = transitLines.find(l => l.id === selectedLineId);
    if (!line) { panel.classList.remove('open'); return; }
    panel.classList.add('open');

    const tag = document.getElementById('panelModeTag');
    tag.textContent = MODE_CONFIG[line.modeKey].label; tag.style.background = line.color;
    const nameInput = document.getElementById('lineNameInput');
    if (document.activeElement !== nameInput) nameInput.value = line.name;

    document.getElementById('lineStatRiders').textContent = `${line.dailyRiders.toLocaleString()}명`;
    document.getElementById('lineStatPopularity').textContent = `${line.popularityPct}%`;
    document.getElementById('lineStatCongestion').textContent = line.congestionLabel;

    const unit = line.superMode === 'SUBWAY' ? '편성' : '대';
    const icon = line.superMode === 'SUBWAY' ? '🚇' : '🚌';
    const rem = getRemainingFleet(line.superMode);
    const lblLine = document.getElementById('lblFleetLine');
    const lblAvail = document.getElementById('lblFleetAvail');
    const btnM = document.getElementById('btnVehMinus');
    const btnP = document.getElementById('btnVehPlus');
    if (lblLine) lblLine.textContent = `${icon} 운행 차량: ${line.vehicleCount}${unit} (최대 ${MAX_VEHICLES_PER_LINE}${unit})`;
    if (lblAvail) lblAvail.textContent = `도시 여유 ${line.superMode === 'SUBWAY' ? '전동차' : '버스'}: ${rem}${unit}`;
    if (btnM) btnM.disabled = line.vehicleCount <= 1;
    if (btnP) btnP.disabled = line.vehicleCount >= MAX_VEHICLES_PER_LINE || (line.stationIds.length >= 2 && rem <= 0);
  }

  document.getElementById('btnVehMinus')?.addEventListener('click', () => adjustLineVehicles(-1));
  document.getElementById('btnVehPlus')?.addEventListener('click', () => adjustLineVehicles(1));

  function renderFlowGroupsUI() {
    document.getElementById('flowCountBadge').textContent = activeFlowGroups.length;
    document.getElementById('flowToggleBtn').classList.toggle('active', flowPanelOpen);
    document.getElementById('flowPanel').classList.toggle('open', flowPanelOpen);
    if (!flowPanelOpen) return;

    const filterLine = flowFilterLineId ? transitLines.find(l => l.id === flowFilterLineId) : null;
    document.getElementById('flowPanelTitle').textContent = filterLine ? `[${filterLine.name}] 탑승 이동 그룹` : '주요 이동 그룹 (상위 12개)';

    const listEl = document.getElementById('flowList');
    listEl.innerHTML = '';
    const visibleGroups = (filterLine ? activeFlowGroups.filter(g => g.lineSeq.includes(filterLine.id)) : activeFlowGroups).slice(0, 12);
    if (!visibleGroups.length) {
      listEl.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:10px;text-align:center;">표시할 이동 그룹이 없습니다.</div>';
      return;
    }
    visibleGroups.forEach(g => {
      const fromZ = getZone(g.fromZoneId), toZ = getZone(g.toZoneId);
      const item = document.createElement('button');
      item.className = 'flow-item' + (pinnedFlowId === g.id ? ' active' : '');
      const badges = g.type === 'TRANSIT'
        ? g.lineSeq.map((lid, idx) => { const l = transitLines.find(x => x.id === lid); const c = `<span class="route-chip" style="background:${l ? l.color : '#64748b'};">${l ? l.name : lid}</span>`; return idx === 0 ? c : `<span class="route-arrow">→ 환승 →</span>${c}`; }).join('')
        : `<span class="route-chip car">승용차 · ${g.reason}</span>`;
      item.innerHTML = `<div class="flow-item-top"><span>${fromZ.name} → ${toZ.name}</span><span class="flow-count">${g.riders.toLocaleString()}명</span></div><div class="flow-badges">${badges}</div><div class="flow-meta"><span>${g.type === 'TRANSIT' ? (g.lineSeq.length === 1 ? '직통 이동' : `${g.lineSeq.length - 1}회 환승`) : '도로 이용'}</span><span>편도 약 ${g.avgMin}분</span></div>`;
      item.onmouseenter = () => { highlightedFlowId = g.id; };
      item.onmouseleave = () => { highlightedFlowId = pinnedFlowId; };
      item.onclick = () => { audio.playTick(); pinnedFlowId = pinnedFlowId === g.id ? null : g.id; highlightedFlowId = pinnedFlowId; renderFlowGroupsUI(); };
      listEl.appendChild(item);
    });
  }

  function syncUI() {
    const dock = document.getElementById('paletteDock');
    dock.innerHTML = '';

    ['VILLAGE', 'TRUNK', 'SUBWAY'].forEach(modeKey => {
      const cfg = MODE_CONFIG[modeKey], used = transitLines.filter(l => l.modeKey === modeKey).length;
      const remain = getRemainingAllowance(modeKey), atMax = used >= MAX_LINES[modeKey];
      const groupDiv = document.createElement('div');
      groupDiv.className = 'mode-group';

      const meta = document.createElement('div');
      meta.className = 'mode-meta';
      meta.innerHTML = `<span class="mode-group-label">${cfg.label}</span><span class="mode-remain-tag ${remain === 0 ? 'zero' : ''}">${atMax ? `최대 ${MAX_LINES[modeKey]}` : `추가 +${remain}`}</span>`;
      groupDiv.appendChild(meta);

      transitLines.filter(l => l.modeKey === modeKey).forEach(l => {
        const btn = document.createElement('button');
        btn.className = 'line-pill-btn' + (selectedLineId === l.id ? ' active' : '');
        btn.style.background = l.color; btn.textContent = l.name;
        btn.onclick = () => { audio.playPluck(3, 0.2); selectedLineId = selectedLineId === l.id ? null : l.id; openLinePanel(); syncUI(); };
        groupDiv.appendChild(btn);
      });

      const addBtn = document.createElement('button');
      addBtn.className = 'add-line-btn'; addBtn.disabled = remain <= 0; addBtn.textContent = '+';
      addBtn.title = atMax ? `${cfg.label} 상한(${MAX_LINES[modeKey]}개) 도달` : (remain > 0 ? `${cfg.label} 노선 추가` : '주간 정산에서 확보 필요');
      addBtn.onclick = () => createNewTransitLine(modeKey);
      groupDiv.appendChild(addBtn);
      dock.appendChild(groupDiv);
    });

    const resDiv = document.createElement('div');
    resDiv.className = 'mode-group';
    const remBus = getRemainingFleet('BUS'), remSub = getRemainingFleet('SUBWAY'), remRiver = getRemainingRiverCrossings();
    resDiv.innerHTML = `
      <div class="mode-meta" title="노선에 추가 배치할 수 있는 여유 차량 수">
        <span class="mode-group-label">여유 차량</span>
        <span class="mode-remain-tag ${(remBus + remSub) === 0 ? 'zero' : ''}">🚌 ${remBus} · 🚇 ${remSub}</span>
      </div>
      <div class="mode-meta" style="margin-left:6px;" title="강을 건널 수 있는 잔여 교량·터널 통행권">
        <span class="mode-group-label">강 횡단</span>
        <span class="mode-remain-tag ${remRiver === 0 ? 'zero' : ''}">🌉 +${remRiver}</span>
      </div>
    `;
    dock.appendChild(resDiv);

    openLinePanel(); openStationPopup(); renderFlowGroupsUI();
  }

  document.getElementById('lineNameInput').addEventListener('input', e => {
    const line = transitLines.find(l => l.id === selectedLineId), val = e.target.value.trim();
    if (line && val) { line.name = val; syncUI(); }
  });
  document.getElementById('undoStopBtn').onclick = () => {
    const line = transitLines.find(l => l.id === selectedLineId);
    if (line && line.stationIds.length) removeLineFromStation(line.stationIds[line.stationIds.length - 1], line.id);
  };
  document.getElementById('deleteLineBtn').onclick = () => { if (selectedLineId) deleteTransitLine(selectedLineId); };
  document.getElementById('closePanel').onclick = () => { selectedLineId = null; openLinePanel(); syncUI(); audio.playCancel(); };
  document.getElementById('flowToggleBtn').onclick = () => {
    audio.playTick(); flowPanelOpen = !flowPanelOpen;
    if (!flowPanelOpen) { pinnedFlowId = null; highlightedFlowId = null; flowFilterLineId = null; } else flowFilterLineId = null;
    syncUI();
  };
  document.getElementById('closeFlowPanel').onclick = () => { audio.playCancel(); flowPanelOpen = false; pinnedFlowId = null; highlightedFlowId = null; flowFilterLineId = null; syncUI(); };
  document.getElementById('soundToggle').onclick = e => { audio.enabled = !audio.enabled; e.target.textContent = audio.enabled ? '🔊' : '🔇'; };
  document.getElementById('themeToggle').onclick = e => { document.body.classList.toggle('night'); e.target.textContent = document.body.classList.contains('night') ? '🌙' : '☀️'; };
  document.querySelectorAll('.spd-btn[data-spd]').forEach(btn => {
    btn.onclick = () => { document.querySelectorAll('.spd-btn[data-spd]').forEach(b => b.classList.remove('active')); btn.classList.add('active'); simSpeed = Number(btn.dataset.spd); };
  });
  document.getElementById('weekJumpBtn').onclick = () => triggerWeeklyReport();

  // =========================================================================
  // 10. 렌더링 엔진 (공용 다색 버스 도로 + 3D 튜브 지하철 + 조건부 동심원 + 최상위 배지)
  // =========================================================================
  const getStyleVar = name => getComputedStyle(document.body).getPropertyValue(name).trim();
  let pulsePhase = 0;

  function drawRiverAndRoads(dt) {
    const sc = getScale();
    const rTop = toPx(RIVER_X, -180), rC1 = toPx(RIVER_X - 40, 310), rC2 = toPx(RIVER_X + 50, 640), rBot = toPx(RIVER_X - 10, WORLD_H + 180);
    ctx.save();
    ctx.beginPath(); ctx.moveTo(rTop.x, rTop.y); ctx.bezierCurveTo(rC1.x, rC1.y, rC2.x, rC2.y, rBot.x, rBot.y);
    ctx.lineWidth = Math.max(20, 54 * sc); ctx.strokeStyle = getStyleVar('--river'); ctx.lineCap = 'round'; ctx.stroke();
    ctx.restore();

    const casing = getStyleVar('--road-casing'), fill = getStyleVar('--road-fill'), bridge = getStyleVar('--bridge');
    const isNight = document.body.classList.contains('night');

    arterialRoads.filter(r => getZone(r.zA).unlocked && getZone(r.zB).unlocked).forEach((r, rIdx) => {
      const p1 = toPx(getZone(r.zA).wx, getZone(r.zA).wy), p2 = toPx(getZone(r.zB).wx, getZone(r.zB).wy);
      ctx.save();
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      ctx.lineCap = 'round'; ctx.lineWidth = (r.bridge ? 20 : 15) * Math.max(0.7, sc); ctx.strokeStyle = r.bridge ? bridge : casing; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      ctx.lineCap = 'round'; ctx.lineWidth = 10 * Math.max(0.7, sc); ctx.strokeStyle = fill; ctx.stroke();

      const carCount = Math.min(22, Math.max(1, Math.round((r.carVol / r.cap) * 16)));
      const dx = p2.x - p1.x, dy = p2.y - p1.y, len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len, angle = Math.atan2(dy, dx);
      for (let i = 0; i < carCount; i++) {
        const car = carPool[(rIdx * 24 + i) % carPool.length];
        if (!isPausedForWeekly) car.t = (car.t + car.baseSpd * r.speedRatio * dt * simSpeed * car.dir + 1) % 1;
        ctx.save();
        ctx.translate(p1.x + dx * car.t + nx * car.laneOffset * Math.max(0.65, sc), p1.y + dy * car.t + ny * car.laneOffset * Math.max(0.65, sc));
        ctx.rotate(angle); ctx.fillStyle = isNight ? '#94a3b8' : '#64748b';
        ctx.beginPath(); ctx.roundRect(-3.2, -1.7, 6.4, 3.4, 1.4); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    });
  }

  function drawConcentricCoverage(px, py, rPx, color, isGhost = false) {
    ctx.save();
    ctx.beginPath(); ctx.arc(px, py, rPx, 0, Math.PI * 2); ctx.fillStyle = color; ctx.globalAlpha = isGhost ? 0.14 : 0.10; ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, rPx * 0.56, 0, Math.PI * 2); ctx.fillStyle = color; ctx.globalAlpha = isGhost ? 0.11 : 0.08; ctx.fill();
    ctx.beginPath(); ctx.arc(px, py, rPx, 0, Math.PI * 2); ctx.setLineDash(isGhost ? [5, 4] : [3, 4]); ctx.lineWidth = isGhost ? 1.8 : 1.3; ctx.strokeStyle = color; ctx.globalAlpha = isGhost ? 0.68 : 0.48; ctx.stroke();
    ctx.beginPath(); ctx.arc(px, py, rPx * 0.56, 0, Math.PI * 2); ctx.setLineDash([]); ctx.lineWidth = 1; ctx.strokeStyle = color; ctx.globalAlpha = isGhost ? 0.34 : 0.22; ctx.stroke();
    ctx.restore();
  }

  function drawZonesAndConditionalCoverages(dt) {
    const isNight = document.body.classList.contains('night'), sc = getScale();
    const isStDrag = pointerState.down && pointerState.mode === 'STATION_DRAG';
    const draggedSt = isStDrag ? stations.find(s => s.id === pointerState.stationId) : null;
    const isSegDrag = pointerState.down && pointerState.mode === 'SEGMENT_DRAG';
    const isRouteExt = pointerState.down && pointerState.mode === 'ROUTE_EXTEND_DRAG';
    const activeLine = transitLines.find(l => l.id === ((isSegDrag || isRouteExt) ? pointerState.lineId : selectedLineId));
    const isEditing = Boolean(activeLine || isStDrag || selectedStationId);

    zones.filter(z => z.unlocked).forEach(z => {
      const polyPx = z.polygon.map(p => toPx(p.wx, p.wy)), bounds = getZoneBounds(z), centerPx = toPx(z.wx, z.wy);
      const isHighlight = highlightedZoneId === z.id && highlightedZoneTimer > 0;

      ctx.save();
      ctx.shadowColor = isHighlight ? 'rgba(37, 99, 235, 0.35)' : 'rgba(0,0,0,0.06)';
      ctx.shadowBlur = isHighlight ? 22 : 14; ctx.shadowOffsetY = 4;
      traceSmoothClosedPoly(ctx, polyPx);
      ctx.fillStyle = isNight ? z.nightFill : z.dayFill; ctx.fill();
      ctx.shadowColor = 'transparent';

      ctx.save();
      traceSmoothClosedPoly(ctx, polyPx); ctx.clip();

      stations.filter(s => s.zoneId === z.id).forEach((st, sIdx) => {
        const sp = toPx(st.wx, st.wy), rPx = getStationCoverageRadiusWorld(st) * sc;
        const showCircle = (draggedSt && draggedSt.zoneId === z.id) || (activeLine && (st.lines.includes(activeLine.id) || hoverPreview.zoneId === z.id)) || selectedStationId === st.id;
        if (isEditing && showCircle) drawConcentricCoverage(sp.x, sp.y, rPx, getStationPrimaryColor(st), false);

        if (z.category === 'RESIDENTIAL' || z.category === 'MIXED') {
          for (let k = 0; k < 2; k++) {
            const wp = walkParticles[(sIdx * 7 + k * 5) % walkParticles.length];
            if (!isPausedForWeekly) wp.t = (wp.t + wp.spd * dt * simSpeed) % 1;
            const d = rPx * (1 - wp.t) * 0.78 + 8;
            ctx.beginPath(); ctx.arc(sp.x + Math.cos(wp.ang + sIdx) * d, sp.y + Math.sin(wp.ang + sIdx) * d, 1.4, 0, Math.PI * 2);
            ctx.fillStyle = getStyleVar('--ink'); ctx.globalAlpha = Math.sin(wp.t * Math.PI) * 0.25; ctx.fill();
          }
          ctx.globalAlpha = 1.0;
        }
      });

      if (!isStDrag && hoverPreview.active && hoverPreview.zoneId === z.id && activeLine && (isSegDrag || isRouteExt || !hoverPreview.hoverLineId || hoverPreview.snapOtherSegment)) {
        const gp = toPx(hoverPreview.wx, hoverPreview.wy);
        drawConcentricCoverage(gp.x, gp.y, MODE_CONFIG[activeLine.modeKey].coverageR * sc, activeLine.color, true);
      }

      const bScale = Math.max(0.7, sc), botY = toPx(z.wx, bounds.maxY).y - 11 * bScale;
      const startX = centerPx.x - ((z.level - 1) * 15 * bScale) / 2 - 5 * bScale;
      for (let i = 0; i < z.level; i++) {
        const bx = startX + i * 15 * bScale, bhgt = (10 + z.level * 3.8 + (i % 2) * 4.5) * bScale;
        ctx.fillStyle = z.buildColor; ctx.globalAlpha = 0.75; ctx.fillRect(bx, botY - bhgt, 10.5 * bScale, bhgt);
        if (z.level >= 2 || isNight) {
          ctx.fillStyle = '#fde047';
          ctx.fillRect(bx + 2 * bScale, botY - bhgt + 3.2 * bScale, 2.1 * bScale, 2.1 * bScale);
          ctx.fillRect(bx + 6 * bScale, botY - bhgt + 3.2 * bScale, 2.1 * bScale, 2.1 * bScale);
        }
      }
      ctx.globalAlpha = 1.0; ctx.restore();

      traceSmoothClosedPoly(ctx, polyPx);
      ctx.lineWidth = isHighlight ? 3.8 : 2.2;
      ctx.strokeStyle = isHighlight ? '#2563eb' : (isNight ? z.nightStroke : z.dayStroke);
      ctx.stroke(); ctx.restore();
    });
  }

  function drawTopZoneLabels() {
    const isNight = document.body.classList.contains('night');
    const isStDrag = pointerState.down && pointerState.mode === 'STATION_DRAG';
    const draggedSt = isStDrag ? stations.find(s => s.id === pointerState.stationId) : null;
    const isSegDrag = pointerState.down && pointerState.mode === 'SEGMENT_DRAG';
    const isRouteExt = pointerState.down && pointerState.mode === 'ROUTE_EXTEND_DRAG';
    const activeLine = transitLines.find(l => l.id === ((isSegDrag || isRouteExt) ? pointerState.lineId : selectedLineId));

    zones.filter(z => z.unlocked).forEach(z => {
      const topCenter = toPx(z.wx, getZoneBounds(z).minY);
      const isHover = hoverPreview.hoverZoneTitleId === z.id, isHighlight = highlightedZoneId === z.id && highlightedZoneTimer > 0;
      const showGhost = !isStDrag && hoverPreview.active && hoverPreview.zoneId === z.id && activeLine && (isSegDrag || isRouteExt || !hoverPreview.hoverLineId || hoverPreview.snapOtherSegment);

      let liveCov = z.coveredPct;
      if (isStDrag && draggedSt && draggedSt.zoneId === z.id) liveCov = Math.round(evaluateZoneCircularCoverage(z).coveredRatio * 100);
      else if (showGhost) liveCov = Math.round(evaluateZoneCircularCoverage(z, { id: 'GHOST', wx: hoverPreview.wx, wy: hoverPreview.wy, rWorld: MODE_CONFIG[activeLine.modeKey].coverageR }).coveredRatio * 100);

      const titleStr = (showGhost || (isStDrag && draggedSt && draggedSt.zoneId === z.id))
        ? `${z.name} Lv.${z.level} · 커버리지 ${liveCov}%`
        : `${z.name} Lv.${z.level}${isHover ? ' ✎' : ''}`;

      ctx.save();
      ctx.font = '800 11.5px -apple-system, sans-serif';
      const tw = ctx.measureText(titleStr).width, ty = topCenter.y - 8;
      const box = { x: topCenter.x - tw / 2 - 9, y: ty - 14, w: tw + 18, h: 21 };
      z.labelBox = box;

      ctx.fillStyle = isHighlight ? '#2563eb' : isHover ? 'rgba(37,99,235,0.16)' : (isNight ? 'rgba(23,26,33,0.86)' : 'rgba(243,241,235,0.88)');
      ctx.beginPath(); ctx.roundRect(box.x, box.y, box.w, box.h, 99); ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = isHighlight ? '#2563eb' : (isNight ? 'rgba(255,255,255,0.14)' : 'rgba(36,40,48,0.10)'); ctx.stroke();
      ctx.fillStyle = isHighlight ? '#ffffff' : (isHover ? '#2563eb' : getStyleVar('--ink'));
      ctx.textAlign = 'center'; ctx.fillText(titleStr, topCenter.x, ty);
      ctx.restore();
    });
  }

  // 지하철 3D 튜브 선분 렌더러
  function drawSubwayTube(line, ax, ay, bx, by, isSel, isHov, dimmed) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.globalAlpha = dimmed ? 0.22 : 1.0;

    if (isSel) {
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      ctx.lineWidth = 21 + Math.sin(pulsePhase * 4.5) * 3.2; ctx.strokeStyle = line.color; ctx.globalAlpha = 0.28; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      ctx.lineWidth = 17.5; ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.85; ctx.stroke();
      ctx.globalAlpha = 1.0;
    } else if (isHov) {
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      ctx.lineWidth = 17; ctx.strokeStyle = line.color; ctx.globalAlpha = 0.2; ctx.stroke();
      ctx.globalAlpha = dimmed ? 0.35 : 1.0;
    }

    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
    ctx.lineWidth = isSel ? 13.5 : 12.2; ctx.strokeStyle = '#1e2430'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
    ctx.lineWidth = isSel ? 9.6 : 8.5; ctx.strokeStyle = line.color; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax, ay + 2.0); ctx.lineTo(bx, by + 2.0);
    ctx.lineWidth = 2.2; ctx.strokeStyle = 'rgba(0,0,0,0.22)'; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(ax, ay - 2.1); ctx.lineTo(bx, by - 2.1);
    ctx.lineWidth = 2.0; ctx.strokeStyle = 'rgba(255,255,255,0.46)'; ctx.stroke();

    const dx = bx - ax, dy = by - ay, dist = Math.hypot(dx, dy);
    if (dist >= 26) {
      const ux = dx / dist, uy = dy / dist, nx = -uy, ny = ux;
      for (let d = 18; d < dist - 16; d += 24) {
        const rx = ax + ux * d, ry = ay + uy * d;
        ctx.beginPath(); ctx.moveTo(rx - nx * 4, ry - ny * 4); ctx.lineTo(rx + nx * 4, ry + ny * 4);
        ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,0.26)'; ctx.stroke();
      }
    }
    ctx.restore();
  }

  // ★ 공용 다색 버스 도로 렌더러 (같은 구간을 공유하는 모든 버스를 하나의 넓은 아스팔트 도로 안에 다색 차선으로 표현!)
  function drawUnifiedBusCorridor(layout, st1, st2) {
    const p1 = toPx(st1.wx, st1.wy), p2 = toPx(st2.wx, st2.wy);
    const dx = p2.x - p1.x, dy = p2.y - p1.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const hasSelected = Boolean(selectedLineId && layout.busLines.some(l => l.id === selectedLineId));
    const roadDimmed = Boolean(selectedLineId && !hasSelected);

    const cx1 = p1.x + nx * layout.busCenterOff, cy1 = p1.y + ny * layout.busCenterOff;
    const cx2 = p2.x + nx * layout.busCenterOff, cy2 = p2.y + ny * layout.busCenterOff;

    ctx.save();
    ctx.lineCap = 'round';

    // 1) 선택 노선 외곽 맥동 하이라이트 (공용 도로 속 자기 차선만 강조)
    if (hasSelected) {
      const selLine = layout.busLines.find(l => l.id === selectedLineId);
      const laneInfo = layout.offsets[selLine.id];
      const lx1 = p1.x + nx * laneInfo.off, ly1 = p1.y + ny * laneInfo.off;
      const lx2 = p2.x + nx * laneInfo.off, ly2 = p2.y + ny * laneInfo.off;
      ctx.beginPath(); ctx.moveTo(lx1, ly1); ctx.lineTo(lx2, ly2);
      ctx.lineWidth = laneInfo.w + 13 + Math.sin(pulsePhase * 4.5) * 3;
      ctx.strokeStyle = selLine.color; ctx.globalAlpha = 0.28; ctx.stroke();
      ctx.globalAlpha = 1.0;
    }

    // 2) 하나의 통합 아스팔트 도로 외곽 케이싱 (N개 버스 노선을 모두 감싸는 단일 도로)
    ctx.globalAlpha = roadDimmed ? 0.24 : 1.0;
    ctx.beginPath(); ctx.moveTo(cx1, cy1); ctx.lineTo(cx2, cy2);
    ctx.lineWidth = layout.totalBusInnerW + 4.0;
    ctx.strokeStyle = '#2f3744';
    ctx.stroke();

    // 3) 각 버스 노선의 고유 색상 차선 나란히 채우기
    layout.busLines.forEach(l => {
      const info = layout.offsets[l.id];
      const isSel = selectedLineId === l.id;
      const laneDimmed = Boolean(selectedLineId && !isSel);
      const lx1 = p1.x + nx * info.off, ly1 = p1.y + ny * info.off;
      const lx2 = p2.x + nx * info.off, ly2 = p2.y + ny * info.off;

      ctx.save();
      ctx.globalAlpha = laneDimmed ? 0.28 : 1.0;
      if (isSel) {
        ctx.beginPath(); ctx.moveTo(lx1, ly1); ctx.lineTo(lx2, ly2);
        ctx.lineWidth = info.w + 3.2; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      }
      ctx.beginPath(); ctx.moveTo(lx1, ly1); ctx.lineTo(lx2, ly2);
      ctx.lineWidth = info.w; ctx.strokeStyle = l.color; ctx.stroke();
      ctx.restore();
    });

    // 4) 차선 구분선 (1개 노선이면 중앙 점선 / 2개 이상이면 각 노선 색상 차선 사이에 흰색 점선 차선!)
    ctx.save();
    ctx.globalAlpha = roadDimmed ? 0.22 : 0.90;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
    if (layout.busLines.length === 1) {
      const isTrunk = layout.busLines[0].modeKey === 'TRUNK';
      ctx.beginPath(); ctx.moveTo(cx1, cy1); ctx.lineTo(cx2, cy2);
      ctx.setLineDash(isTrunk ? [6, 6] : [4, 5]);
      ctx.lineWidth = isTrunk ? 1.4 : 1.1;
      ctx.stroke();
    } else {
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.3;
      layout.busDividers.forEach(divOff => {
        ctx.beginPath();
        ctx.moveTo(p1.x + nx * divOff, p1.y + ny * divOff);
        ctx.lineTo(p2.x + nx * divOff, p2.y + ny * divOff);
        ctx.stroke();
      });
    }
    ctx.setLineDash([]);
    ctx.restore();

    ctx.restore();
  }

  // 드래그 중인 단일 노선 고무줄 도로/튜브 렌더링
  function drawDraggedRubberBand(line, pA, midPt, pB) {
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    const trace = () => { ctx.beginPath(); ctx.moveTo(pA.x, pA.y); ctx.lineTo(midPt.x, midPt.y); ctx.lineTo(pB.x, pB.y); };
    if (line.superMode === 'SUBWAY') {
      trace(); ctx.lineWidth = 13.5; ctx.strokeStyle = '#1e2430'; ctx.stroke();
      trace(); ctx.lineWidth = 9.2; ctx.strokeStyle = line.color; ctx.stroke();
    } else {
      const w = MODE_CONFIG[line.modeKey].laneW;
      trace(); ctx.lineWidth = w + 4; ctx.strokeStyle = '#2f3744'; ctx.stroke();
      trace(); ctx.lineWidth = w; ctx.strokeStyle = line.color; ctx.stroke();
      trace(); ctx.setLineDash([5, 5]); ctx.lineWidth = 1.2; ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.stroke(); ctx.setLineDash([]);
    }
    ctx.restore();
  }

  function drawStyledVehicle(line, v, stFrom, stTo, dimmed, excludeDrag) {
    const pts = getLineSegmentPx(line.id, stFrom, stTo, excludeDrag);
    const dx = pts.bx - pts.ax, dy = pts.by - pts.ay, segLen = Math.hypot(dx, dy) || 1;
    const ux = dx / segLen, uy = dy / segLen, ang = Math.atan2(dy, dx);
    const vx = pts.ax + dx * v.t, vy = pts.ay + dy * v.t;
    v.px = vx; v.py = vy;

    ctx.save(); ctx.globalAlpha = dimmed ? 0.25 : 1.0;
    if (line.superMode === 'SUBWAY') {
      const carLen = 12.6, carW = 8.0, pitch = 14.4;
      for (let cIdx = -1; cIdx <= 1; cIdx++) {
        const d = Math.max(0, Math.min(segLen, v.t * segLen + cIdx * pitch));
        const cx = pts.ax + ux * d, cy = pts.ay + uy * d;
        if (cIdx < 1) {
          const jd = Math.max(0, Math.min(segLen, v.t * segLen + (cIdx + 0.5) * pitch));
          ctx.save(); ctx.translate(pts.ax + ux * jd, pts.ay + uy * jd); ctx.rotate(ang); ctx.fillStyle = '#1f2937'; ctx.fillRect(-2.2, -2.9, 4.4, 5.8); ctx.restore();
        }
        ctx.save(); ctx.translate(cx, cy); ctx.rotate(ang);
        ctx.fillStyle = '#f8fafc'; ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.roundRect(-carLen / 2, -carW / 2, carLen, carW, [cIdx === -1 ? 4 : 1.5, cIdx === 1 ? 4.5 : 1.5, cIdx === 1 ? 4.5 : 1.5, cIdx === -1 ? 4 : 1.5]); ctx.fill(); ctx.stroke();
        ctx.fillStyle = line.color; ctx.fillRect(-carLen / 2 + 1.2, -2, carLen - 2.4, 4);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-3.4, -carW / 2 + 0.9, 2.7, 1); ctx.fillRect(0.6, -carW / 2 + 0.9, 2.7, 1);
        ctx.fillRect(-3.4, carW / 2 - 1.9, 2.7, 1); ctx.fillRect(0.6, carW / 2 - 1.9, 2.7, 1);
        if (cIdx === 1) {
          ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.roundRect(carLen / 2 - 2.8, -2.6, 1.9, 5.2, 1); ctx.fill();
          ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.arc(carLen / 2 - 0.5, -2, 0.9, 0, Math.PI * 2); ctx.arc(carLen / 2 - 0.5, 2, 0.9, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
    } else if (line.modeKey === 'TRUNK') {
      ctx.translate(vx, vy); ctx.rotate(ang);
      const len = 20.0, bw = 8.4;
      ctx.fillStyle = line.color; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.roundRect(-len / 2, -bw / 2, len, bw, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.roundRect(len / 2 - 4, -bw / 2 + 1.3, 2.6, bw - 2.6, 1); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.beginPath(); ctx.roundRect(-4.2, -2.2, 7.0, 4.4, 1.4); ctx.fill();
      ctx.fillStyle = '#1e293b'; ctx.fillRect(-len / 2 + 1.4, -bw / 2 + 1.6, 1.4, bw - 3.2);
      ctx.fillStyle = '#fef08a'; ctx.fillRect(len / 2 - 1, -bw / 2 + 1.2, 1, 1.6); ctx.fillRect(len / 2 - 1, bw / 2 - 2.8, 1, 1.6);
    } else {
      ctx.translate(vx, vy); ctx.rotate(ang);
      const len = 14.4, bw = 7.8;
      ctx.fillStyle = line.color; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.roundRect(-len / 2, -bw / 2, len, bw, 3.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.roundRect(len / 2 - 3.5, -bw / 2 + 1.3, 2.2, bw - 2.6, 1.1); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.roundRect(-3.8, -1.9, 4.6, 3.8, 1.3); ctx.fill();
      ctx.fillStyle = '#fef08a'; ctx.beginPath(); ctx.arc(len / 2 - 0.6, -1.9, 0.85, 0, Math.PI * 2); ctx.arc(len / 2 - 0.6, 1.9, 0.85, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  let flowAnimOffset = 0;
  function drawHighlightedFlowStream(dt) {
    const grp = activeFlowGroups.find(g => g.id === (highlightedFlowId || pinnedFlowId));
    if (!grp) return;
    flowAnimOffset = (flowAnimOffset + dt * 42) % 24;
    ctx.save();
    if (grp.type === 'TRANSIT' && grp.segments?.length) {
      grp.segments.forEach(seg => {
        const stA = stations.find(s => s.id === seg.fromSt), stB = stations.find(s => s.id === seg.toSt);
        if (!stA || !stB) return;
        const pts = getLineSegmentPx(seg.lineId, stA, stB);
        ctx.beginPath(); ctx.moveTo(pts.ax, pts.ay); ctx.lineTo(pts.bx, pts.by);
        ctx.lineWidth = 15; ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.stroke();
        ctx.beginPath(); ctx.moveTo(pts.ax, pts.ay); ctx.lineTo(pts.bx, pts.by);
        ctx.setLineDash([10, 14]); ctx.lineDashOffset = -flowAnimOffset; ctx.lineWidth = 4; ctx.strokeStyle = '#ffffff'; ctx.stroke(); ctx.setLineDash([]);
      });
    } else if (grp.type === 'CAR') {
      const zA = getZone(grp.fromZoneId), zB = getZone(grp.toZoneId);
      if (zA && zB) {
        const p1 = toPx(zA.wx, zA.wy), p2 = toPx(zB.wx, zB.wy);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
        ctx.setLineDash([8, 12]); ctx.lineDashOffset = -flowAnimOffset; ctx.lineWidth = 5; ctx.strokeStyle = '#ef4444'; ctx.stroke(); ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  function drawTransitNetworkAndStations(dt) {
    const isSegDrag = pointerState.down && pointerState.mode === 'SEGMENT_DRAG';
    const isRouteExt = pointerState.down && pointerState.mode === 'ROUTE_EXTEND_DRAG';
    const isStDrag = pointerState.down && pointerState.mode === 'STATION_DRAG';
    const excludeDrag = isSegDrag ? { lineId: pointerState.lineId, segIdx: pointerState.segIdx } : null;
    const activeLine = transitLines.find(l => l.id === selectedLineId);

    // 모든 고유 구간(canonical corridor) 수집
    const uniqueCorridors = new Map();
    transitLines.filter(l => l.stationIds.length >= 2).forEach(l => {
      for (let i = 0; i < l.stationIds.length - 1; i++) {
        if (excludeDrag && excludeDrag.lineId === l.id && excludeDrag.segIdx === i) continue;
        const a = l.stationIds[i], b = l.stationIds[i + 1];
        const id1 = a < b ? a : b, id2 = a < b ? b : a;
        const key = `${id1}_${id2}`;
        if (!uniqueCorridors.has(key)) uniqueCorridors.set(key, { id1, id2 });
      }
    });

    // 1) 지하철 튜브 먼저 렌더링 (지하 레이어)
    uniqueCorridors.forEach(({ id1, id2 }) => {
      const st1 = stations.find(s => s.id === id1), st2 = stations.find(s => s.id === id2);
      if (!st1 || !st2) return;
      const layout = getCorridorLayout(id1, id2, excludeDrag);
      layout.subLines.forEach(l => {
        const pts = getLineSegmentPx(l.id, st1, st2, excludeDrag);
        const isSel = selectedLineId === l.id;
        const dimmed = Boolean(selectedLineId && !isSel);
        const isHov = hoverPreview.hoverLineId === l.id || hoverPreview.snapOtherSegment?.lineId === l.id;
        drawSubwayTube(l, pts.ax, pts.ay, pts.bx, pts.by, isSel, isHov, dimmed);
      });
    });

    // 2) 공용 다색 버스 도로 렌더링 (지상 레이어 — 겹치는 버스는 하나의 넓은 다색 도로로 통합!)
    uniqueCorridors.forEach(({ id1, id2 }) => {
      const st1 = stations.find(s => s.id === id1), st2 = stations.find(s => s.id === id2);
      if (!st1 || !st2) return;
      const layout = getCorridorLayout(id1, id2, excludeDrag);
      if (layout.busLines.length > 0) drawUnifiedBusCorridor(layout, st1, st2);
    });

    // 3) 현재 중간 드래그 중인 노선 고무줄 렌더링
    if (isSegDrag) {
      const dLine = transitLines.find(l => l.id === pointerState.lineId);
      if (dLine) {
        const stA = stations.find(s => s.id === dLine.stationIds[pointerState.segIdx]);
        const stB = stations.find(s => s.id === dLine.stationIds[pointerState.segIdx + 1]);
        if (stA && stB) {
          const snapPt = hoverPreview.snapStation ? toPx(hoverPreview.snapStation.wx, hoverPreview.snapStation.wy)
            : hoverPreview.snapOtherSegment ? { x: hoverPreview.snapOtherSegment.projX, y: hoverPreview.snapOtherSegment.projY }
            : { x: pointerState.currX, y: pointerState.currY };
          drawDraggedRubberBand(dLine, toPx(stA.wx, stA.wy), snapPt, toPx(stB.wx, stB.wy));
        }
      }
    }

    drawHighlightedFlowStream(dt);

    if (isRouteExt) {
      const extLine = transitLines.find(l => l.id === pointerState.lineId), anchorSt = stations.find(s => s.id === pointerState.stationId);
      if (extLine && anchorSt) {
        const ap = toPx(anchorSt.wx, anchorSt.wy);
        const endPt = hoverPreview.snapStation ? toPx(hoverPreview.snapStation.wx, hoverPreview.snapStation.wy)
          : hoverPreview.snapOtherSegment ? { x: hoverPreview.snapOtherSegment.projX, y: hoverPreview.snapOtherSegment.projY }
          : { x: pointerState.currX, y: pointerState.currY };
        ctx.save(); ctx.beginPath(); ctx.moveTo(ap.x, ap.y); ctx.lineTo(endPt.x, endPt.y);
        ctx.setLineDash([6, 5]); ctx.lineWidth = extLine.superMode === 'SUBWAY' ? 8 : 6; ctx.strokeStyle = extLine.color; ctx.globalAlpha = 0.78; ctx.lineCap = 'round'; ctx.stroke(); ctx.restore();
      }
    }

    // 4) 차량 업데이트 & 렌더링
    const vehOrder = [
      ...transitLines.filter(l => l.stationIds.length >= 2 && l.id !== selectedLineId),
      ...transitLines.filter(l => l.stationIds.length >= 2 && l.id === selectedLineId)
    ];
    vehOrder.forEach(l => {
      const dimmed = Boolean(selectedLineId && selectedLineId !== l.id), maxSeg = l.stationIds.length - 1;
      l.vehicles.forEach(v => {
        if (v.segIdx >= maxSeg) v.segIdx = maxSeg - 1;
        if (v.segIdx < 0) v.segIdx = 0;
        const fromId = v.dir === 1 ? l.stationIds[v.segIdx] : l.stationIds[v.segIdx + 1];
        const toId = v.dir === 1 ? l.stationIds[v.segIdx + 1] : l.stationIds[v.segIdx];
        const stFrom = stations.find(s => s.id === fromId), stTo = stations.find(s => s.id === toId);
        if (!stFrom || !stTo) return;
        if (!isPausedForWeekly) {
          if (v.dwellTimer > 0) v.dwellTimer -= dt * simSpeed;
          else {
            v.t += (1.65 / Math.max(2.0, l.segTravelMin[`${fromId}_${toId}`] || 6)) * dt * simSpeed;
            if (v.t >= 1) {
              v.t = 0; v.dwellTimer = l.stopDwellSec[toId] || 0.35;
              if (v.dir === 1) { if (v.segIdx < maxSeg - 1) v.segIdx++; else v.dir = -1; }
              else { if (v.segIdx > 0) v.segIdx--; else v.dir = 1; }
            }
          }
        }
        drawStyledVehicle(l, v, stFrom, stTo, dimmed, excludeDrag);
      });
    });

    // 5) 정류장 & 조랭이떡 환승역
    stations.forEach(st => {
      const p = toPx(st.wx, st.wy), stLines = st.lines.map(lid => transitLines.find(l => l.id === lid)).filter(Boolean);
      const isHub = stLines.length >= 2, isDragged = isStDrag && pointerState.stationId === st.id, isSelSt = selectedStationId === st.id;
      const isOnSelLine = Boolean(selectedLineId && st.lines.includes(selectedLineId)), dimmed = Boolean(selectedLineId && !isOnSelLine && !isSelSt);

      const dotCount = Math.min(10, Math.floor(st.queueLoad / 340));
      for (let i = 0; i < dotCount; i++) {
        const a = -Math.PI * 0.78 + i * 0.42, rad = (isHub ? 19 : 13.5) + (i >= 6 ? 4.5 : 0);
        ctx.beginPath(); ctx.arc(p.x + Math.cos(a) * rad, p.y + Math.sin(a) * rad, 2.0, 0, Math.PI * 2);
        ctx.fillStyle = getStyleVar('--ink'); ctx.globalAlpha = dimmed ? 0.18 : 0.65; ctx.fill();
      }
      ctx.globalAlpha = 1.0;

      if (isSelSt || isDragged || isOnSelLine) {
        ctx.save();
        ctx.beginPath(); ctx.arc(p.x, p.y, (isHub ? 20 : 15) + Math.sin(pulsePhase * 4.5) * 2.5, 0, Math.PI * 2);
        ctx.fillStyle = isSelSt ? 'rgba(37,99,235,0.24)' : 'rgba(255,255,255,0.45)'; ctx.fill();
        if (isSelSt) { ctx.lineWidth = 2; ctx.strokeStyle = '#2563eb'; ctx.stroke(); }
        ctx.restore();
      }

      if (isHub) drawJoraengyiHub(p.x, p.y, stLines.map(l => l.color), dimmed ? 0.35 : 1.0);
      else {
        ctx.save(); ctx.globalAlpha = dimmed ? 0.32 : 1.0;
        ctx.beginPath(); ctx.arc(p.x, p.y, isDragged || isSelSt ? 9.4 : 7.6, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.lineWidth = 3.2; ctx.strokeStyle = stLines[0]?.color || '#64748b'; ctx.stroke();
        ctx.restore();
      }

      if (isSelSt || hoverPreview.hoverStationId === st.id) {
        const fullName = getStationFullName(st);
        ctx.save(); ctx.font = '800 11px -apple-system, sans-serif';
        const nw = ctx.measureText(fullName).width + 14, ny = p.y - (isHub ? 28 : 22);
        ctx.fillStyle = isSelSt ? '#2563eb' : 'rgba(24,28,36,0.88)';
        ctx.beginPath(); ctx.roundRect(p.x - nw / 2, ny - 12, nw, 20, 99); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.fillText(fullName, p.x, ny + 2); ctx.restore();
      }
    });

    // 6) 고스트 미리보기
    const ghostLine = (isSegDrag || isRouteExt) ? transitLines.find(l => l.id === pointerState.lineId) : activeLine;
    if (!isStDrag && hoverPreview.active && ghostLine) {
      const gp = toPx(hoverPreview.wx, hoverPreview.wy);
      if (hoverPreview.snapStation && !hoverPreview.snapStation.lines.includes(ghostLine.id)) {
        const cols = hoverPreview.snapStation.lines.map(lid => transitLines.find(l => l.id === lid)?.color).filter(Boolean);
        drawJoraengyiHub(gp.x, gp.y, [...cols, ghostLine.color], 0.88);
        const txt = `환승 연결 (${getStationFullName(hoverPreview.snapStation)})`;
        ctx.save(); ctx.font = '800 11px -apple-system, sans-serif'; const bw = ctx.measureText(txt).width + 16;
        ctx.fillStyle = '#181c24'; ctx.beginPath(); ctx.roundRect(gp.x - bw / 2, gp.y - 38, bw, 21, 99); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.fillText(txt, gp.x, gp.y - 24); ctx.restore();
      } else if (hoverPreview.snapOtherSegment) {
        const other = transitLines.find(l => l.id === hoverPreview.snapOtherSegment.lineId);
        if (other) {
          drawJoraengyiHub(gp.x, gp.y, [other.color, ghostLine.color], 0.88);
          const txt = `환승역 신설 (${ghostLine.name} ↔ ${other.name})`;
          ctx.save(); ctx.font = '800 11px -apple-system, sans-serif'; const bw = ctx.measureText(txt).width + 16;
          ctx.fillStyle = '#181c24'; ctx.beginPath(); ctx.roundRect(gp.x - bw / 2, gp.y - 38, bw, 21, 99); ctx.fill();
          ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.fillText(txt, gp.x, gp.y - 24); ctx.restore();
        }
      } else if (isSegDrag || isRouteExt || !hoverPreview.hoverLineId) {
        ctx.save(); ctx.globalAlpha = 0.48;
        if (!isSegDrag && !isRouteExt && ghostLine.stationIds.length) {
          const f = stations.find(s => s.id === ghostLine.stationIds[0]), l = stations.find(s => s.id === ghostLine.stationIds[ghostLine.stationIds.length - 1]);
          const anchor = (f && l && ghostLine.stationIds.length >= 2 && Math.hypot(hoverPreview.wx - f.wx, hoverPreview.wy - f.wy) < Math.hypot(hoverPreview.wx - l.wx, hoverPreview.wy - l.wy)) ? f : l;
          if (anchor) {
            const lp = toPx(anchor.wx, anchor.wy);
            ctx.beginPath(); ctx.moveTo(lp.x, lp.y); ctx.lineTo(gp.x, gp.y);
            ctx.setLineDash([6, 5]); ctx.lineWidth = ghostLine.superMode === 'SUBWAY' ? 8 : 6; ctx.strokeStyle = ghostLine.color; ctx.stroke();
          }
        }
        ctx.beginPath(); ctx.arc(gp.x, gp.y, 13.5, 0, Math.PI * 2); ctx.fillStyle = ghostLine.color; ctx.fill();
        ctx.beginPath(); ctx.arc(gp.x, gp.y, 6.8, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.restore();
      }
    }
  }

  // =========================================================================
  // 11. 메인 루프
  // =========================================================================
  const days = ['월', '화', '수', '목', '금', '토', '일'];
  let lastT = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now; pulsePhase += dt;
    if (highlightedZoneTimer > 0) highlightedZoneTimer = Math.max(0, highlightedZoneTimer - dt);

    if (!isPausedForWeekly) {
      dayProgress += (dt / 8) * simSpeed;
      if (dayProgress >= 1) {
        dayProgress -= 1; dayIdx++;
        if (dayIdx >= 7) { dayIdx = 0; triggerWeeklyReport(); }
      }
      tickNewsTicker(dt);
    }

    updateScoreDisplay(dt);
    const hourOfDay = 6 + dayProgress * 18;
    const hh = String(Math.floor(hourOfDay)).padStart(2, '0');
    const mm = String(Math.floor((hourOfDay % 1) * 60)).padStart(2, '0');
    document.getElementById('timePhaseLabel').textContent = `${hh}:${mm} ${hourOfDay < 11 ? '오전 통근' : hourOfDay < 17 ? '주간 생활' : '퇴근·여가'}`;
    document.getElementById('clockArc').style.strokeDashoffset = (88 * (1 - (dayIdx + dayProgress) / 7)).toFixed(1);
    document.getElementById('dayText').textContent = days[dayIdx];

    ctx.clearRect(0, 0, W, H);
    drawRiverAndRoads(dt);
    drawZonesAndConditionalCoverages(dt);
    drawTransitNetworkAndStations(dt);
    drawTopZoneLabels();

    requestAnimationFrame(frame);
  }

  rebuildCohorts();
  recalculateAll();
  updateScoreDisplay(0.1);
  requestAnimationFrame(frame);
})();

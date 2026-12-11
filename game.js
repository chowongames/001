(() => {
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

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
    playPluck(idx = 0, dur = 0.36, type = 'sine', peak = 0.11) {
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
    playAutoMerge() {
      this.playPluck(2, 0.28, 'sine', 0.12);
      setTimeout(() => this.playPluck(4, 0.36, 'sine', 0.12), 75);
    }
    playTransferPrompt() {
      this.playPluck(3, 0.32, 'triangle', 0.11);
      setTimeout(() => this.playPluck(5, 0.42, 'triangle', 0.11), 85);
    }
    playWeekly() {
      [0, 2, 4, 7].forEach((n, i) => setTimeout(() => this.playPluck(n, 0.65, 'sine', 0.1), i * 75));
    }
    playCancel() { this.playPluck(1, 0.15, 'triangle', 0.06); }
    playTick() { this.playPluck(6, 0.06, 'sine', 0.04); }
  }
  const audio = new ProceduralAudio();

  // =========================================================================
  // 2. 고정 비율 월드 좌표계 (하단 패널 가림 방지 여백 + 휠 줌/빈공간 팬 지원)
  // =========================================================================
  const WORLD_W = 1600;
  const WORLD_H = 960;

  let W = 0, H = 0, DPR = 1;
  let baseScale = 1, baseOffX = 0, baseOffY = 0;
  let camZoom = 1.0, camPanX = 0, camPanY = 0;

  function updateViewTransform() {
    const padX = 28;
    const padTop = W <= 1040 ? 136 : 96;
    // 하단 노선 편성창 + 팔레트 높이를 항상 확보해 하단 권역이 가려지지 않도록 고정
    const padBottom = 228;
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
    return {
      x: cx + (wx - WORLD_W / 2) * getScale() + camPanX,
      y: cy + (wy - WORLD_H / 2) * getScale() + camPanY
    };
  };
  const toWorld = (px, py) => {
    const cx = baseOffX + (WORLD_W / 2) * baseScale;
    const cy = baseOffY + (WORLD_H / 2) * baseScale;
    const sc = getScale();
    return {
      wx: (px - cx - camPanX) / sc + WORLD_W / 2,
      wy: (py - cy - camPanY) / sc + WORLD_H / 2
    };
  };

  // =========================================================================
  // 3. 기하학 & 유기적 비정형 다각형 유틸
  // =========================================================================
  function distToSegment(px, py, ax, ay, bx, by) {
    const abx = bx - ax, aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    let t = 0;
    if (lenSq > 0) t = Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq));
    const projX = ax + t * abx, projY = ay + t * aby;
    return { dist: Math.hypot(px - projX, py - projY), t, projX, projY };
  }

  function pointInPolygon(wx, wy, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].wx, yi = poly[i].wy;
      const xj = poly[j].wx, yj = poly[j].wy;
      const hit = ((yi > wy) !== (yj > wy)) && (wx < (xj - xi) * (wy - yi) / ((yj - yi) || 1e-9) + xi);
      if (hit) inside = !inside;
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
    if (poly.length === 0) return { wx: 0, wy: 0 };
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
    const dx = zone.wx - bestPt.wx, dy = zone.wy - bestPt.wy;
    const len = Math.hypot(dx, dy) || 1;
    return { wx: bestPt.wx + (dx / len) * 14, wy: bestPt.wy + (dy / len) * 14 };
  }

  function normalizeAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  // 자연 발생적 권역 확장(타 권역과 강을 피하는 방향 자동 탐색)
  function autoExpandZoneOrganically(zone) {
    let bestPoly = null;
    let bestScore = -Infinity;
    const angleCount = 12;

    for (let k = 0; k < angleCount; k++) {
      const ang = (k / angleCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
      const sigma = 0.50;
      const push = 82;
      const candidate = zone.polygon.map(v => {
        const vx = v.wx - zone.wx, vy = v.wy - zone.wy;
        const dAng = normalizeAngle(Math.atan2(vy, vx) - ang);
        const w = Math.exp(-(dAng * dAng) / (2 * sigma * sigma));
        const vLen = Math.hypot(vx, vy) || 1;
        return {
          wx: Math.max(32, Math.min(WORLD_W - 32, v.wx + (vx / vLen) * push * w)),
          wy: Math.max(46, Math.min(WORLD_H - 46, v.wy + (vy / vLen) * push * w))
        };
      });

      // 스무딩 1회
      const n = candidate.length;
      const smooth = candidate.map((p, i) => {
        const prev = candidate[(i - 1 + n) % n], next = candidate[(i + 1) % n];
        return { wx: p.wx * 0.76 + (prev.wx + next.wx) * 0.12, wy: p.wy * 0.76 + (prev.wy + next.wy) * 0.12 };
      });

      // 타 권역 침범 및 강(wx≈1075) 침범 감점
      let penalty = 0;
      zones.filter(o => o.unlocked && o.id !== zone.id).forEach(other => {
        smooth.forEach(pt => { if (pointInPolygon(pt.wx, pt.wy, other.polygon)) penalty += 500; });
      });
      smooth.forEach(pt => {
        if (Math.abs(pt.wx - 1075) < 42) penalty += 300;
        if (pt.wx < 45 || pt.wx > WORLD_W - 45 || pt.wy < 55 || pt.wy > WORLD_H - 55) penalty += 220;
      });

      const gain = polygonArea(smooth) - polygonArea(zone.polygon);
      const score = gain - penalty + Math.random() * 600;
      if (score > bestScore) { bestScore = score; bestPoly = smooth; }
    }

    if (bestPoly) {
      const oldArea = polygonArea(zone.polygon);
      const newArea = polygonArea(bestPoly);
      const growRatio = Math.max(1.08, newArea / Math.max(1, oldArea));
      zone.polygon = bestPoly;
      const nc = polygonCentroid(bestPoly);
      if (pointInPolygon(nc.wx, nc.wy, bestPoly)) { zone.wx = nc.wx; zone.wy = nc.wy; }
      zone.basePop = Math.round(zone.basePop * (0.45 + 0.55 * growRatio));
      zone.expandCount++;
      buildZoneSampleGrid(zone);
    }
  }

  // =========================================================================
  // 4. 3대 수단 정의, 타이트한 노선 허용량(Allowance), 정류장 자동 명명 규칙
  // =========================================================================
  const MODE_CONFIG = {
    VILLAGE: {
      label: '마을버스',
      superMode: 'BUS',
      coverageR: 72,
      capPerHour: 1800,
      defaultHeadway: 12,
      defaultFare: 1200,
      palette: ['#16a34a', '#22c55e', '#10b981', '#65a30d', '#0d9488'],
      physics: { vMax: 150, dOpt: 170, tBase: 0.9, gamma: 0.5, t0: 0.4, alpha: 0.0009, beta: 1.6 }
    },
    TRUNK: {
      label: '간선버스',
      superMode: 'BUS',
      coverageR: 98,
      capPerHour: 3000,
      defaultHeadway: 9,
      defaultFare: 1500,
      palette: ['#2563eb', '#0284c7', '#4f46e5', '#0891b2', '#1d4ed8'],
      physics: { vMax: 205, dOpt: 280, tBase: 1.35, gamma: 0.85, t0: 0.45, alpha: 0.00075, beta: 1.8 }
    },
    SUBWAY: {
      label: '지하철',
      superMode: 'SUBWAY',
      coverageR: 136,
      capPerHour: 7200,
      defaultHeadway: 6,
      defaultFare: 1700,
      palette: ['#f97316', '#9333ea', '#e11d48', '#ca8a04', '#dc2626'],
      physics: { vMax: 350, dOpt: 400, tBase: 2.1, gamma: 1.6, t0: 0.55, alpha: 0.00045, beta: 2.2 }
    }
  };

  // 수단별 보유 노선 상한선 (초기 타이트 설정: 마을 2 / 간선 1 / 지하철 0 -> 주간 성장 시 획득)
  const lineAllowance = { VILLAGE: 2, TRUNK: 1, SUBWAY: 0 };

  function getRemainingAllowance(modeKey) {
    const used = transitLines.filter(l => l.modeKey === modeKey).length;
    return Math.max(0, lineAllowance[modeKey] - used);
  }

  // 정류장 고유명 풀 (랜덤 배정 후 사용자 자유 수정 가능)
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
      if (!used.has(cand)) {
        namePoolCursor = (namePoolCursor + i + 1) % STATION_NAME_POOL.length;
        return cand;
      }
    }
    const z = zoneId ? getZone(zoneId) : null;
    return `${z ? z.name : '교차'}${stationSeq}`;
  }

  // ★ 정류장 후부요소 강제 규칙 (수정 불가, 정차 노선 구성에 따라 자동 갱신)
  function getStationSuffix(station) {
    const stLines = station.lines.map(lid => transitLines.find(l => l.id === lid)).filter(Boolean);
    const hasSubway = stLines.some(l => l.modeKey === 'SUBWAY');
    const hasTrunk = stLines.some(l => l.modeKey === 'TRUNK');
    const hasVillage = stLines.some(l => l.modeKey === 'VILLAGE');

    if (hasSubway) {
      return (hasTrunk || hasVillage) ? '역(환승정류장)' : '역';
    }
    if (hasTrunk) return '버스정류장';
    return '마을버스정류장';
  }

  function getStationFullName(station) {
    return `${station.baseName}${getStationSuffix(station)}`;
  }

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

  // 지역별 고유 특성(trait)을 지닌 비정형 권역 정의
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
    const b = getZoneBounds(zone);
    const pts = [];
    const steps = 14;
    for (let ix = 0; ix < steps; ix++) {
      for (let iy = 0; iy < steps; iy++) {
        const wx = b.minX + ((ix + 0.5) / steps) * (b.maxX - b.minX);
        const wy = b.minY + ((iy + 0.5) / steps) * (b.maxY - b.minY);
        if (pointInPolygon(wx, wy, zone.polygon)) pts.push({ wx, wy });
      }
    }
    if (pts.length === 0) pts.push({ wx: zone.wx, wy: zone.wy });
    zone.samplePoints = pts;
  }

  const zones = rawZoneDefs.map(def => {
    const flexPoly = createFlexibleZonePolygon(def.rawPoly, 44);
    const c = polygonCentroid(flexPoly);
    const safeC = pointInPolygon(c.wx, c.wy, flexPoly) ? c : def.rawPoly[0];
    const z = {
      ...def, polygon: flexPoly, wx: safeC.wx, wy: safeC.wy,
      expandCount: 0, samplePoints: [], coveredPct: 0,
      labelBox: { x: 0, y: 0, w: 0, h: 0 }
    };
    buildZoneSampleGrid(z);
    return z;
  });
  const getZone = id => zones.find(z => z.id === id);

  function evaluateZoneCircularCoverage(zone, extraGhost = null) {
    const activeStops = stations
      .filter(s => s.zoneId === zone.id && s.lines.some(lid => transitLines.find(l => l.id === lid)))
      .map(s => ({ id: s.id, wx: s.wx, wy: s.wy, rWorld: getStationCoverageRadiusWorld(s) }));

    if (extraGhost) {
      activeStops.push({ id: extraGhost.id || 'GHOST', wx: extraGhost.wx, wy: extraGhost.wy, rWorld: extraGhost.rWorld });
    }

    const counts = {};
    activeStops.forEach(s => counts[s.id] = 0);
    let coveredCount = 0;

    for (const pt of zone.samplePoints) {
      let bestId = null, bestNorm = Infinity;
      for (const st of activeStops) {
        const d = Math.hypot(pt.wx - st.wx, pt.wy - st.wy);
        if (d <= st.rWorld) {
          const nd = d / st.rWorld;
          if (nd < bestNorm) { bestNorm = nd; bestId = st.id; }
        }
      }
      if (bestId !== null) { counts[bestId]++; coveredCount++; }
    }

    const total = Math.max(1, zone.samplePoints.length);
    const stationShares = {};
    Object.keys(counts).forEach(id => stationShares[id] = counts[id] / total);
    return {
      coveredRatio: coveredCount / total,
      uncoveredRatio: Math.max(0, 1 - coveredCount / total),
      stationShares
    };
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
    laneOffset: (i % 2 === 0 ? -3.4 : 3.4), baseSpd: 0.11 + (i % 5) * 0.012
  }));

  const walkParticles = Array.from({ length: 56 }, (_, i) => ({
    ang: (i * 2.39996) % (Math.PI * 2), t: (i * 0.17) % 1, spd: 0.24 + (i % 4) * 0.05
  }));

  let stations = [
    { id: 'ST_1', baseName: '솔밭', zoneId: 'RES1', wx: 295, wy: 215, lines: ['L1'], queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유' },
    { id: 'ST_2', baseName: '새빛', zoneId: 'COM1', wx: 815, wy: 460, lines: ['L1'], queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유' }
  ];
  namePoolCursor = 2;
  let stationSeq = 3;
  let lineSeq = 2;

  let transitLines = [
    {
      id: 'L1', name: '마을 01', modeKey: 'VILLAGE', superMode: 'BUS',
      color: MODE_CONFIG.VILLAGE.palette[0], capPerHour: MODE_CONFIG.VILLAGE.capPerHour,
      stationIds: ['ST_1', 'ST_2'], headway: 14, fare: 1500,
      segTravelMin: {}, segLoad: {}, stopDwellSec: {}, vehicles: [],
      dailyRiders: 0, popularityPct: 100, peakLoad: 0.4, congestionLabel: '여유'
    }
  ];

  function createNewTransitLine(modeKey) {
    const cfg = MODE_CONFIG[modeKey];
    if (getRemainingAllowance(modeKey) <= 0) {
      showToast(`${cfg.label} 추가 가능 노선이 없습니다. 도시 성장 후 주간 정산에서 확보하세요.`);
      return;
    }
    const existingOfMode = transitLines.filter(l => l.modeKey === modeKey);
    const usedColors = new Set(existingOfMode.map(l => l.color));
    const color = cfg.palette.find(c => !usedColors.has(c)) || cfg.palette[existingOfMode.length % cfg.palette.length];
    const num = String(existingOfMode.length + 1).padStart(2, '0');
    const prefix = modeKey === 'VILLAGE' ? '마을' : modeKey === 'TRUNK' ? '간선' : '';

    const newLine = {
      id: `L${lineSeq++}`,
      name: modeKey === 'SUBWAY' ? `${existingOfMode.length + 1}호선` : `${prefix} ${num}`,
      modeKey, superMode: cfg.superMode, color, capPerHour: cfg.capPerHour,
      stationIds: [], headway: cfg.defaultHeadway, fare: cfg.defaultFare,
      segTravelMin: {}, segLoad: {}, stopDwellSec: {}, vehicles: [],
      dailyRiders: 0, popularityPct: 0, peakLoad: 0, congestionLabel: '대기'
    };

    transitLines.push(newLine);
    selectedLineId = newLine.id;
    selectedStationId = null;
    audio.playPluck(4, 0.3);
    openLinePanel();
    syncUI();
    showToast(`[${newLine.name}] 개설! 권역이나 기존 정류장을 클릭해 노선을 연결하세요.`);
  }

  function deleteTransitLine(lineId) {
    if (transitLines.length <= 1) {
      showToast('최소 1개의 노선은 유지되어야 합니다.');
      return;
    }
    const line = transitLines.find(l => l.id === lineId);
    if (!line) return;
    line.stationIds.forEach(stId => {
      const st = stations.find(s => s.id === stId);
      if (st) {
        st.lines = st.lines.filter(id => id !== lineId);
        cleanupOrphanStation(stId);
      }
    });
    transitLines = transitLines.filter(l => l.id !== lineId);
    if (selectedLineId === lineId) selectedLineId = null;
    audio.playCancel();
    openLinePanel();
    rebuildCohorts();
    recalculateAll();
    showToast(`[${line.name}] 노선을 삭제했습니다. (노선권 반환됨)`);
  }

  const CATEGORY_WEIGHT = { RESIDENTIAL: 0.55, COMMERCIAL: 1.35, BUSINESS: 1.65, MIXED: 2.05 };
  let globalBusSpeedRatio = 0.62;
  let pendingTransfer = null;

  // =========================================================================
  // 5. 동심원 코호트, 노선/정류장 상세 통계, 심시티4 뉴스 티커, 시차 스코어링
  // =========================================================================
  let cohorts = [];
  let activeFlowGroups = [];
  let highlightedFlowId = null;
  let pinnedFlowId = null;
  let flowFilterLineId = null;

  function rebuildCohorts() {
    const nextCohorts = [];
    zones.filter(z => z.unlocked).forEach(z => {
      const cov = evaluateZoneCircularCoverage(z);
      z.coveredPct = Math.round(cov.coveredRatio * 100);
      if (z.category !== 'RESIDENTIAL' && z.category !== 'MIXED') return;
      const totalZonePop = Math.round(z.basePop * (1 + (z.level - 1) * 0.28));

      Object.entries(cov.stationShares).forEach(([stId, share]) => {
        if (share <= 0.005) return;
        nextCohorts.push({
          id: `${z.id}_${stId}`, homeZoneId: z.id, homeStationId: stId,
          citizens: Math.round(totalZonePop * share),
          transitShare: 0.65, avgCommuteMin: 28, transitSat: 0.62, lifeSat: 0.58, reachableCount: 1
        });
      });

      if (cov.uncoveredRatio > 0.02) {
        nextCohorts.push({
          id: `${z.id}_UNCOVERED`, homeZoneId: z.id, homeStationId: null,
          citizens: Math.round(totalZonePop * cov.uncoveredRatio),
          transitShare: 0.0, avgCommuteMin: 55, transitSat: 0.22, lifeSat: 0.34, reachableCount: 0
        });
      }
    });
    cohorts = nextCohorts;
  }

  let targetScore = { grandTotal: 2640, totalPop: 2400, transitScore: 1340, transitPct: 56, lifeScore: 1300, lifePct: 54 };
  let displayScore = { ...targetScore };
  let scoreDelayTimer = 0;
  let scoreInitialized = false;
  const domScoreCache = { grand: -1, pop: -1, transit: -1, transitPct: -1, life: -1, lifePct: -1 };

  function updateScoreDisplay(dt) {
    if (scoreDelayTimer > 0) {
      scoreDelayTimer = Math.max(0, scoreDelayTimer - dt);
    } else {
      const lerpFactor = Math.min(1, dt * 1.35);
      ['grandTotal', 'totalPop', 'transitScore', 'transitPct', 'lifeScore', 'lifePct'].forEach(k => {
        const diff = targetScore[k] - displayScore[k];
        if (Math.abs(diff) < 0.4) displayScore[k] = targetScore[k];
        else displayScore[k] += diff * lerpFactor;
      });
    }

    const rGrand = Math.round(displayScore.grandTotal);
    const rPop = Math.round(displayScore.totalPop);
    const rTransit = Math.round(displayScore.transitScore);
    const rTransitPct = Math.round(displayScore.transitPct);
    const rLife = Math.round(displayScore.lifeScore);
    const rLifePct = Math.round(displayScore.lifePct);

    if (rGrand !== domScoreCache.grand) { domScoreCache.grand = rGrand; document.getElementById('grandScoreVal').textContent = rGrand.toLocaleString(); }
    if (rPop !== domScoreCache.pop) { domScoreCache.pop = rPop; document.getElementById('popMetricVal').textContent = rPop.toLocaleString(); }
    if (rTransit !== domScoreCache.transit) { domScoreCache.transit = rTransit; document.getElementById('transitScoreVal').textContent = rTransit.toLocaleString(); }
    if (rTransitPct !== domScoreCache.transitPct) { domScoreCache.transitPct = rTransitPct; document.getElementById('transitPctVal').textContent = `(${rTransitPct}%)`; }
    if (rLife !== domScoreCache.life) { domScoreCache.life = rLife; document.getElementById('lifeScoreVal').textContent = rLife.toLocaleString(); }
    if (rLifePct !== domScoreCache.lifePct) { domScoreCache.lifePct = rLifePct; document.getElementById('lifePctVal').textContent = `(${rLifePct}%)`; }

    const grandEl = document.getElementById('grandScoreVal');
    const arrowEl = document.getElementById('trendArrow');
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

  // 심시티4 스타일 1줄 뉴스 티커 시스템
  let newsItems = [{ tag: '도시 뉴스', cls: '', text: '첫 대중교통 노선이 개통되어 시민들이 출퇴근을 시작했습니다.' }];
  let newsIdx = 0;
  let newsTimer = 0;
  let priorityNews = null;

  function pushPriorityNews(tag, cls, text) {
    priorityNews = { tag, cls, text };
    renderNewsBanner(priorityNews);
    newsTimer = -3.0; // 우선 뉴스는 좀 더 오래 노출
  }

  function renderNewsBanner(item) {
    const tagEl = document.getElementById('newsTickerTag');
    const txtEl = document.getElementById('newsTickerText');
    tagEl.textContent = item.tag;
    tagEl.className = 'news-tag' + (item.cls ? ` ${item.cls}` : '');
    txtEl.style.opacity = '0.25';
    setTimeout(() => {
      txtEl.textContent = item.text;
      txtEl.style.opacity = '1';
    }, 120);
  }

  function rebuildNewsTickerPool() {
    const pool = [];

    // 1) 요금 불만
    transitLines.filter(l => l.stationIds.length >= 2 && l.fare >= 2000).forEach(l => {
      const z = zones.find(x => x.unlocked && x.category === 'RESIDENTIAL') || zones[0];
      pool.push({
        tag: '요금 불만', cls: 'warn',
        text: `${z.name} 주민들이 [${l.name}]의 요금(${l.fare.toLocaleString()}원)이 너무 비싸다고 아우성입니다.`
      });
    });

    // 2) 노선 과밀 혼잡
    transitLines.filter(l => l.stationIds.length >= 2 && l.peakLoad >= 1.1).forEach(l => {
      pool.push({
        tag: '혼잡 경보', cls: 'alert',
        text: `[${l.name}] 노선에 승객이 너무 몰려 아침 출퇴근길이 극심한 혼잡을 빚고 있습니다.`
      });
    });

    // 3) 정류장 혼잡
    const busySt = [...stations].sort((a, b) => b.queueLoad - a.queueLoad)[0];
    if (busySt && busySt.queueLoad >= 1100) {
      pool.push({
        tag: '정류장 과밀', cls: 'warn',
        text: `[${getStationFullName(busySt)}]에 대기 인파가 몰려 환승 및 승차가 지연되고 있습니다.`
      });
    }

    // 4) 동심원 커버리지 음영 민원
    zones.filter(z => z.unlocked && (z.category === 'RESIDENTIAL' || z.category === 'MIXED') && z.coveredPct < 58).forEach(z => {
      pool.push({
        tag: '교통 민원', cls: 'warn',
        text: `${z.name} 외곽 주민들이 정류장이 너무 멀어(커버리지 ${z.coveredPct}%) 자가용 출근을 택하고 있습니다.`
      });
    });

    // 5) 도로 정체 <-> 버스 속도
    if (globalBusSpeedRatio < 0.68) {
      pool.push({
        tag: '도로 정체', cls: 'alert',
        text: '자가용 통행량 증가로 간선도로가 정체되면서 시내버스 운행 속도가 크게 떨어졌습니다.'
      });
    } else if (globalBusSpeedRatio >= 0.98 && targetScore.transitPct >= 68) {
      pool.push({
        tag: '교통 호평', cls: 'good',
        text: '대중교통 분담률이 높아져 도로 정체가 눈에 띄게 해소되고 버스 통행이 매우 쾌적합니다.'
      });
    }

    // 6) 인기 노선 호평
    const topLine = [...transitLines].sort((a, b) => b.dailyRiders - a.dailyRiders)[0];
    if (topLine && topLine.dailyRiders >= 400 && topLine.peakLoad < 1.05) {
      pool.push({
        tag: '시민 호평', cls: 'good',
        text: `[${topLine.name}] 노선이 하루 ${topLine.dailyRiders.toLocaleString()}명의 발이 되며 높은 호응을 얻고 있습니다.`
      });
    }

    if (pool.length === 0) {
      pool.push({
        tag: '도시 소식', cls: '',
        text: `현재 도시 인구 ${targetScore.totalPop.toLocaleString()}명이 안정적으로 일상 통행을 이어가고 있습니다.`
      });
    }
    newsItems = pool;
  }

  function tickNewsTicker(dt) {
    newsTimer += dt;
    if (newsTimer >= 5.5) {
      newsTimer = 0;
      priorityNews = null;
      if (newsItems.length > 0) {
        newsIdx = (newsIdx + 1) % newsItems.length;
        renderNewsBanner(newsItems[newsIdx]);
      }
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
    const dwellMin = p.t0 + p.alpha * boardingCount * crowdMult;
    return { totalMin: cruiseMin + accelLoss + dwellMin, dwellMin };
  }

  function findShortestTransitPath(startStationId, destZoneId, segTimesMap) {
    const startSt = stations.find(s => s.id === startStationId);
    if (!startSt || startSt.lines.length === 0) return null;

    const dist = {}, prev = {}, visited = new Set(), queue = [];

    startSt.lines.forEach(lid => {
      const l = transitLines.find(x => x.id === lid);
      if (!l || l.stationIds.length < 2) return;
      const key = `${startStationId}|${lid}`;
      const initTime = l.headway * 0.5 + 3.5;
      const initCost = initTime + l.fare / 260;
      dist[key] = { cost: initCost, minutes: initTime, fare: l.fare, transfers: 0, stopsTraversed: 0 };
      queue.push(key);
    });

    let bestGoalKey = null, bestGoalCost = Infinity;

    while (queue.length > 0) {
      queue.sort((a, b) => dist[a].cost - dist[b].cost);
      const uKey = queue.shift();
      if (visited.has(uKey)) continue;
      visited.add(uKey);

      const [uStId, uLineId] = uKey.split('|');
      const uSt = stations.find(s => s.id === uStId);
      const uLine = transitLines.find(l => l.id === uLineId);
      const uState = dist[uKey];
      if (!uSt || !uLine) continue;

      if (uSt.zoneId === destZoneId) {
        if (uState.cost < bestGoalCost) { bestGoalCost = uState.cost; bestGoalKey = uKey; }
        continue;
      }

      const idx = uLine.stationIds.indexOf(uStId);
      const neighbors = [];
      if (idx > 0) neighbors.push(uLine.stationIds[idx - 1]);
      if (idx >= 0 && idx < uLine.stationIds.length - 1) neighbors.push(uLine.stationIds[idx + 1]);

      neighbors.forEach(vStId => {
        const segMin = segTimesMap[`${uLineId}_${uStId}_${vStId}`] || 5;
        const vKey = `${vStId}|${uLineId}`;
        const nextCost = uState.cost + segMin;
        if (!dist[vKey] || nextCost < dist[vKey].cost) {
          dist[vKey] = {
            cost: nextCost, minutes: uState.minutes + segMin, fare: uState.fare,
            transfers: uState.transfers, stopsTraversed: uState.stopsTraversed + 1
          };
          prev[vKey] = { fromKey: uKey, type: 'RIDE', lineId: uLineId, fromSt: uStId, toSt: vStId };
          queue.push(vKey);
        }
      });

      if (uState.transfers < 2 && uSt.lines.length >= 2) {
        uSt.lines.forEach(nextLid => {
          if (nextLid === uLineId) return;
          const nextLine = transitLines.find(l => l.id === nextLid);
          if (!nextLine || nextLine.stationIds.length < 2) return;
          const crossPenalty = nextLine.superMode === uLine.superMode ? 2.0 : 3.0;
          const waitMin = nextLine.headway * 0.5 + crossPenalty;
          const nextFare = Math.max(uState.fare, nextLine.fare) + 100;
          const nextCost = uState.cost + waitMin + (nextFare - uState.fare) / 260;
          const vKey = `${uStId}|${nextLid}`;
          if (!dist[vKey] || nextCost < dist[vKey].cost) {
            dist[vKey] = {
              cost: nextCost, minutes: uState.minutes + waitMin, fare: nextFare,
              transfers: uState.transfers + 1, stopsTraversed: uState.stopsTraversed
            };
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
      const desiredCount = Math.max(1, Math.min(4, Math.round(22 / l.headway)));
      while (l.vehicles.length < desiredCount) {
        const idx = l.vehicles.length;
        l.vehicles.push({
          segIdx: Math.min(l.stationIds.length - 2, idx % Math.max(1, l.stationIds.length - 1)),
          dir: idx % 2 === 0 ? 1 : -1,
          t: (idx * 0.31) % 1,
          dwellTimer: 0, px: 0, py: 0
        });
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
      const mu = CATEGORY_WEIGHT[z.category] || 1.0;
      zoneAttr[z.id] = mu * Math.pow(z.level, 1.5) * (1 + 0.14 * Math.max(0, linesHere.size - 1));
    });

    let linkFlows = {}, stopBoardings = {}, segTimesMap = {}, flowGroupAccumulator = {};
    let lineRiderCounts = {}, stRiderCounts = {};

    for (let pass = 0; pass < 2; pass++) {
      segTimesMap = {};
      transitLines.filter(l => l.stationIds.length >= 2).forEach(l => {
        const hourlyCap = l.capPerHour * (10 / l.headway);
        let peakL = 0;
        for (let i = 0; i < l.stationIds.length - 1; i++) {
          const sA = stations.find(s => s.id === l.stationIds[i]);
          const sB = stations.find(s => s.id === l.stationIds[i + 1]);
          if (!sA || !sB) continue;

          const qF = linkFlows[`${l.id}_${sA.id}_${sB.id}`] || 0;
          const lfF = pass === 0 ? 0.6 : qF / Math.max(350, hourlyCap);
          const bA = stopBoardings[`${l.id}_${sA.id}`] || 0;
          const resF = calcSegmentMinutes(l, sA, sB, bA, lfF, globalBusSpeedRatio);
          segTimesMap[`${l.id}_${sA.id}_${sB.id}`] = resF.totalMin;
          l.segTravelMin[`${sA.id}_${sB.id}`] = resF.totalMin;
          l.segLoad[`${sA.id}_${sB.id}`] = lfF;

          const qB = linkFlows[`${l.id}_${sB.id}_${sA.id}`] || 0;
          const lfB = pass === 0 ? 0.6 : qB / Math.max(350, hourlyCap);
          const bB = stopBoardings[`${l.id}_${sB.id}`] || 0;
          const resB = calcSegmentMinutes(l, sB, sA, bB, lfB, globalBusSpeedRatio);
          segTimesMap[`${l.id}_${sB.id}_${sA.id}`] = resB.totalMin;
          l.segTravelMin[`${sB.id}_${sA.id}`] = resB.totalMin;
          l.segLoad[`${sB.id}_${sA.id}`] = lfB;

          peakL = Math.max(peakL, lfF, lfB);
          l.stopDwellSec[sA.id] = Math.min(2.4, 0.24 + resF.dwellMin * 0.30);
          l.stopDwellSec[sB.id] = Math.min(2.4, 0.24 + resB.dwellMin * 0.30);
        }
        l.peakLoad = peakL;
      });

      const nextLinkFlows = {}, nextStopBoardings = {};
      arterialRoads.forEach(r => r.carVol = 0);
      stations.forEach(s => s.queueLoad = 0);
      if (pass === 1) { flowGroupAccumulator = {}; lineRiderCounts = {}; stRiderCounts = {}; }

      cohorts.forEach(c => {
        const homeZ = getZone(c.homeZoneId);
        const candidates = unlockedZones
          .filter(z => z.id !== c.homeZoneId)
          .map(destZ => {
            const path = c.homeStationId ? findShortestTransitPath(c.homeStationId, destZ.id, segTimesMap) : null;
            const W = zoneAttr[destZ.id] || 1;
            const effCost = path ? path.cost : 85;
            const utility = W * Math.exp(-0.032 * effCost);
            return { destZ, path, utility };
          });

        const totalUtil = candidates.reduce((s, x) => s + x.utility, 0) || 1;
        const reachableZones = candidates.filter(x => x.path !== null).length;

        let weightedMin = 0, weightedShare = 0, weightedTransitSat = 0, weightedLifeSat = 0;

        candidates.forEach(item => {
          const prob = item.utility / totalUtil;
          const subFlow = c.citizens * prob;
          const geoDist = Math.hypot(homeZ.wx - item.destZ.wx, homeZ.wy - item.destZ.wy);
          const idealMin = 10 + (geoDist / 1200) * 34;

          let min = idealMin * 2.1, fare = 2800, share = 0.0, tSat = 0.20, lSat = 0.30;

          if (item.path) {
            min = item.path.minutes;
            fare = item.path.fare;
            const delayRatio = min / Math.max(10, idealMin);
            const farePen = Math.max(0, (fare - 1350) / 1000) * 0.22;
            const fareBon = Math.max(0, (1350 - fare) / 1000) * 0.14;
            const timePen = Math.max(0, delayRatio - 1.05) * 0.24;
            share = Math.max(0.20, Math.min(0.96, 0.85 - farePen + fareBon - timePen));

            let pathMaxLoad = 0;
            const transitUsers = subFlow * share * (delayRatio <= 1.25 ? 1.18 : 1.0);
            const usedLinesInPath = new Set();

            item.path.segments.forEach((seg, sIdx) => {
              const sk = `${seg.lineId}_${seg.fromSt}_${seg.toSt}`;
              nextLinkFlows[sk] = (nextLinkFlows[sk] || 0) + transitUsers;
              usedLinesInPath.add(seg.lineId);

              const isBoardOrTransfer = (sIdx === 0) || (item.path.segments[sIdx - 1].lineId !== seg.lineId);
              if (isBoardOrTransfer) {
                const bk = `${seg.lineId}_${seg.fromSt}`;
                nextStopBoardings[bk] = (nextStopBoardings[bk] || 0) + transitUsers;
                const stObj = stations.find(s => s.id === seg.fromSt);
                if (stObj) stObj.queueLoad += transitUsers;
                if (pass === 1) stRiderCounts[seg.fromSt] = (stRiderCounts[seg.fromSt] || 0) + transitUsers;
              }
              if (pass === 1 && sIdx === item.path.segments.length - 1) {
                stRiderCounts[seg.toSt] = (stRiderCounts[seg.toSt] || 0) + transitUsers;
              }

              const lineObj = transitLines.find(l => l.id === seg.lineId);
              const lf = (lineObj && lineObj.segLoad[`${seg.fromSt}_${seg.toSt}`]) || 0.6;
              if (lf > pathMaxLoad) pathMaxLoad = lf;
            });

            if (pass === 1) {
              usedLinesInPath.forEach(lid => { lineRiderCounts[lid] = (lineRiderCounts[lid] || 0) + transitUsers; });
            }

            const crowdPen = Math.min(0.26, Math.max(0, pathMaxLoad - 1.15) * 0.18);
            const effSat = Math.max(0.32, Math.min(1.0, 1.0 - Math.max(0, delayRatio - 0.95) * 0.34));
            tSat = Math.max(0.22, Math.min(1.0, effSat - farePen * 0.65 - crowdPen));

            const leisureBonus = (delayRatio <= 1.25 && share >= 0.55) ? 0.18 : (delayRatio <= 1.55 ? 0.06 : -0.05);
            const destLevelBonus = (item.destZ.level - 1) * 0.04;
            lSat = Math.max(0.25, Math.min(1.0, 0.56 + leisureBonus + destLevelBonus));

            if (pass === 1 && transitUsers >= 25) {
              const lineSeq = [];
              item.path.segments.forEach(seg => {
                if (lineSeq[lineSeq.length - 1] !== seg.lineId) lineSeq.push(seg.lineId);
              });
              const gKey = `${c.homeZoneId}_${item.destZ.id}_${lineSeq.join('>')}`;
              if (!flowGroupAccumulator[gKey]) {
                flowGroupAccumulator[gKey] = {
                  id: gKey, type: 'TRANSIT', fromZoneId: c.homeZoneId, toZoneId: item.destZ.id,
                  lineSeq, riders: 0, minWeighted: 0, satWeighted: 0, segments: item.path.segments
                };
              }
              flowGroupAccumulator[gKey].riders += transitUsers;
              flowGroupAccumulator[gKey].minWeighted += min * transitUsers;
              flowGroupAccumulator[gKey].satWeighted += tSat * transitUsers;
            }
          }

          const carUsers = subFlow * (1 - share);
          const matchedRoad = arterialRoads.find(
            r => (r.zA === c.homeZoneId && r.zB === item.destZ.id) || (r.zB === c.homeZoneId && r.zA === item.destZ.id)
          ) || arterialRoads[0];
          matchedRoad.carVol += carUsers;

          if (pass === 1 && carUsers >= 60) {
            const reason = c.homeStationId ? '요금·배차 이탈' : '동심원 커버리지 밖';
            const cKey = `CAR_${c.homeZoneId}_${item.destZ.id}_${c.homeStationId ? 'OPT' : 'OUT'}`;
            if (!flowGroupAccumulator[cKey]) {
              flowGroupAccumulator[cKey] = {
                id: cKey, type: 'CAR', fromZoneId: c.homeZoneId, toZoneId: item.destZ.id,
                lineSeq: [], reason, riders: 0, minWeighted: 0, satWeighted: 0, roadId: matchedRoad.id
              };
            }
            flowGroupAccumulator[cKey].riders += carUsers;
            flowGroupAccumulator[cKey].minWeighted += (idealMin * 1.65) * carUsers;
            flowGroupAccumulator[cKey].satWeighted += 0.25 * carUsers;
          }

          weightedMin += min * prob;
          weightedShare += share * prob;
          weightedTransitSat += tSat * prob;
          weightedLifeSat += lSat * prob;
        });

        const diversityBonus = Math.max(0, reachableZones - 1) * 0.09;
        c.reachableCount = reachableZones;
        c.avgCommuteMin = Math.round(weightedMin);
        c.transitShare = weightedShare;
        c.transitSat = Math.min(1.0, weightedTransitSat + Math.max(0, reachableZones - 1) * 0.04);
        c.lifeSat = Math.min(1.0, weightedLifeSat + diversityBonus);
      });

      let avgRoadSpeed = 0, activeRoadCount = 0;
      arterialRoads.forEach(r => {
        if (getZone(r.zA).unlocked && getZone(r.zB).unlocked) {
          const rho = r.carVol / r.cap;
          r.speedRatio = Math.max(0.32, Math.min(1.22, 1.22 / (1 + 1.45 * Math.pow(rho, 2.0))));
          avgRoadSpeed += r.speedRatio;
          activeRoadCount++;
        } else {
          r.speedRatio = 1.0;
        }
      });

      const targetBusSpeed = activeRoadCount > 0 ? avgRoadSpeed / activeRoadCount : 1.0;
      globalBusSpeedRatio = pass === 0 ? (globalBusSpeedRatio * 0.35 + targetBusSpeed * 0.65) : targetBusSpeed;

      linkFlows = nextLinkFlows;
      stopBoardings = nextStopBoardings;
    }

    // 노선별 통계 집계 (이용객, 인기도 %, 혼잡도)
    const totalLineRidersSum = Object.values(lineRiderCounts).reduce((a, b) => a + b, 0) || 1;
    transitLines.forEach(l => {
      l.dailyRiders = Math.round(lineRiderCounts[l.id] || 0);
      l.popularityPct = l.stationIds.length < 2 ? 0 : Math.min(100, Math.round((l.dailyRiders / totalLineRidersSum) * 100));
      l.congestionLabel = l.stationIds.length < 2 ? '미개통' : formatCongestionLabel(l.peakLoad);
    });

    // 정류장별 통계 집계 (이용객, 인기도 등급, 혼잡도 등급)
    const maxStRiders = Math.max(1, ...Object.values(stRiderCounts));
    stations.forEach(st => {
      st.dailyRiders = Math.round(stRiderCounts[st.id] || 0);
      const popRatio = st.dailyRiders / maxStRiders;
      st.popularityLabel = st.dailyRiders < 50 ? '한산'
        : popRatio >= 0.78 ? '최고 인기'
        : popRatio >= 0.45 ? '인기 높음'
        : '보통';

      const capSum = st.lines.reduce((acc, lid) => {
        const l = transitLines.find(x => x.id === lid);
        return acc + (l ? l.capPerHour * (10 / l.headway) : 0);
      }, 0);
      const stCongRatio = st.queueLoad / Math.max(400, capSum * 0.55);
      st.congestionLabel = formatCongestionLabel(stCongRatio);
    });

    activeFlowGroups = Object.values(flowGroupAccumulator)
      .map(g => ({
        ...g, riders: Math.round(g.riders),
        avgMin: Math.round(g.minWeighted / Math.max(1, g.riders)),
        avgSat: Math.round((g.satWeighted / Math.max(1, g.riders)) * 100)
      }))
      .sort((a, b) => (a.type !== b.type ? (a.type === 'TRANSIT' ? -1 : 1) : b.riders - a.riders));

    if (pinnedFlowId && !activeFlowGroups.some(g => g.id === pinnedFlowId)) {
      pinnedFlowId = null; highlightedFlowId = null;
    }

    const totalPop = cohorts.reduce((s, c) => s + c.citizens, 0);
    const rawTransitPts = cohorts.reduce((s, c) => s + c.citizens * c.transitSat, 0);
    const rawLifePts = cohorts.reduce((s, c) => s + c.citizens * c.lifeSat, 0);
    const avgReach = cohorts.reduce((s, c) => s + c.reachableCount * c.citizens, 0) / Math.max(1, totalPop);
    const networkSynergy = 1 + Math.max(0, avgReach - 1) * 0.16;

    const transitScore = Math.round(rawTransitPts * networkSynergy);
    const lifeScore = Math.round(rawLifePts * networkSynergy);

    const nextTarget = {
      grandTotal: transitScore + lifeScore, totalPop, transitScore,
      transitPct: Math.round((rawTransitPts / Math.max(1, totalPop)) * 100),
      lifeScore,
      lifePct: Math.round((rawLifePts / Math.max(1, totalPop)) * 100)
    };

    if (!scoreInitialized) {
      targetScore = { ...nextTarget };
      displayScore = { ...nextTarget };
      scoreInitialized = true;
    } else {
      if (Math.abs(nextTarget.grandTotal - targetScore.grandTotal) >= 3 || nextTarget.totalPop !== targetScore.totalPop) {
        scoreDelayTimer = 0.6;
      }
      targetScore = nextTarget;
    }

    rebuildNewsTickerPool();
    syncVehiclesForLines();
    syncUI();
  }

  // =========================================================================
  // 6. 주간 자동 도시 변동 이벤트 (만족도·성장률 연동) + 드문 2지선다 분기
  // =========================================================================
  let weekNum = 1, dayIdx = 0, dayProgress = 0, isPausedForWeekly = false;

  function triggerWeeklyReport() {
    isPausedForWeekly = true;
    audio.playWeekly();

    const avgSat = (targetScore.transitPct + targetScore.lifePct) / 2;
    const logs = [];
    const unlockedZones = zones.filter(z => z.unlocked);
    const lockedZones = zones.filter(z => !z.unlocked);

    // 1) 만족도·성장률 기반 자동 도시 변화 1건 강제 실행
    if (avgSat < 44) {
      const targetZ = unlockedZones.find(z => z.level > 1) || unlockedZones[0];
      if (targetZ.level > 1) targetZ.level--;
      targetZ.basePop = Math.max(1000, Math.round(targetZ.basePop * 0.90));
      const msg = `장기간의 교통 불편과 만족도 하락(${Math.round(avgSat)}%)으로 [${targetZ.name}]의 활력이 위축되어 인구가 감소했습니다.`;
      logs.push({ cls: '', text: msg });
      pushPriorityNews('도시 위축', 'alert', msg);
    } else {
      // 도시 상태 및 주차에 따른 자연스러운 도시 변동 선택
      const com = getZone('COM1');
      if (weekNum === 3 && lockedZones.length > 0 && avgSat >= 56) {
        const nz = lockedZones[0];
        nz.unlocked = true;
        const msg = `시 광역개발 정책과 안정적인 성장세 덕분에 강 동남쪽에 [${nz.name}](${nz.trait})가 새롭게 개발되었습니다.`;
        logs.push({ cls: '', text: msg });
        pushPriorityNews('신도시 개발', 'good', msg);
      } else if (weekNum === 4 && com.category === 'COMMERCIAL' && avgSat >= 55) {
        com.category = 'MIXED';
        if (com.name === '상업지') com.name = '복합 상업지';
        if (com.level < com.maxLevel) com.level++;
        const msg = `상권 유동인구 급증과 민간 투자 유입으로 [${com.name}]가 업무·문화 기능이 결합된 복합권역(Lv.${com.level})으로 전환되었습니다.`;
        logs.push({ cls: '', text: msg });
        pushPriorityNews('복합화', 'good', msg);
      } else if (weekNum >= 5 && lockedZones.length > 0 && Math.random() < 0.45 && avgSat >= 58) {
        const nz = lockedZones[0];
        nz.unlocked = true;
        const msg = `주변 지가 상승과 주거·산업 수요 확산으로 외곽에 [${nz.name}](${nz.trait}) 구역이 자연 발생했습니다.`;
        logs.push({ cls: '', text: msg });
        pushPriorityNews('신규 구역', 'good', msg);
      } else if (Math.random() < 0.55) {
        // 기존 권역 자연 면적 확장 (주거지 우선, 특성 반영)
        const resCands = unlockedZones.filter(z => z.category === 'RESIDENTIAL' || z.expandCount < 2);
        const targetZ = resCands[Math.floor(Math.random() * resCands.length)] || unlockedZones[0];
        autoExpandZoneOrganically(targetZ);
        const reasons = [
          '쾌적한 정주 여건이 입소문을 타며',
          '외곽 신규 아파트 단지가 잇따라 들어서며',
          '주변 생활 인프라 확충의 영향으로'
        ];
        const r = reasons[weekNum % reasons.length];
        const msg = `${r} [${targetZ.name}]의 권역 면적이 자연 확장되어 거주 인구가 늘었습니다.`;
        logs.push({ cls: '', text: msg });
        pushPriorityNews('권역 확장', 'good', msg);
      } else {
        // 기존 권역 고밀도 재개발
        const lowLvl = unlockedZones.filter(z => z.level < z.maxLevel);
        const targetZ = lowLvl[Math.floor(Math.random() * lowLvl.length)] || unlockedZones[0];
        if (targetZ.level < targetZ.maxLevel) targetZ.level++;
        const reasons = [
          '높은 대중교통 접근성과 지가 상승으로',
          '역세권 정비사업이 탄력을 받으며',
          '도심 내 상주·유동 수요가 몰리면서'
        ];
        const r = reasons[weekNum % reasons.length];
        const msg = `${r} [${targetZ.name}]가 고밀도 구역(Lv.${targetZ.level})으로 재개발되었습니다.`;
        logs.push({ cls: '', text: msg });
        pushPriorityNews('고밀화', 'good', msg);
      }
    }

    // 2) 수단별 신규 노선 허용량 지급 (주차 & 성장 연동, 타이트하게)
    let grantedText = '';
    if (weekNum === 1) {
      lineAllowance.VILLAGE++;
      grantedText = '🚌 신규 노선 허가: [마을버스 +1] 추가 개설 가능';
    } else if (weekNum === 2) {
      lineAllowance.TRUNK++;
      grantedText = '🚍 신규 노선 허가: [간선버스 +1] 추가 개설 가능';
    } else if (weekNum === 3) {
      lineAllowance.SUBWAY++;
      grantedText = '🚇 광역철도 예산 승인: [지하철 +1] 최초 개설 가능!';
    } else if (weekNum % 3 === 0) {
      lineAllowance.SUBWAY++;
      grantedText = '🚇 광역철도 증설 승인: [지하철 +1] 추가 개설 가능';
    } else if (weekNum % 2 === 0) {
      lineAllowance.TRUNK++;
      grantedText = '🚍 간선망 확충 승인: [간선버스 +1] 추가 개설 가능';
    } else {
      lineAllowance.VILLAGE++;
      grantedText = '🚌 지선망 확충 승인: [마을버스 +1] 추가 개설 가능';
    }
    logs.push({ cls: 'grant', text: grantedText });

    // 3) 아주 가끔(4주차, 7주차, 10주차 등 3주 주기) 둘 중 하나 정책 분기 제시
    const hasRareDilemma = (weekNum >= 4 && (weekNum - 4) % 3 === 0);

    document.getElementById('weeklyModalBadge').textContent = hasRareDilemma ? '특별 도시정책 심의' : '주간 자동 도시 리포트';
    document.getElementById('weeklyModalTitle').textContent = `${weekNum}주차 도시 변화 보고`;
    document.getElementById('weeklyModalSubtitle').textContent = hasRareDilemma
      ? '이번 주에는 시의회 특별 안건이 상정되었습니다. 두 방향 중 하나를 선택하세요.'
      : `현재 평균 만족도 ${Math.round(avgSat)}%를 반영해 도시가 자율적으로 변화했습니다.`;

    const logEl = document.getElementById('weeklyEventLog');
    logEl.innerHTML = logs.map(item => `<div class="event-log-item ${item.cls}">${item.text}</div>`).join('');

    const choicesEl = document.getElementById('weeklyChoiceCards');
    const confirmBtn = document.getElementById('btnWeeklyConfirm');

    if (hasRareDilemma) {
      choicesEl.style.display = 'grid';
      confirmBtn.style.display = 'none';
      const nextLocked = zones.find(z => !z.unlocked);

      const dilemmas = [
        {
          title: nextLocked ? `신도시 조기 착공 ([${nextLocked.name}])` : '광역 외곽 주거 대규모 확장',
          desc: nextLocked
            ? `정책 사업으로 [${nextLocked.name}]을(를) 즉시 개방하고 간선버스 노선권을 1개 추가 확보합니다.`
            : '기존 주거 권역을 크게 확장하고 간선버스 노선권을 1개 추가 확보합니다.',
          apply: () => {
            if (nextLocked) nextLocked.unlocked = true;
            else {
              const rz = zones.find(z => z.unlocked && z.category === 'RESIDENTIAL') || zones[0];
              autoExpandZoneOrganically(rz);
            }
            lineAllowance.TRUNK++;
            showToast('신규 광역 개발 및 간선버스 +1 허가 완료!');
          }
        },
        {
          title: '도심 압축 고밀화 & 지하철 투자',
          desc: '활성화된 핵심 권역들의 밀도를 한 단계 높이고(Lv.+1), 지하철 노선권을 1개 추가 확보합니다.',
          apply: () => {
            zones.filter(z => z.unlocked).forEach(z => { if (z.level < z.maxLevel) z.level++; });
            lineAllowance.SUBWAY++;
            showToast('도심 고밀화 및 지하철 +1 허가 완료!');
          }
        }
      ];

      choicesEl.innerHTML = '';
      dilemmas.forEach(d => {
        const btn = document.createElement('button');
        btn.className = 'choice-card';
        btn.innerHTML = `<div class="choice-card-title">${d.title}</div><div class="choice-card-desc">${d.desc}</div>`;
        btn.onclick = () => {
          audio.playWeekly();
          d.apply();
          closeWeeklyModal();
        };
        choicesEl.appendChild(btn);
      });
    } else {
      choicesEl.style.display = 'none';
      confirmBtn.style.display = 'block';
    }

    document.getElementById('weeklyModal').classList.add('open');
    rebuildCohorts();
    recalculateAll();
  }

  function closeWeeklyModal() {
    weekNum++;
    isPausedForWeekly = false;
    document.getElementById('weeklyModal').classList.remove('open');
    rebuildCohorts();
    recalculateAll();
  }

  document.getElementById('btnWeeklyConfirm').onclick = () => {
    audio.playTick();
    closeWeeklyModal();
  };

  // =========================================================================
  // 7. 평행선 오프셋, 조랭이떡 환승역, 버그 수정된 환승 연결 & 인터랙션
  // =========================================================================
  function getSegmentOffsetPx(lineId, stAId, stBId) {
    const key = stAId < stBId ? `${stAId}_${stBId}` : `${stBId}_${stAId}`;
    const sharing = [];
    transitLines.filter(l => l.stationIds.length >= 2).forEach(l => {
      for (let i = 0; i < l.stationIds.length - 1; i++) {
        const a = l.stationIds[i], b = l.stationIds[i + 1];
        const k = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (k === key) { sharing.push(l.id); break; }
      }
    });
    if (sharing.length <= 1) return 0;
    const idx = sharing.indexOf(lineId);
    const step = 8.5;
    const raw = (idx - (sharing.length - 1) / 2) * step;
    return stAId < stBId ? raw : -raw;
  }

  function getOffsetSegmentPts(lineId, stA, stB) {
    const pA = toPx(stA.wx, stA.wy);
    const pB = toPx(stB.wx, stB.wy);
    const off = getSegmentOffsetPx(lineId, stA.id, stB.id);
    if (off === 0) return { ax: pA.x, ay: pA.y, bx: pB.x, by: pB.y };
    const dx = pB.x - pA.x, dy = pB.y - pA.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    return { ax: pA.x + nx * off, ay: pA.y + ny * off, bx: pB.x + nx * off, by: pB.y + ny * off };
  }

  function getJoraengyiLobeCenters(cx, cy, count) {
    const spacing = 12.4;
    if (count <= 1) return [{ x: cx, y: cy }];
    if (count <= 3) {
      return Array.from({ length: count }, (_, i) => ({ x: cx, y: cy + (i - (count - 1) / 2) * spacing }));
    }
    const cols = 2, rows = Math.ceil(count / cols);
    return Array.from({ length: count }, (_, i) => ({
      x: cx + ((i % cols) - 0.5) * spacing,
      y: cy + (Math.floor(i / cols) - (rows - 1) / 2) * spacing
    }));
  }

  function drawJoraengyiHub(cx, cy, colors, alpha = 1.0) {
    const lobes = getJoraengyiLobeCenters(cx, cy, colors.length);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#181c24';
    lobes.forEach(pt => { ctx.beginPath(); ctx.arc(pt.x, pt.y, 9.6, 0, Math.PI * 2); ctx.fill(); });
    ctx.fillStyle = '#ffffff';
    lobes.forEach(pt => { ctx.beginPath(); ctx.arc(pt.x, pt.y, 7.2, 0, Math.PI * 2); ctx.fill(); });
    lobes.forEach((pt, idx) => {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = colors[idx] || '#64748b';
      ctx.fill();
    });
    ctx.restore();
  }

  let selectedLineId = null;
  let selectedStationId = null;
  let simSpeed = 1;
  let flowPanelOpen = false;
  let renamingZoneId = null;

  const hoverPreview = {
    active: false, zoneId: null, wx: 0, wy: 0,
    snapStation: null, snapOtherSegment: null,
    hoverLineId: null, hoverSegIdx: -1, hoverZoneTitleId: null, hoverStationId: null
  };

  const pointerState = {
    down: false, startX: 0, startY: 0, currX: 0, currY: 0, moved: false,
    mode: null, // 'STATION_PENDING' | 'STATION_DRAG' | 'ROUTE_EXTEND_DRAG' | 'SEGMENT_PENDING' | 'SEGMENT_DRAG' | 'PLACE_NEW' | 'PAN_MAP'
    lineId: null, segIdx: -1, stationId: null,
    origWx: 0, origWy: 0, origZoneId: null, origPanX: 0, origPanY: 0
  };

  let lastSegClick = { lineId: null, segIdx: -1, time: 0, x: 0, y: 0 };

  function getZoneAtPx(px, py) {
    const w = toWorld(px, py);
    for (const z of zones.filter(z => z.unlocked)) {
      if (pointInPolygon(w.wx, w.wy, z.polygon)) return z;
    }
    return null;
  }

  function findZoneTitleAtPx(px, py) {
    for (const z of zones.filter(z => z.unlocked)) {
      const b = z.labelBox;
      if (px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h) return z;
    }
    return null;
  }

  function findStationAt(px, py, radius = 23) {
    let best = null, minD = radius;
    stations.forEach(st => {
      const sp = toPx(st.wx, st.wy);
      const lobes = getJoraengyiLobeCenters(sp.x, sp.y, st.lines.length);
      lobes.forEach(lobe => {
        const d = Math.hypot(px - lobe.x, py - lobe.y);
        if (d < minD) { minD = d; best = st; }
      });
    });
    return best;
  }

  function findVehicleAt(px, py, radius = 16) {
    for (const l of transitLines.filter(x => x.stationIds.length >= 2)) {
      for (const v of l.vehicles) {
        if (Math.hypot(px - v.px, py - v.py) <= radius) return { line: l, vehicle: v };
      }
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
        const stA = stations.find(s => s.id === line.stationIds[i]);
        const stB = stations.find(s => s.id === line.stationIds[i + 1]);
        if (!stA || !stB) continue;
        const pts = getOffsetSegmentPts(line.id, stA, stB);
        // 정류장 중심과 너무 가까운 끝부분은 정류장 스냅에 양보
        if (Math.hypot(px - pts.ax, py - pts.ay) <= 20 || Math.hypot(px - pts.bx, py - pts.by) <= 20) continue;

        const res = distToSegment(px, py, pts.ax, pts.ay, pts.bx, pts.by);
        if (res.dist <= threshold && res.t > 0.06 && res.t < 0.94) {
          if (!bestHit || (line.id === selectedLineId && bestHit.lineId !== selectedLineId) || res.dist < bestHit.dist) {
            bestHit = { lineId: line.id, segIdx: i, dist: res.dist, projX: res.projX, projY: res.projY };
          }
        }
      }
      if (bestHit && bestHit.lineId === selectedLineId) break;
    }
    return bestHit;
  }

  function cleanupOrphanStation(stId) {
    const st = stations.find(s => s.id === stId);
    if (st && st.lines.length === 0) {
      stations = stations.filter(s => s.id !== stId);
      if (selectedStationId === stId) {
        selectedStationId = null;
        openStationPopup();
      }
    }
  }

  function insertStationIdIntoLine(line, stId, insertIndex = null) {
    if (line.stationIds.includes(stId)) return;
    if (insertIndex !== null) {
      line.stationIds.splice(insertIndex, 0, stId);
    } else if (line.stationIds.length < 2) {
      line.stationIds.push(stId);
    } else {
      const stObj = stations.find(s => s.id === stId);
      const firstSt = stations.find(s => s.id === line.stationIds[0]);
      const lastSt = stations.find(s => s.id === line.stationIds[line.stationIds.length - 1]);
      const dFirst = firstSt ? Math.hypot(stObj.wx - firstSt.wx, stObj.wy - firstSt.wy) : Infinity;
      const dLast = lastSt ? Math.hypot(stObj.wx - lastSt.wx, stObj.wy - lastSt.wy) : Infinity;
      if (dFirst < dLast) line.stationIds.unshift(stId);
      else line.stationIds.push(stId);
    }
  }

  function createMidSegmentTransferStation(lineA, insertIdxA, otherSegHit) {
    const lineB = transitLines.find(l => l.id === otherSegHit.lineId);
    if (!lineB) return false;

    const wPt = toWorld(otherSegHit.projX, otherSegHit.projY);
    const z = getZoneAtPx(otherSegHit.projX, otherSegHit.projY);

    const newSt = {
      id: `ST_${stationSeq++}`,
      baseName: generateStationBaseName(z ? z.id : null),
      zoneId: z ? z.id : null,
      wx: wPt.wx, wy: wPt.wy,
      lines: [lineB.id, lineA.id],
      queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유'
    };
    stations.push(newSt);
    insertStationIdIntoLine(lineB, newSt.id, otherSegHit.segIdx + 1);
    insertStationIdIntoLine(lineA, newSt.id, insertIdxA);

    if (lineA.superMode === lineB.superMode) {
      audio.playAutoMerge();
      showToast(`[${getStationFullName(newSt)}] 환승역 신설! (${lineA.name} ↔ ${lineB.name})`);
    } else {
      pendingTransfer = { type: 'CROSS_MID_SEG', station: newSt, lineA, lineB };
      document.getElementById('transferQuestion').textContent =
        `[${lineB.name}] 노선과의 교차 지점에 [${getStationFullName(newSt)}]을(를) 신설하시겠습니까?`;
      document.getElementById('transferModal').classList.add('open');
      audio.playTransferPrompt();
    }

    rebuildCohorts();
    recalculateAll();
    return true;
  }

  // ★ 수정된 정류장 배치/환승 연결 로직 (중간 분기 버스노선 <-> 기존 역 환승 버그 완벽 해소)
  function placeStationOnLine(line, px, py, insertIndex = null) {
    // 1순위: 기존 정류장 위 클릭/드롭 (반경 26px로 넉넉하게 판정해 중간 분기 드래그 시 환승 누락 방지)
    const snapSt = findStationAt(px, py, 26);
    if (snapSt) {
      if (snapSt.lines.includes(line.id)) {
        audio.playTick();
        showToast(`[${getStationFullName(snapSt)}]은 이미 [${line.name}] 노선이 정차 중입니다.`);
        return false;
      }

      // ★ 버그 수정: 첫 노선(lines[0])만 보지 않고, 해당 정류장에 같은 수단(BUS/SUBWAY)이 하나라도 있으면 즉시 환승 합류!
      const hasSameSuperMode = snapSt.lines.some(lid => {
        const ex = transitLines.find(l => l.id === lid);
        return ex && ex.superMode === line.superMode;
      });
      const firstLine = transitLines.find(l => l.id === snapSt.lines[0]);

      snapSt.lines.push(line.id);
      insertStationIdIntoLine(line, snapSt.id, insertIndex);

      if (hasSameSuperMode) {
        audio.playAutoMerge();
        showToast(`[${getStationFullName(snapSt)}] 환승역으로 [${line.name}] 연결 완료!`);
      } else {
        pendingTransfer = { type: 'CROSS_EXISTING_ST', station: snapSt, lineA: line, existingLine: firstLine };
        document.getElementById('transferQuestion').textContent =
          `기존 [${getStationFullName(snapSt)}]에 [${line.name}] 환승역을 함께 묶으시겠습니까?`;
        document.getElementById('transferModal').classList.add('open');
        audio.playTransferPrompt();
      }
      rebuildCohorts();
      recalculateAll();
      return true;
    }

    // 2순위: 타 노선의 중간 구간에 스냅 -> 없던 환승역 신설
    const otherSegHit = findSegmentAt(px, py, 19, line.id);
    if (otherSegHit) {
      return createMidSegmentTransferStation(line, insertIndex, otherSegHit);
    }

    // 3순위: 권역 내부 빈 공간에 새 정류장 신설
    const z = getZoneAtPx(px, py);
    if (!z) {
      audio.playCancel();
      showToast('새 정류장은 권역 내부 또는 다른 노선·정류장 위에 설치할 수 있습니다.');
      return false;
    }

    const wPt = toWorld(px, py);
    const newSt = {
      id: `ST_${stationSeq++}`,
      baseName: generateStationBaseName(z.id),
      zoneId: z.id, wx: wPt.wx, wy: wPt.wy,
      lines: [line.id],
      queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유'
    };
    stations.push(newSt);
    insertStationIdIntoLine(line, newSt.id, insertIndex);

    audio.playPluck(line.stationIds.length + 1, 0.36);
    if (line.stationIds.length === 1) {
      showToast(`[${getStationFullName(newSt)}] 시작! 연결할 다음 지점을 클릭하세요.`);
    } else {
      showToast(`[${line.name}] ${getStationFullName(newSt)} 신설`);
    }

    rebuildCohorts();
    recalculateAll();
    return true;
  }

  function updateHoverPreview(px, py) {
    if (isPausedForWeekly || renamingZoneId) {
      hoverPreview.active = false;
      hoverPreview.hoverLineId = null;
      hoverPreview.snapOtherSegment = null;
      hoverPreview.hoverStationId = null;
      canvas.style.cursor = 'default';
      return;
    }

    const isStationDrag = pointerState.down && pointerState.mode === 'STATION_DRAG';
    const isSegDrag = pointerState.down && pointerState.mode === 'SEGMENT_DRAG';
    const isRouteExtend = pointerState.down && pointerState.mode === 'ROUTE_EXTEND_DRAG';
    const isPanning = pointerState.down && pointerState.mode === 'PAN_MAP';
    const activeLineId = (isSegDrag || isRouteExtend) ? pointerState.lineId : selectedLineId;
    const activeLine = transitLines.find(l => l.id === activeLineId);

    const titleZone = !pointerState.down ? findZoneTitleAtPx(px, py) : null;
    hoverPreview.hoverZoneTitleId = titleZone ? titleZone.id : null;

    if (!isStationDrag && !isSegDrag && !isRouteExtend && !isPanning) {
      const segHit = findSegmentAt(px, py, 13);
      hoverPreview.hoverLineId = segHit ? segHit.lineId : null;
      hoverPreview.hoverSegIdx = segHit ? segHit.segIdx : -1;
    }

    // 드래그 중에는 기존 정류장 스냅 반경을 26px로 넓혀 환승 스냅을 확실하게 잡아줌
    const snapRadius = (isSegDrag || isRouteExtend) ? 26 : 22;
    const snapSt = !isStationDrag && !isPanning ? findStationAt(px, py, snapRadius) : null;
    hoverPreview.hoverStationId = snapSt ? snapSt.id : null;

    const otherSeg = (activeLine && !isStationDrag && !isPanning && !snapSt)
      ? findSegmentAt(px, py, (isSegDrag || isRouteExtend) ? 22 : 14, activeLine.id)
      : null;
    const z = getZoneAtPx(px, py);

    hoverPreview.snapStation = snapSt;
    hoverPreview.snapOtherSegment = otherSeg;

    if (activeLine && !isStationDrag && !isPanning && (snapSt || otherSeg || z)) {
      hoverPreview.active = true;
      if (snapSt) {
        hoverPreview.wx = snapSt.wx;
        hoverPreview.wy = snapSt.wy;
        hoverPreview.zoneId = snapSt.zoneId;
      } else if (otherSeg) {
        const wp = toWorld(otherSeg.projX, otherSeg.projY);
        hoverPreview.wx = wp.wx;
        hoverPreview.wy = wp.wy;
        const oz = getZoneAtPx(otherSeg.projX, otherSeg.projY);
        hoverPreview.zoneId = oz ? oz.id : null;
      } else {
        const wp = toWorld(px, py);
        hoverPreview.wx = wp.wx;
        hoverPreview.wy = wp.wy;
        hoverPreview.zoneId = z.id;
      }
    } else {
      hoverPreview.active = false;
      hoverPreview.zoneId = null;
    }

    if (isStationDrag || isSegDrag || isRouteExtend || isPanning) {
      canvas.style.cursor = 'grabbing';
    } else if (titleZone) {
      canvas.style.cursor = 'text';
    } else if (otherSeg && activeLine) {
      canvas.style.cursor = 'crosshair';
    } else if (snapSt && activeLine && !snapSt.lines.includes(activeLine.id)) {
      canvas.style.cursor = 'crosshair';
    } else if (snapSt) {
      canvas.style.cursor = 'pointer';
    } else if (hoverPreview.hoverLineId) {
      canvas.style.cursor = hoverPreview.hoverLineId === selectedLineId ? 'grab' : 'pointer';
    } else if (activeLine && z) {
      canvas.style.cursor = 'crosshair';
    } else {
      canvas.style.cursor = 'default';
    }
  }

  // 마우스 휠 줌 (하단/밀집 구역 세밀 편집용)
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    const nextZoom = Math.max(0.82, Math.min(1.85, camZoom * factor));
    camZoom = nextZoom;
    if (camZoom <= 1.02) { camPanX *= 0.6; camPanY *= 0.6; }
  }, { passive: false });

  // 권역 이름 변경 모달
  function openZoneRenameModal(zone) {
    renamingZoneId = zone.id;
    const input = document.getElementById('zoneRenameInput');
    input.value = zone.name;
    document.getElementById('zoneRenameModal').classList.add('open');
    setTimeout(() => { input.focus(); input.select(); }, 20);
  }
  function closeZoneRenameModal() {
    renamingZoneId = null;
    document.getElementById('zoneRenameModal').classList.remove('open');
  }
  function saveZoneRename() {
    if (!renamingZoneId) return;
    const z = getZone(renamingZoneId);
    const val = document.getElementById('zoneRenameInput').value.trim();
    if (z && val) {
      z.name = val;
      audio.playPluck(4, 0.25);
      showToast(`권역 이름을 [${val}](으)로 변경했습니다.`);
      syncUI();
    }
    closeZoneRenameModal();
  }
  document.getElementById('btnSaveZoneRename').onclick = saveZoneRename;
  document.getElementById('btnCancelZoneRename').onclick = () => { audio.playCancel(); closeZoneRenameModal(); };
  document.getElementById('zoneRenameInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') saveZoneRename();
    if (e.key === 'Escape') { e.stopPropagation(); closeZoneRenameModal(); }
  });

  // ESC 전역 취소
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (document.activeElement && document.activeElement.tagName === 'INPUT') {
      document.activeElement.blur();
      if (renamingZoneId) closeZoneRenameModal();
      return;
    }

    if (pointerState.down && pointerState.mode === 'STATION_DRAG') {
      const st = stations.find(s => s.id === pointerState.stationId);
      if (st) { st.wx = pointerState.origWx; st.wy = pointerState.origWy; st.zoneId = pointerState.origZoneId; }
      pointerState.down = false; pointerState.mode = null; pointerState.moved = false;
      canvas.style.cursor = 'default';
      audio.playCancel();
      showToast('정류장 이동을 취소했습니다.');
      return;
    }

    if (pointerState.down && (pointerState.mode === 'SEGMENT_DRAG' || pointerState.mode === 'ROUTE_EXTEND_DRAG')) {
      pointerState.down = false; pointerState.mode = null; pointerState.moved = false;
      hoverPreview.active = false; hoverPreview.snapOtherSegment = null;
      canvas.style.cursor = 'default';
      audio.playCancel();
      showToast('노선 편집을 취소했습니다.');
      return;
    }

    if (pendingTransfer) { document.getElementById('btnNoTransfer').click(); return; }

    if (selectedStationId) {
      selectedStationId = null;
      openStationPopup();
      audio.playCancel();
      return;
    }

    if (flowPanelOpen) {
      flowPanelOpen = false; pinnedFlowId = null; highlightedFlowId = null; flowFilterLineId = null;
      syncUI();
      audio.playCancel();
      return;
    }

    if (selectedLineId) {
      selectedLineId = null; hoverPreview.active = false; hoverPreview.snapOtherSegment = null;
      openLinePanel();
      syncUI();
      audio.playCancel();
    }
  });

  // 우클릭: 정류장 정차 해제
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (isPausedForWeekly) return;
    const rect = canvas.getBoundingClientRect();
    const hitSt = findStationAt(e.clientX - rect.left, e.clientY - rect.top, 22);
    if (!hitSt) return;
    const targetLineId = (selectedLineId && hitSt.lines.includes(selectedLineId)) ? selectedLineId : hitSt.lines[0];
    removeLineFromStation(hitSt.id, targetLineId);
  });

  function removeLineFromStation(stId, lineId) {
    const st = stations.find(s => s.id === stId);
    const line = transitLines.find(l => l.id === lineId);
    if (!st || !line) return;
    if (transitLines.length === 1 && line.stationIds.length <= 2) {
      showToast('최소 2개 정류장이 필요합니다.');
      return;
    }
    line.stationIds = line.stationIds.filter(id => id !== st.id);
    st.lines = st.lines.filter(id => id !== line.id);
    cleanupOrphanStation(st.id);
    audio.playCancel();
    showToast(`[${line.name}] 노선을 정류장에서 제외했습니다.`);
    rebuildCohorts();
    recalculateAll();
  }

  // 환승역에서 특정 노선을 별도의 독립 역으로 분리 (환승 해제)
  function detachLineToSeparateStation(stId, lineId) {
    const st = stations.find(s => s.id === stId);
    const line = transitLines.find(l => l.id === lineId);
    if (!st || !line || st.lines.length < 2) return;

    const idxInLine = line.stationIds.indexOf(st.id);
    st.lines = st.lines.filter(id => id !== line.id);

    let newWx = st.wx + 36, newWy = st.wy + 24;
    if (st.zoneId) {
      const z = getZone(st.zoneId);
      const clamped = clampPointInsideZone(newWx, newWy, z);
      newWx = clamped.wx; newWy = clamped.wy;
    }

    const newSt = {
      id: `ST_${stationSeq++}`,
      baseName: generateStationBaseName(st.zoneId),
      zoneId: st.zoneId, wx: newWx, wy: newWy,
      lines: [line.id],
      queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유'
    };
    stations.push(newSt);
    if (idxInLine >= 0) line.stationIds[idxInLine] = newSt.id;

    audio.playTick();
    showToast(`[${line.name}] 노선을 별도 정류장([${getStationFullName(newSt)}])으로 분리했습니다.`);
    rebuildCohorts();
    recalculateAll();
  }

  canvas.addEventListener('pointerdown', e => {
    if (e.button === 2) return;
    audio.init();
    if (isPausedForWeekly || renamingZoneId) return;

    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const now = performance.now();

    // 0) 권역 이름 라벨 클릭 -> 이름 변경
    const titleZone = findZoneTitleAtPx(px, py);
    if (titleZone) {
      audio.playTick();
      openZoneRenameModal(titleZone);
      return;
    }

    pointerState.down = true;
    pointerState.startX = px; pointerState.startY = py;
    pointerState.currX = px; pointerState.currY = py;
    pointerState.moved = false; pointerState.mode = null;

    // 1) 기존 정류장 위 클릭/드래그
    const hitSt = findStationAt(px, py, 22);
    if (hitSt) {
      const activeLine = selectedLineId ? transitLines.find(l => l.id === selectedLineId) : null;

      // 활성 노선에 아직 포함되지 않은 정류장을 클릭 -> 환승역으로 합류 & 드래그 연장!
      if (activeLine && !hitSt.lines.includes(activeLine.id)) {
        const hasSameSuperMode = hitSt.lines.some(lid => {
          const ex = transitLines.find(l => l.id === lid);
          return ex && ex.superMode === activeLine.superMode;
        });

        if (hasSameSuperMode) {
          hitSt.lines.push(activeLine.id);
          insertStationIdIntoLine(activeLine, hitSt.id, null);
          audio.playAutoMerge();
          rebuildCohorts();
          recalculateAll();

          pointerState.mode = 'ROUTE_EXTEND_DRAG';
          pointerState.lineId = activeLine.id;
          pointerState.stationId = hitSt.id;
          showToast(`[${getStationFullName(hitSt)}] 환승 연결! 다음 지점으로 드래그하거나 클릭하세요.`);
          return;
        } else {
          pointerState.down = false;
          placeStationOnLine(activeLine, px, py, null);
          return;
        }
      }

      if (activeLine && activeLine.stationIds.length === 1 && activeLine.stationIds[0] === hitSt.id) {
        pointerState.mode = 'ROUTE_EXTEND_DRAG';
        pointerState.lineId = activeLine.id;
        pointerState.stationId = hitSt.id;
        return;
      }

      // 기존 정류장 클릭(팝업 열기) 또는 드래그(이동)
      pointerState.mode = 'STATION_PENDING';
      pointerState.stationId = hitSt.id;
      pointerState.origWx = hitSt.wx;
      pointerState.origWy = hitSt.wy;
      pointerState.origZoneId = hitSt.zoneId;
      return;
    }

    // 2) 선택된 노선 없을 때 차량 클릭 -> 이동 그룹 패널
    if (!selectedLineId) {
      const hitVeh = findVehicleAt(px, py, 16);
      if (hitVeh) {
        audio.playPluck(5, 0.25);
        flowPanelOpen = true;
        flowFilterLineId = hitVeh.line.id;
        pointerState.down = false;
        syncUI();
        return;
      }
    }

    // 3) 새 노선(역 0~1개)이 선택된 상태로 타 노선 중간 구간 클릭 -> 즉시 교차 환승역 생성
    if (selectedLineId) {
      const activeLine = transitLines.find(l => l.id === selectedLineId);
      if (activeLine && activeLine.stationIds.length < 2) {
        const otherSeg = findSegmentAt(px, py, 15, activeLine.id);
        if (otherSeg) {
          pointerState.down = false;
          createMidSegmentTransferStation(activeLine, null, otherSeg);
          return;
        }
      }
    }

    // 4) 노선 구간 클릭 -> 노선 활성화 / 드래그로 중간역·환승역 신설 / 더블클릭 신설
    const segHit = findSegmentAt(px, py, 13);
    if (segHit) {
      const wasSelected = selectedLineId === segHit.lineId;
      selectedLineId = segHit.lineId;
      openLinePanel();
      syncUI();

      const isDoubleClick =
        (now - lastSegClick.time) < 380 &&
        lastSegClick.lineId === segHit.lineId &&
        lastSegClick.segIdx === segHit.segIdx &&
        Math.hypot(px - lastSegClick.x, py - lastSegClick.y) < 22;

      if (isDoubleClick) {
        lastSegClick.time = 0;
        pointerState.down = false;
        pointerState.mode = null;
        const targetLine = transitLines.find(l => l.id === segHit.lineId);
        placeStationOnLine(targetLine, px, py, segHit.segIdx + 1);
        return;
      }

      lastSegClick = { lineId: segHit.lineId, segIdx: segHit.segIdx, time: now, x: px, y: py };
      pointerState.mode = 'SEGMENT_PENDING';
      pointerState.lineId = segHit.lineId;
      pointerState.segIdx = segHit.segIdx;

      if (!wasSelected) audio.playPluck(3, 0.22);
      return;
    }

    // 5) 활성 노선 상태에서 권역 빈 공간 클릭 -> 새 정류장 설치
    if (selectedLineId && getZoneAtPx(px, py)) {
      pointerState.mode = 'PLACE_NEW';
      pointerState.lineId = selectedLineId;
      return;
    }

    // 6) 빈 배경 드래그 -> 지도 화면 이동(팬)
    pointerState.mode = 'PAN_MAP';
    pointerState.origPanX = camPanX;
    pointerState.origPanY = camPanY;
  });

  canvas.addEventListener('pointermove', e => {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    if (pointerState.down) {
      pointerState.currX = px; pointerState.currY = py;
      const dist = Math.hypot(px - pointerState.startX, py - pointerState.startY);

      if (!pointerState.moved && dist > 6) {
        pointerState.moved = true;
        if (pointerState.mode === 'STATION_PENDING') {
          pointerState.mode = 'STATION_DRAG';
          audio.playTick();
        } else if (pointerState.mode === 'SEGMENT_PENDING') {
          pointerState.mode = 'SEGMENT_DRAG';
          lastSegClick.time = 0;
          audio.playTick();
        }
      }

      if (pointerState.mode === 'PAN_MAP') {
        camPanX = Math.max(-420, Math.min(420, pointerState.origPanX + (px - pointerState.startX)));
        camPanY = Math.max(-280, Math.min(280, pointerState.origPanY + (py - pointerState.startY)));
      } else if (pointerState.mode === 'STATION_DRAG') {
        const st = stations.find(s => s.id === pointerState.stationId);
        if (st) {
          const hoveredZ = getZoneAtPx(px, py);
          const wp = toWorld(px, py);
          if (hoveredZ) {
            st.wx = wp.wx; st.wy = wp.wy; st.zoneId = hoveredZ.id;
          } else if (st.zoneId) {
            const curZ = getZone(st.zoneId);
            const clamped = clampPointInsideZone(wp.wx, wp.wy, curZ);
            st.wx = clamped.wx; st.wy = clamped.wy;
          } else {
            st.wx = Math.max(40, Math.min(WORLD_W - 40, wp.wx));
            st.wy = Math.max(40, Math.min(WORLD_H - 40, wp.wy));
          }
        }
      }
    }

    updateHoverPreview(px, py);
  });

  canvas.addEventListener('pointerup', e => {
    if (!pointerState.down) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;

    const mode = pointerState.mode;
    const moved = pointerState.moved;
    const lineId = pointerState.lineId;
    const segIdx = pointerState.segIdx;
    const stId = pointerState.stationId;

    pointerState.down = false; pointerState.mode = null; pointerState.moved = false;

    if (mode === 'ROUTE_EXTEND_DRAG') {
      if (moved) {
        const line = transitLines.find(l => l.id === lineId);
        const dropSt = findStationAt(px, py, 24);
        if (line && (!dropSt || dropSt.id !== stId)) {
          placeStationOnLine(line, px, py, null);
        }
      }
    } else if (mode === 'STATION_DRAG') {
      audio.playPluck(4, 0.28);
      showToast('정류장 위치를 이동했습니다.');
      rebuildCohorts();
      recalculateAll();
    } else if (mode === 'SEGMENT_DRAG') {
      const line = transitLines.find(l => l.id === lineId);
      if (line) placeStationOnLine(line, px, py, segIdx + 1);
    } else if (mode === 'STATION_PENDING') {
      // 정류장 단순 클릭 -> 정류장 상세 정보 & 정차 노선 관리 팝업 열기!
      selectedStationId = stId;
      audio.playPluck(4, 0.22);
      openStationPopup();
    } else if (mode === 'PLACE_NEW') {
      const activeLine = transitLines.find(l => l.id === lineId);
      if (activeLine) placeStationOnLine(activeLine, px, py, null);
    }

    updateHoverPreview(px, py);
  });

  // 환승 확인 팝업
  document.getElementById('btnLinkTransfer').onclick = () => {
    if (pendingTransfer) {
      audio.playAutoMerge();
      showToast(`[${getStationFullName(pendingTransfer.station)}] 환승역으로 연결되었습니다!`);
      pendingTransfer = null;
      document.getElementById('transferModal').classList.remove('open');
      rebuildCohorts();
      recalculateAll();
    }
  };

  document.getElementById('btnNoTransfer').onclick = () => {
    if (pendingTransfer) {
      const { type, station, lineA, lineB } = pendingTransfer;
      station.lines = station.lines.filter(id => id !== lineA.id);
      const idxInA = lineA.stationIds.indexOf(station.id);

      let newWx = station.wx + 34, newWy = station.wy + 22;
      if (station.zoneId) {
        const clamped = clampPointInsideZone(newWx, newWy, getZone(station.zoneId));
        newWx = clamped.wx; newWy = clamped.wy;
      }

      const separateSt = {
        id: `ST_${stationSeq++}`,
        baseName: generateStationBaseName(station.zoneId),
        zoneId: station.zoneId, wx: newWx, wy: newWy,
        lines: [lineA.id],
        queueLoad: 0, dailyRiders: 0, popularityLabel: '보통', congestionLabel: '여유'
      };
      stations.push(separateSt);
      if (idxInA >= 0) lineA.stationIds[idxInA] = separateSt.id;

      if (type === 'CROSS_MID_SEG' && lineB) {
        lineB.stationIds = lineB.stationIds.filter(id => id !== station.id);
        station.lines = station.lines.filter(id => id !== lineB.id);
        cleanupOrphanStation(station.id);
      }

      audio.playTick();
      pendingTransfer = null;
      document.getElementById('transferModal').classList.remove('open');
      rebuildCohorts();
      recalculateAll();
    }
  };

  // =========================================================================
  // 8. UI 동기화 (정류장 팝업, 노선 통계 편성창, 잔여 노선 수 도크, 이동 그룹)
  // =========================================================================
  function showToast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._tid);
    t._tid = setTimeout(() => t.classList.remove('show'), 3200);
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

      const leftHtml = `<span class="route-chip" style="background:${l.color};">${l.name}</span>`;
      const actions = document.createElement('div');
      actions.className = 'st-line-actions';

      const selBtn = document.createElement('button');
      selBtn.className = 'mini-act-btn';
      selBtn.textContent = '선택';
      selBtn.onclick = () => {
        selectedLineId = l.id;
        openLinePanel();
        syncUI();
        audio.playTick();
      };
      actions.appendChild(selBtn);

      // 2개 이상 노선이 묶인 환승역이면 '분리(별도 역)' 버튼 제공
      if (st.lines.length >= 2) {
        const splitBtn = document.createElement('button');
        splitBtn.className = 'mini-act-btn';
        splitBtn.textContent = '분리';
        splitBtn.title = '환승을 해제하고 별도 정류장으로 분리';
        splitBtn.onclick = () => detachLineToSeparateStation(st.id, l.id);
        actions.appendChild(splitBtn);
      }

      const remBtn = document.createElement('button');
      remBtn.className = 'mini-act-btn danger';
      remBtn.textContent = '제외';
      remBtn.title = '이 노선에서 정류장 정차 해제';
      remBtn.onclick = () => removeLineFromStation(st.id, l.id);
      actions.appendChild(remBtn);

      row.innerHTML = leftHtml;
      row.appendChild(actions);
      listEl.appendChild(row);
    });
  }

  document.getElementById('stationBaseNameInput').addEventListener('input', e => {
    if (!selectedStationId) return;
    const st = stations.find(s => s.id === selectedStationId);
    const val = e.target.value.trim();
    if (st && val) {
      st.baseName = val;
      rebuildNewsTickerPool();
    }
  });

  document.getElementById('closeStationPopup').onclick = () => {
    selectedStationId = null;
    openStationPopup();
    audio.playCancel();
  };

  function openLinePanel() {
    const panel = document.getElementById('linePanel');
    if (!selectedLineId) { panel.classList.remove('open'); return; }
    const line = transitLines.find(l => l.id === selectedLineId);
    if (!line) { panel.classList.remove('open'); return; }
    panel.classList.add('open');

    const tag = document.getElementById('panelModeTag');
    tag.textContent = MODE_CONFIG[line.modeKey].label;
    tag.style.background = line.color;

    const nameInput = document.getElementById('lineNameInput');
    if (document.activeElement !== nameInput) nameInput.value = line.name;

    document.getElementById('lineStatRiders').textContent = `${line.dailyRiders.toLocaleString()}명`;
    document.getElementById('lineStatPopularity').textContent = `${line.popularityPct}%`;
    document.getElementById('lineStatCongestion').textContent = line.congestionLabel;

    document.getElementById('rngHeadway').value = line.headway;
    document.getElementById('lblHeadway').textContent = `${line.headway}분`;
    document.getElementById('rngFare').value = line.fare;
    document.getElementById('lblFare').textContent = `${line.fare.toLocaleString()}원`;
  }

  function renderFlowGroupsUI() {
    document.getElementById('flowCountBadge').textContent = activeFlowGroups.length;
    document.getElementById('flowToggleBtn').classList.toggle('active', flowPanelOpen);
    document.getElementById('flowPanel').classList.toggle('open', flowPanelOpen);
    if (!flowPanelOpen) return;

    const filterLine = flowFilterLineId ? transitLines.find(l => l.id === flowFilterLineId) : null;
    document.getElementById('flowPanelTitle').textContent = filterLine
      ? `[${filterLine.name}] 탑승 이동 그룹`
      : '현재 이동 중인 시민 그룹';

    const listEl = document.getElementById('flowList');
    listEl.innerHTML = '';

    const visibleGroups = filterLine
      ? activeFlowGroups.filter(g => g.lineSeq.includes(filterLine.id))
      : activeFlowGroups;

    if (visibleGroups.length === 0) {
      listEl.innerHTML = '<div style="font-size:12px;color:var(--muted);padding:10px;text-align:center;">표시할 이동 그룹이 없습니다.</div>';
      return;
    }

    visibleGroups.forEach(g => {
      const fromZ = getZone(g.fromZoneId), toZ = getZone(g.toZoneId);
      const item = document.createElement('button');
      item.className = 'flow-item' + (pinnedFlowId === g.id ? ' active' : '');

      const badgesHtml = g.type === 'TRANSIT'
        ? g.lineSeq.map((lid, idx) => {
            const l = transitLines.find(x => x.id === lid);
            const chip = `<span class="route-chip" style="background:${l ? l.color : '#64748b'};">${l ? l.name : lid}</span>`;
            return idx === 0 ? chip : `<span class="route-arrow">→ 환승 →</span>${chip}`;
          }).join('')
        : `<span class="route-chip car">승용차 · ${g.reason}</span>`;

      item.innerHTML = `
        <div class="flow-item-top">
          <span>${fromZ.name} → ${toZ.name}</span>
          <span class="flow-count">${g.riders.toLocaleString()}명</span>
        </div>
        <div class="flow-badges">${badgesHtml}</div>
        <div class="flow-meta">
          <span>${g.type === 'TRANSIT' ? (g.lineSeq.length === 1 ? '직통 이동' : `${g.lineSeq.length - 1}회 환승 이동`) : '도로 이용'}</span>
          <span>편도 약 ${g.avgMin}분</span>
        </div>
      `;

      item.onmouseenter = () => { highlightedFlowId = g.id; };
      item.onmouseleave = () => { highlightedFlowId = pinnedFlowId; };
      item.onclick = () => {
        audio.playTick();
        pinnedFlowId = pinnedFlowId === g.id ? null : g.id;
        highlightedFlowId = pinnedFlowId;
        renderFlowGroupsUI();
      };
      listEl.appendChild(item);
    });
  }

  function syncUI() {
    const dock = document.getElementById('paletteDock');
    dock.innerHTML = '';

    ['VILLAGE', 'TRUNK', 'SUBWAY'].forEach(modeKey => {
      const cfg = MODE_CONFIG[modeKey];
      const remain = getRemainingAllowance(modeKey);
      const groupDiv = document.createElement('div');
      groupDiv.className = 'mode-group';

      const metaDiv = document.createElement('div');
      metaDiv.className = 'mode-meta';
      metaDiv.innerHTML = `
        <span class="mode-group-label">${cfg.label}</span>
        <span class="mode-remain-tag ${remain === 0 ? 'zero' : ''}">추가 +${remain}</span>
      `;
      groupDiv.appendChild(metaDiv);

      transitLines.filter(l => l.modeKey === modeKey).forEach(l => {
        const btn = document.createElement('button');
        btn.className = 'line-pill-btn' + (selectedLineId === l.id ? ' active' : '');
        btn.style.background = l.color;
        btn.textContent = l.name;
        btn.onclick = () => {
          audio.playPluck(3, 0.2);
          selectedLineId = selectedLineId === l.id ? null : l.id;
          openLinePanel();
          syncUI();
        };
        groupDiv.appendChild(btn);
      });

      const addBtn = document.createElement('button');
      addBtn.className = 'add-line-btn';
      addBtn.disabled = remain <= 0;
      addBtn.title = remain > 0 ? `${cfg.label} 노선 추가 (${remain}개 가능)` : '주간 정산에서 노선권 확보 필요';
      addBtn.textContent = '+';
      addBtn.onclick = () => createNewTransitLine(modeKey);
      groupDiv.appendChild(addBtn);

      dock.appendChild(groupDiv);
    });

    openLinePanel();
    openStationPopup();
    renderFlowGroupsUI();
  }

  // 하단 편성창 & 상단 버튼 이벤트
  document.getElementById('lineNameInput').addEventListener('input', e => {
    const line = transitLines.find(l => l.id === selectedLineId);
    const val = e.target.value.trim();
    if (line && val) { line.name = val; syncUI(); }
  });
  document.getElementById('rngHeadway').addEventListener('input', e => {
    const line = transitLines.find(l => l.id === selectedLineId);
    if (!line) return;
    line.headway = Number(e.target.value);
    document.getElementById('lblHeadway').textContent = `${line.headway}분`;
    recalculateAll();
  });
  document.getElementById('rngFare').addEventListener('input', e => {
    const line = transitLines.find(l => l.id === selectedLineId);
    if (!line) return;
    line.fare = Number(e.target.value);
    document.getElementById('lblFare').textContent = `${line.fare.toLocaleString()}원`;
    recalculateAll();
  });
  document.getElementById('undoStopBtn').onclick = () => {
    const line = transitLines.find(l => l.id === selectedLineId);
    if (!line || line.stationIds.length === 0) return;
    const removedId = line.stationIds[line.stationIds.length - 1];
    removeLineFromStation(removedId, line.id);
  };
  document.getElementById('deleteLineBtn').onclick = () => { if (selectedLineId) deleteTransitLine(selectedLineId); };
  document.getElementById('closePanel').onclick = () => { selectedLineId = null; openLinePanel(); syncUI(); audio.playCancel(); };
  document.getElementById('flowToggleBtn').onclick = () => {
    audio.playTick();
    flowPanelOpen = !flowPanelOpen;
    if (!flowPanelOpen) { pinnedFlowId = null; highlightedFlowId = null; flowFilterLineId = null; }
    else flowFilterLineId = null;
    syncUI();
  };
  document.getElementById('closeFlowPanel').onclick = () => {
    audio.playCancel();
    flowPanelOpen = false; pinnedFlowId = null; highlightedFlowId = null; flowFilterLineId = null;
    syncUI();
  };
  document.getElementById('soundToggle').onclick = e => { audio.enabled = !audio.enabled; e.target.textContent = audio.enabled ? '🔊' : '🔇'; };
  document.getElementById('themeToggle').onclick = e => {
    document.body.classList.toggle('night');
    e.target.textContent = document.body.classList.contains('night') ? '🌙' : '☀️';
  };
  document.querySelectorAll('.spd-btn[data-spd]').forEach(btn => {
    btn.onclick = () => {
      document.querySelectorAll('.spd-btn[data-spd]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      simSpeed = Number(btn.dataset.spd);
    };
  });
  document.getElementById('weekJumpBtn').onclick = () => triggerWeeklyReport();

  // =========================================================================
  // 9. 렌더링 엔진 (강화된 노선 선택 하이라이트, 수단별 트랙·차량, 조랭이떡, 역명 라벨)
  // =========================================================================
  const getStyleVar = name => getComputedStyle(document.body).getPropertyValue(name).trim();
  let pulsePhase = 0;

  function drawRiverAndRoads(dt) {
    const sc = getScale();
    const rTop = toPx(1075, -180), rC1 = toPx(1035, 310), rC2 = toPx(1125, 640), rBot = toPx(1065, WORLD_H + 180);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(rTop.x, rTop.y);
    ctx.bezierCurveTo(rC1.x, rC1.y, rC2.x, rC2.y, rBot.x, rBot.y);
    ctx.lineWidth = Math.max(20, 54 * sc);
    ctx.strokeStyle = getStyleVar('--river');
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();

    const casing = getStyleVar('--road-casing');
    const fill = getStyleVar('--road-fill');
    const bridge = getStyleVar('--bridge');
    const isNight = document.body.classList.contains('night');

    arterialRoads.filter(r => getZone(r.zA).unlocked && getZone(r.zB).unlocked).forEach((r, rIdx) => {
      const p1 = toPx(getZone(r.zA).wx, getZone(r.zA).wy);
      const p2 = toPx(getZone(r.zB).wx, getZone(r.zB).wy);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      ctx.lineCap = 'round';
      ctx.lineWidth = (r.bridge ? 20 : 15) * Math.max(0.7, sc);
      ctx.strokeStyle = r.bridge ? bridge : casing;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
      ctx.lineCap = 'round';
      ctx.lineWidth = 10 * Math.max(0.7, sc);
      ctx.strokeStyle = fill;
      ctx.stroke();

      const carCount = Math.min(24, Math.max(1, Math.round((r.carVol / r.cap) * 18)));
      const dx = p2.x - p1.x, dy = p2.y - p1.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len, ny = dx / len;
      const angle = Math.atan2(dy, dx);

      for (let i = 0; i < carCount; i++) {
        const car = carPool[(rIdx * 24 + i) % carPool.length];
        if (!isPausedForWeekly) car.t = (car.t + car.baseSpd * r.speedRatio * dt * simSpeed * car.dir + 1) % 1;
        const cx = p1.x + dx * car.t + nx * car.laneOffset * Math.max(0.65, sc);
        const cy = p1.y + dy * car.t + ny * car.laneOffset * Math.max(0.65, sc);
        ctx.save();
        ctx.translate(cx, cy); ctx.rotate(angle);
        ctx.fillStyle = isNight ? '#94a3b8' : '#64748b';
        ctx.beginPath(); ctx.roundRect(-3.2, -1.7, 6.4, 3.4, 1.4); ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    });
  }

  function drawConcentricCoverage(px, py, rPx, color, emphasized = false, isGhost = false) {
    ctx.save();
    ctx.beginPath(); ctx.arc(px, py, rPx, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = isGhost ? 0.14 : (emphasized ? 0.13 : 0.055);
    ctx.fill();

    ctx.beginPath(); ctx.arc(px, py, rPx * 0.56, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.globalAlpha = isGhost ? 0.12 : (emphasized ? 0.09 : 0.04);
    ctx.fill();

    ctx.beginPath(); ctx.arc(px, py, rPx, 0, Math.PI * 2);
    ctx.setLineDash(isGhost ? [5, 4] : [3, 4]);
    ctx.lineWidth = emphasized || isGhost ? 1.8 : 1.0;
    ctx.strokeStyle = color;
    ctx.globalAlpha = isGhost ? 0.68 : (emphasized ? 0.55 : 0.25);
    ctx.stroke();

    ctx.beginPath(); ctx.arc(px, py, rPx * 0.56, 0, Math.PI * 2);
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.strokeStyle = color;
    ctx.globalAlpha = isGhost ? 0.35 : (emphasized ? 0.26 : 0.12);
    ctx.stroke();
    ctx.restore();
  }

  function drawZonesAndConcentricCoverages(dt) {
    const isNight = document.body.classList.contains('night');
    const sc = getScale();
    const isStationDrag = pointerState.down && pointerState.mode === 'STATION_DRAG';
    const draggedSt = isStationDrag ? stations.find(s => s.id === pointerState.stationId) : null;
    const isSegDrag = pointerState.down && pointerState.mode === 'SEGMENT_DRAG';
    const isRouteExtend = pointerState.down && pointerState.mode === 'ROUTE_EXTEND_DRAG';
    const activeLineId = (isSegDrag || isRouteExtend) ? pointerState.lineId : selectedLineId;
    const activeLine = transitLines.find(l => l.id === activeLineId);

    zones.filter(z => z.unlocked).forEach(z => {
      const polyPx = z.polygon.map(p => toPx(p.wx, p.wy));
      const bounds = getZoneBounds(z);
      const topCenter = toPx(z.wx, bounds.minY);
      const centerPx = toPx(z.wx, z.wy);

      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.06)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 4;

      traceSmoothClosedPoly(ctx, polyPx);
      ctx.fillStyle = isNight ? z.nightFill : z.dayFill;
      ctx.fill();
      ctx.shadowColor = 'transparent';

      ctx.save();
      traceSmoothClosedPoly(ctx, polyPx);
      ctx.clip();

      const stopsInZone = stations.filter(s => s.zoneId === z.id);
      stopsInZone.forEach((st, sIdx) => {
        const sp = toPx(st.wx, st.wy);
        const rPx = getStationCoverageRadiusWorld(st) * sc;
        const isEmph = (draggedSt && draggedSt.id === st.id) || (selectedLineId && st.lines.includes(selectedLineId)) || selectedStationId === st.id;
        drawConcentricCoverage(sp.x, sp.y, rPx, getStationPrimaryColor(st), isEmph, false);

        if (z.category === 'RESIDENTIAL' || z.category === 'MIXED') {
          for (let k = 0; k < 3; k++) {
            const wp = walkParticles[(sIdx * 7 + k * 5) % walkParticles.length];
            if (!isPausedForWeekly) wp.t = (wp.t + wp.spd * dt * simSpeed) % 1;
            const distFromStop = rPx * (1 - wp.t) * 0.85 + 8;
            ctx.beginPath();
            ctx.arc(sp.x + Math.cos(wp.ang + sIdx) * distFromStop, sp.y + Math.sin(wp.ang + sIdx) * distFromStop, 1.5, 0, Math.PI * 2);
            ctx.fillStyle = getStyleVar('--ink');
            ctx.globalAlpha = Math.sin(wp.t * Math.PI) * 0.34;
            ctx.fill();
          }
          ctx.globalAlpha = 1.0;
        }
      });

      const showGhostCircle =
        !isStationDrag && hoverPreview.active && hoverPreview.zoneId === z.id && activeLine &&
        (isSegDrag || isRouteExtend || !hoverPreview.hoverLineId || hoverPreview.snapOtherSegment);

      let liveCovPct = z.coveredPct;
      if (isStationDrag && draggedSt && draggedSt.zoneId === z.id) {
        liveCovPct = Math.round(evaluateZoneCircularCoverage(z).coveredRatio * 100);
      } else if (showGhostCircle) {
        const gp = toPx(hoverPreview.wx, hoverPreview.wy);
        const ghostRWorld = MODE_CONFIG[activeLine.modeKey].coverageR;
        drawConcentricCoverage(gp.x, gp.y, ghostRWorld * sc, activeLine.color, true, true);
        liveCovPct = Math.round(evaluateZoneCircularCoverage(z, { id: 'GHOST', wx: hoverPreview.wx, wy: hoverPreview.wy, rWorld: ghostRWorld }).coveredRatio * 100);
      }

      const botY = toPx(z.wx, bounds.maxY).y - 11 * Math.max(0.7, sc);
      const bScale = Math.max(0.7, sc);
      const startX = centerPx.x - ((z.level - 1) * 15 * bScale) / 2 - 5 * bScale;
      for (let i = 0; i < z.level; i++) {
        const bx = startX + i * 15 * bScale;
        const bhgt = (10 + z.level * 3.8 + (i % 2) * 4.5) * bScale;
        ctx.fillStyle = z.buildColor;
        ctx.globalAlpha = 0.78;
        ctx.fillRect(bx, botY - bhgt, 10.5 * bScale, bhgt);
        if (z.level >= 2 || isNight) {
          ctx.fillStyle = '#fde047';
          ctx.fillRect(bx + 2 * bScale, botY - bhgt + 3.2 * bScale, 2.1 * bScale, 2.1 * bScale);
          ctx.fillRect(bx + 6 * bScale, botY - bhgt + 3.2 * bScale, 2.1 * bScale, 2.1 * bScale);
        }
      }
      ctx.globalAlpha = 1.0;
      ctx.restore();

      traceSmoothClosedPoly(ctx, polyPx);
      ctx.lineWidth = 2.3;
      ctx.strokeStyle = isNight ? z.nightStroke : z.dayStroke;
      ctx.stroke();
      ctx.restore();

      // 권역명 타이틀 (클릭 시 이름 변경)
      ctx.save();
      const showCovTag = showGhostCircle || (isStationDrag && draggedSt && draggedSt.zoneId === z.id);
      const isTitleHovered = hoverPreview.hoverZoneTitleId === z.id;
      const titleStr = showCovTag
        ? `${z.name} Lv.${z.level} · 커버리지 ${liveCovPct}%`
        : `${z.name} Lv.${z.level}${isTitleHovered ? ' ✎' : ''}`;

      ctx.font = '800 12px -apple-system, sans-serif';
      const tw = ctx.measureText(titleStr).width;
      const ty = topCenter.y - 8;
      z.labelBox = { x: topCenter.x - tw / 2 - 8, y: ty - 14, w: tw + 16, h: 21 };

      if (isTitleHovered) {
        ctx.fillStyle = 'rgba(37, 99, 235, 0.12)';
        ctx.beginPath(); ctx.roundRect(z.labelBox.x, z.labelBox.y, z.labelBox.w, z.labelBox.h, 8); ctx.fill();
      }
      ctx.fillStyle = isTitleHovered ? '#2563eb' : getStyleVar('--ink');
      ctx.textAlign = 'center';
      ctx.fillText(titleStr, topCenter.x, ty);
      ctx.restore();
    });
  }

  function drawStyledTrackPath(line, pathPts, isSel, isHov, dimmed) {
    if (pathPts.length < 2) return;
    const tracePath = (offX = 0, offY = 0) => {
      ctx.beginPath();
      pathPts.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x + offX, pt.y + offY);
        else ctx.lineTo(pt.x + offX, pt.y + offY);
      });
    };

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = dimmed ? 0.26 : 1.0;

    // ★ 명확한 선택 노선 하이라이트 (맥동하는 외곽 광채 + 흰색 테두리 강조)
    if (isSel) {
      const pulseW = 22 + Math.sin(pulsePhase * 4.5) * 3.5;
      tracePath();
      ctx.lineWidth = pulseW;
      ctx.strokeStyle = line.color;
      ctx.globalAlpha = 0.28;
      ctx.stroke();

      tracePath();
      ctx.lineWidth = line.superMode === 'SUBWAY' ? 18 : 15;
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = 0.82;
      ctx.stroke();
      ctx.globalAlpha = 1.0;
    } else if (isHov) {
      tracePath();
      ctx.lineWidth = line.superMode === 'SUBWAY' ? 18 : 15;
      ctx.strokeStyle = line.color;
      ctx.globalAlpha = 0.20;
      ctx.stroke();
      ctx.globalAlpha = dimmed ? 0.35 : 1.0;
    }

    if (line.superMode === 'SUBWAY') {
      tracePath(); ctx.lineWidth = isSel ? 14 : 12.5; ctx.strokeStyle = '#1e2430'; ctx.stroke();
      tracePath(); ctx.lineWidth = isSel ? 10 : 8.8; ctx.strokeStyle = line.color; ctx.stroke();
      tracePath(0, 2.1); ctx.lineWidth = 2.4; ctx.strokeStyle = 'rgba(0,0,0,0.24)'; ctx.stroke();
      tracePath(0, -2.2); ctx.lineWidth = 2.2; ctx.strokeStyle = 'rgba(255,255,255,0.48)'; ctx.stroke();

      for (let i = 0; i < pathPts.length - 1; i++) {
        const a = pathPts[i], b = pathPts[i + 1];
        const dx = b.x - a.x, dy = b.y - a.y, dist = Math.hypot(dx, dy);
        if (dist < 24) continue;
        const ux = dx / dist, uy = dy / dist, nx = -uy, ny = ux;
        for (let d = 16; d < dist - 14; d += 22) {
          const rx = a.x + ux * d, ry = a.y + uy * d;
          ctx.beginPath();
          ctx.moveTo(rx - nx * 4.2, ry - ny * 4.2);
          ctx.lineTo(rx + nx * 4.2, ry + ny * 4.2);
          ctx.lineWidth = 1.1; ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.stroke();
        }
      }
    } else {
      const isTrunk = line.modeKey === 'TRUNK';
      const roadOuterW = (isTrunk ? 11.2 : 9.0) + (isSel ? 1.4 : 0);
      const roadInnerW = (isTrunk ? 8.0 : 6.2) + (isSel ? 1.2 : 0);
      tracePath(); ctx.lineWidth = roadOuterW; ctx.strokeStyle = '#333b48'; ctx.stroke();
      tracePath(); ctx.lineWidth = roadInnerW; ctx.strokeStyle = line.color; ctx.stroke();
      tracePath(); ctx.setLineDash(isTrunk ? [6, 6] : [4, 5]);
      ctx.lineWidth = isTrunk ? 1.5 : 1.2; ctx.strokeStyle = 'rgba(255,255,255,0.88)'; ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  function drawStyledVehicle(line, v, stFrom, stTo, dimmed) {
    const pts = getOffsetSegmentPts(line.id, stFrom, stTo);
    const vx = pts.ax + (pts.bx - pts.ax) * v.t;
    const vy = pts.ay + (pts.by - pts.ay) * v.t;
    v.px = vx; v.py = vy;

    const dx = pts.bx - pts.ax, dy = pts.by - pts.ay;
    const segLen = Math.hypot(dx, dy) || 1;
    const ang = Math.atan2(dy, dx);
    const ux = dx / segLen, uy = dy / segLen;

    ctx.save();
    ctx.globalAlpha = dimmed ? 0.30 : 1.0;

    if (line.superMode === 'SUBWAY') {
      const carLen = 13, carW = 8.2, pitch = 14.8;
      for (let cIdx = -1; cIdx <= 1; cIdx++) {
        const cx = vx + ux * (cIdx * pitch), cy = vy + uy * (cIdx * pitch);
        if (cIdx < 1) {
          ctx.save();
          ctx.translate(cx + ux * (pitch * 0.5), cy + uy * (pitch * 0.5));
          ctx.rotate(ang); ctx.fillStyle = '#1f2937'; ctx.fillRect(-2.3, -3, 4.6, 6);
          ctx.restore();
        }
        ctx.save();
        ctx.translate(cx, cy); ctx.rotate(ang);
        ctx.fillStyle = '#f8fafc'; ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.roundRect(-carLen / 2, -carW / 2, carLen, carW, [cIdx === -1 ? 4 : 1.5, cIdx === 1 ? 4.5 : 1.5, cIdx === 1 ? 4.5 : 1.5, cIdx === -1 ? 4 : 1.5]);
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = line.color; ctx.fillRect(-carLen / 2 + 1.2, -2, carLen - 2.4, 4);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-3.5, -carW / 2 + 0.9, 2.8, 1.1); ctx.fillRect(0.6, -carW / 2 + 0.9, 2.8, 1.1);
        ctx.fillRect(-3.5, carW / 2 - 2.0, 2.8, 1.1); ctx.fillRect(0.6, carW / 2 - 2.0, 2.8, 1.1);
        if (cIdx === 1) {
          ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.roundRect(carLen / 2 - 2.9, -2.7, 1.9, 5.4, 1); ctx.fill();
          ctx.fillStyle = '#fef08a';
          ctx.beginPath(); ctx.arc(carLen / 2 - 0.5, -2.1, 0.95, 0, Math.PI * 2);
          ctx.arc(carLen / 2 - 0.5, 2.1, 0.95, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }
    } else if (line.modeKey === 'TRUNK') {
      ctx.translate(vx, vy); ctx.rotate(ang);
      const len = 21, bw = 8.8;
      ctx.fillStyle = line.color; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.roundRect(-len / 2, -bw / 2, len, bw, 3); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.roundRect(len / 2 - 4.1, -bw / 2 + 1.3, 2.7, bw - 2.6, 1); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.beginPath(); ctx.roundRect(-4.3, -2.4, 7.4, 4.8, 1.4); ctx.fill();
      ctx.fillStyle = '#1e293b'; ctx.fillRect(-len / 2 + 1.4, -bw / 2 + 1.6, 1.4, bw - 3.2);
      ctx.fillStyle = '#fef08a'; ctx.fillRect(len / 2 - 1, -bw / 2 + 1.2, 1, 1.8); ctx.fillRect(len / 2 - 1, bw / 2 - 3, 1, 1.8);
    } else {
      ctx.translate(vx, vy); ctx.rotate(ang);
      const len = 15, bw = 8.2;
      ctx.fillStyle = line.color; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.3;
      ctx.beginPath(); ctx.roundRect(-len / 2, -bw / 2, len, bw, 3.5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1e293b'; ctx.beginPath(); ctx.roundRect(len / 2 - 3.7, -bw / 2 + 1.3, 2.4, bw - 2.6, 1.1); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.beginPath(); ctx.roundRect(-4, -2.1, 5, 4.2, 1.3); ctx.fill();
      ctx.fillStyle = '#fef08a';
      ctx.beginPath(); ctx.arc(len / 2 - 0.6, -2.1, 0.9, 0, Math.PI * 2);
      ctx.arc(len / 2 - 0.6, 2.1, 0.9, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  let flowAnimOffset = 0;
  function drawHighlightedFlowStream(dt) {
    const activeId = highlightedFlowId || pinnedFlowId;
    if (!activeId) return;
    const grp = activeFlowGroups.find(g => g.id === activeId);
    if (!grp) return;

    flowAnimOffset = (flowAnimOffset + dt * 42) % 24;
    ctx.save();
    if (grp.type === 'TRANSIT' && grp.segments && grp.segments.length > 0) {
      grp.segments.forEach(seg => {
        const stA = stations.find(s => s.id === seg.fromSt), stB = stations.find(s => s.id === seg.toSt);
        if (!stA || !stB) return;
        const pts = getOffsetSegmentPts(seg.lineId, stA, stB);
        ctx.beginPath(); ctx.moveTo(pts.ax, pts.ay); ctx.lineTo(pts.bx, pts.by);
        ctx.lineWidth = 17; ctx.lineCap = 'round'; ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.stroke();

        ctx.beginPath(); ctx.moveTo(pts.ax, pts.ay); ctx.lineTo(pts.bx, pts.by);
        ctx.setLineDash([10, 14]); ctx.lineDashOffset = -flowAnimOffset;
        ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.strokeStyle = '#ffffff'; ctx.stroke();
        ctx.setLineDash([]);
      });
    } else if (grp.type === 'CAR') {
      const zA = getZone(grp.fromZoneId), zB = getZone(grp.toZoneId);
      if (zA && zB) {
        const p1 = toPx(zA.wx, zA.wy), p2 = toPx(zB.wx, zB.wy);
        ctx.beginPath(); ctx.moveTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y);
        ctx.setLineDash([8, 12]); ctx.lineDashOffset = -flowAnimOffset;
        ctx.lineWidth = 5; ctx.strokeStyle = '#ef4444'; ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.restore();
  }

  function drawTransitNetworkAndStations(dt) {
    const isSegDrag = pointerState.down && pointerState.mode === 'SEGMENT_DRAG';
    const isRouteExtend = pointerState.down && pointerState.mode === 'ROUTE_EXTEND_DRAG';
    const isStationDrag = pointerState.down && pointerState.mode === 'STATION_DRAG';
    const activeLine = transitLines.find(l => l.id === selectedLineId);

    // 1) 노선 그리기 (비선택 노선 흐리게, 선택 노선 최상단 선명 하이라이트!)
    const nonSelLines = transitLines.filter(l => l.stationIds.length >= 2 && l.id !== selectedLineId);
    const selLineObj = transitLines.find(l => l.stationIds.length >= 2 && l.id === selectedLineId);
    const drawOrder = [
      ...nonSelLines.filter(l => l.superMode === 'SUBWAY'),
      ...nonSelLines.filter(l => l.superMode === 'BUS'),
      ...(selLineObj ? [selLineObj] : [])
    ];

    drawOrder.forEach(l => {
      const isSel = selectedLineId === l.id;
      const dimmed = Boolean(selectedLineId && !isSel);
      const isHov = hoverPreview.hoverLineId === l.id || (hoverPreview.snapOtherSegment && hoverPreview.snapOtherSegment.lineId === l.id);

      for (let i = 0; i < l.stationIds.length - 1; i++) {
        const stA = stations.find(s => s.id === l.stationIds[i]);
        const stB = stations.find(s => s.id === l.stationIds[i + 1]);
        if (!stA || !stB) continue;
        const pts = getOffsetSegmentPts(l.id, stA, stB);
        const draggingThisSeg = isSegDrag && pointerState.lineId === l.id && pointerState.segIdx === i;

        const pathPts = [{ x: pts.ax, y: pts.ay }];
        if (draggingThisSeg) {
          // 기존 역 또는 타 노선 중간에 스냅 시 정확한 스냅 좌표로 고무줄 연결!
          let snapPt = { x: pointerState.currX, y: pointerState.currY };
          if (hoverPreview.snapStation) {
            snapPt = toPx(hoverPreview.snapStation.wx, hoverPreview.snapStation.wy);
          } else if (hoverPreview.snapOtherSegment) {
            snapPt = { x: hoverPreview.snapOtherSegment.projX, y: hoverPreview.snapOtherSegment.projY };
          }
          pathPts.push(snapPt);
        }
        pathPts.push({ x: pts.bx, y: pts.by });

        drawStyledTrackPath(l, pathPts, isSel, isHov, dimmed);
      }
    });

    // 2) 이동 그룹 빛줄기
    drawHighlightedFlowStream(dt);

    // 3) 새 노선 시작 시 고무줄 연장선
    if (isRouteExtend) {
      const extLine = transitLines.find(l => l.id === pointerState.lineId);
      const anchorSt = stations.find(s => s.id === pointerState.stationId);
      if (extLine && anchorSt) {
        const ap = toPx(anchorSt.wx, anchorSt.wy);
        let endPt = { x: pointerState.currX, y: pointerState.currY };
        if (hoverPreview.snapStation) endPt = toPx(hoverPreview.snapStation.wx, hoverPreview.snapStation.wy);
        else if (hoverPreview.snapOtherSegment) endPt = { x: hoverPreview.snapOtherSegment.projX, y: hoverPreview.snapOtherSegment.projY };
        ctx.save();
        ctx.beginPath(); ctx.moveTo(ap.x, ap.y); ctx.lineTo(endPt.x, endPt.y);
        ctx.setLineDash([6, 5]); ctx.lineWidth = extLine.superMode === 'SUBWAY' ? 8 : 6;
        ctx.strokeStyle = extLine.color; ctx.globalAlpha = 0.78; ctx.lineCap = 'round'; ctx.stroke();
        ctx.restore();
      }
    }

    // 4) 차량 업데이트 & 렌더링
    drawOrder.forEach(l => {
      const dimmed = Boolean(selectedLineId && selectedLineId !== l.id);
      const maxSeg = l.stationIds.length - 1;
      l.vehicles.forEach(v => {
        if (v.segIdx >= maxSeg) v.segIdx = maxSeg - 1;
        if (v.segIdx < 0) v.segIdx = 0;

        const fromId = v.dir === 1 ? l.stationIds[v.segIdx] : l.stationIds[v.segIdx + 1];
        const toId = v.dir === 1 ? l.stationIds[v.segIdx + 1] : l.stationIds[v.segIdx];
        const stFrom = stations.find(s => s.id === fromId);
        const stTo = stations.find(s => s.id === toId);
        if (!stFrom || !stTo) return;

        if (!isPausedForWeekly) {
          if (v.dwellTimer > 0) v.dwellTimer -= dt * simSpeed;
          else {
            const segMin = l.segTravelMin[`${fromId}_${toId}`] || 6;
            v.t += (1.65 / Math.max(2.0, segMin)) * dt * simSpeed;
            if (v.t >= 1) {
              v.t = 0;
              v.dwellTimer = l.stopDwellSec[toId] || 0.35;
              if (v.dir === 1) { if (v.segIdx < maxSeg - 1) v.segIdx++; else v.dir = -1; }
              else { if (v.segIdx > 0) v.segIdx--; else v.dir = 1; }
            }
          }
        }
        drawStyledVehicle(l, v, stFrom, stTo, dimmed);
      });
    });

    // 5) 정류장 & 조랭이떡 환승역 렌더링
    stations.forEach(st => {
      const p = toPx(st.wx, st.wy);
      const stLines = st.lines.map(lid => transitLines.find(l => l.id === lid)).filter(Boolean);
      const isHub = stLines.length >= 2;
      const isDragged = isStationDrag && pointerState.stationId === st.id;
      const isSelSt = selectedStationId === st.id;
      const isOnSelLine = Boolean(selectedLineId && st.lines.includes(selectedLineId));
      const dimmed = Boolean(selectedLineId && !isOnSelLine && !isSelSt);

      const dotCount = Math.min(10, Math.floor(st.queueLoad / 340));
      for (let i = 0; i < dotCount; i++) {
        const angle = -Math.PI * 0.78 + i * 0.42;
        const rad = (isHub ? 19 : 13.5) + (i >= 6 ? 4.5 : 0);
        ctx.beginPath();
        ctx.arc(p.x + Math.cos(angle) * rad, p.y + Math.sin(angle) * rad, 2.0, 0, Math.PI * 2);
        ctx.fillStyle = getStyleVar('--ink');
        ctx.globalAlpha = dimmed ? 0.2 : 0.65;
        ctx.fill();
      }
      ctx.globalAlpha = 1.0;

      // 선택된 노선의 정류장 or 선택된 정류장 맥동 링
      if (isSelSt || isDragged || isOnSelLine) {
        ctx.save();
        const rPulse = (isHub ? 20 : 15) + Math.sin(pulsePhase * 4.5) * 2.5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, rPulse, 0, Math.PI * 2);
        ctx.fillStyle = isSelSt ? 'rgba(37, 99, 235, 0.24)' : 'rgba(255, 255, 255, 0.45)';
        ctx.fill();
        if (isSelSt) {
          ctx.lineWidth = 2; ctx.strokeStyle = '#2563eb'; ctx.stroke();
        }
        ctx.restore();
      }

      if (isHub) {
        drawJoraengyiHub(p.x, p.y, stLines.map(l => l.color), dimmed ? 0.42 : 1.0);
      } else {
        const mainLine = stLines[0];
        ctx.save();
        ctx.globalAlpha = dimmed ? 0.38 : 1.0;
        ctx.beginPath();
        ctx.arc(p.x, p.y, isDragged || isSelSt ? 9.5 : 7.8, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.lineWidth = 3.2; ctx.strokeStyle = mainLine ? mainLine.color : '#64748b'; ctx.stroke();
        ctx.restore();
      }

      // 선택되었거나 호버된 정류장의 풀네임(고유명 + 후부요소) 깔끔하게 표시
      if (isSelSt || hoverPreview.hoverStationId === st.id) {
        const fullName = getStationFullName(st);
        ctx.save();
        ctx.font = '800 11px -apple-system, sans-serif';
        const nw = ctx.measureText(fullName).width + 14;
        const ny = p.y - (isHub ? 28 : 22);
        ctx.fillStyle = isSelSt ? '#2563eb' : 'rgba(24, 28, 36, 0.88)';
        ctx.beginPath(); ctx.roundRect(p.x - nw / 2, ny - 12, nw, 20, 99); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
        ctx.fillText(fullName, p.x, ny + 2);
        ctx.restore();
      }
    });

    // 6) 신설 / 타 노선·정류장 환승 연결 고스트 미리보기
    const ghostLine = (isSegDrag || isRouteExtend) ? transitLines.find(l => l.id === pointerState.lineId) : activeLine;
    if (!isStationDrag && hoverPreview.active && ghostLine) {
      const gp = toPx(hoverPreview.wx, hoverPreview.wy);

      if (hoverPreview.snapStation && !hoverPreview.snapStation.lines.includes(ghostLine.id)) {
        const existColors = hoverPreview.snapStation.lines.map(lid => transitLines.find(l => l.id === lid)?.color).filter(Boolean);
        drawJoraengyiHub(gp.x, gp.y, [...existColors, ghostLine.color], 0.88);
        ctx.save();
        const badgeTxt = `환승 연결 (${getStationFullName(hoverPreview.snapStation)})`;
        ctx.font = '800 11px -apple-system, sans-serif';
        const bw = ctx.measureText(badgeTxt).width + 16;
        ctx.fillStyle = '#181c24';
        ctx.beginPath(); ctx.roundRect(gp.x - bw / 2, gp.y - 38, bw, 21, 99); ctx.fill();
        ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
        ctx.fillText(badgeTxt, gp.x, gp.y - 24);
        ctx.restore();
      } else if (hoverPreview.snapOtherSegment) {
        const otherLine = transitLines.find(l => l.id === hoverPreview.snapOtherSegment.lineId);
        if (otherLine) {
          drawJoraengyiHub(gp.x, gp.y, [otherLine.color, ghostLine.color], 0.88);
          ctx.save();
          const badgeTxt = `환승역 신설 (${ghostLine.name} ↔ ${otherLine.name})`;
          ctx.font = '800 11px -apple-system, sans-serif';
          const bw = ctx.measureText(badgeTxt).width + 16;
          ctx.fillStyle = '#181c24';
          ctx.beginPath(); ctx.roundRect(gp.x - bw / 2, gp.y - 38, bw, 21, 99); ctx.fill();
          ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
          ctx.fillText(badgeTxt, gp.x, gp.y - 24);
          ctx.restore();
        }
      } else if (isSegDrag || isRouteExtend || !hoverPreview.hoverLineId) {
        ctx.save();
        ctx.globalAlpha = 0.48;
        if (!isSegDrag && !isRouteExtend && ghostLine.stationIds.length >= 1) {
          const firstSt = stations.find(s => s.id === ghostLine.stationIds[0]);
          const lastSt = stations.find(s => s.id === ghostLine.stationIds[ghostLine.stationIds.length - 1]);
          let anchor = lastSt;
          if (firstSt && lastSt && ghostLine.stationIds.length >= 2) {
            if (Math.hypot(hoverPreview.wx - firstSt.wx, hoverPreview.wy - firstSt.wy) < Math.hypot(hoverPreview.wx - lastSt.wx, hoverPreview.wy - lastSt.wy)) {
              anchor = firstSt;
            }
          }
          if (anchor) {
            const lp = toPx(anchor.wx, anchor.wy);
            ctx.beginPath(); ctx.moveTo(lp.x, lp.y); ctx.lineTo(gp.x, gp.y);
            ctx.setLineDash([6, 5]); ctx.lineWidth = ghostLine.superMode === 'SUBWAY' ? 8 : 6;
            ctx.strokeStyle = ghostLine.color; ctx.stroke();
          }
        }
        ctx.beginPath(); ctx.arc(gp.x, gp.y, 13.5, 0, Math.PI * 2); ctx.fillStyle = ghostLine.color; ctx.fill();
        ctx.beginPath(); ctx.arc(gp.x, gp.y, 6.8, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();
        ctx.restore();
      }
    }
  }

  // =========================================================================
  // 10. 메인 루프
  // =========================================================================
  const days = ['월', '화', '수', '목', '금', '토', '일'];
  let lastT = performance.now();

  function frame(now) {
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;
    pulsePhase += dt;

    if (!isPausedForWeekly) {
      dayProgress += (dt / 8) * simSpeed;
      if (dayProgress >= 1) {
        dayProgress -= 1;
        dayIdx++;
        if (dayIdx >= 7) {
          dayIdx = 0;
          triggerWeeklyReport();
        }
      }
      tickNewsTicker(dt);
    }

    updateScoreDisplay(dt);

    const hourOfDay = 6 + dayProgress * 18;
    const hh = String(Math.floor(hourOfDay)).padStart(2, '0');
    const mm = String(Math.floor((hourOfDay % 1) * 60)).padStart(2, '0');
    document.getElementById('timePhaseLabel').textContent =
      `${hh}:${mm} ${hourOfDay < 11 ? '오전 통근' : hourOfDay < 17 ? '주간 생활' : '퇴근·여가'}`;

    const weekFrac = (dayIdx + dayProgress) / 7;
    document.getElementById('clockArc').style.strokeDashoffset = (88 * (1 - weekFrac)).toFixed(1);
    document.getElementById('dayText').textContent = days[dayIdx];

    ctx.clearRect(0, 0, W, H);
    drawRiverAndRoads(dt);
    drawZonesAndConcentricCoverages(dt);
    drawTransitNetworkAndStations(dt);

    requestAnimationFrame(frame);
  }

  rebuildCohorts();
  recalculateAll();
  updateScoreDisplay(0.1);
  requestAnimationFrame(frame);
})();

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  geoContains,
  geoDistance,
  geoGraticule10,
  geoInterpolate,
  geoOrthographic,
  geoPath,
} from "d3-geo";
import * as topojson from "topojson-client";
import type { LiveAnalytics, LivePoint } from "@/lib/analytics/live-queries";
import styles from "./overview.module.css";

const POLL_MS = 15000;
const D2R = Math.PI / 180;
const WORLD_TOPOLOGY_URL = "/data/world-110m.json";

interface DotPoint {
  p: [number, number];
}

interface MiniArc {
  t0: number;
  life: number;
  interp: (t: number) => [number, number];
  alt: number;
}

interface PositionedPoint extends LivePoint {
  _x?: number;
  _y?: number;
}

function formatLocation(p: { city: string | null; country: string | null }): string {
  if (p.city && p.country) return `${p.city}, ${p.country}`;
  return p.city ?? p.country ?? "Unknown";
}

function shortLocation(p: LivePoint): string {
  if (p.city && p.country) return `${p.city}, ${p.country}`;
  return p.country ?? p.city ?? "Unknown";
}

/**
 * Compact interactive 3D obsidian globe for the /admin Command Overview bento strip.
 * Polls /api/admin/analytics/live?window=24h and degrades gracefully offline/empty.
 */
export default function LiveGlobeMini() {
  const [data, setData] = useState<LiveAnalytics | null>(null);
  const [dragging, setDragging] = useState(false);
  const [tooltip, setTooltip] = useState<{
    x: number;
    y: number;
    label: string;
    detail: string;
  } | null>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointsRef = useRef<PositionedPoint[]>([]);

  useEffect(() => {
    pointsRef.current = (data?.points ?? []).map((pt) => ({ ...pt }));
  }, [data]);

  const fetchLive = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/analytics/live?window=24h", {
        headers: { accept: "application/json" },
      });
      if (!res.ok) return;
      const json = (await res.json()) as LiveAnalytics;
      setData(json);
    } catch {
      // Keep last known state on transient network failure
    }
  }, []);

  useEffect(() => {
    void fetchLive();
    const id = setInterval(() => void fetchLive(), POLL_MS);
    return () => clearInterval(id);
  }, [fetchLive]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const stage = stageRef.current;
    if (!canvas || !stage) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = 0;
    let height = 0;
    let radius = 50;
    let cx = 0;
    let cy = 0;
    let lambda = -24;
    let phi = -16;
    let dots: DotPoint[] = [];
    let raf = 0;
    let stopped = false;

    const proj = geoOrthographic().clipAngle(90);
    const path = geoPath(proj, ctx);
    const graticule = geoGraticule10();
    const arcs: MiniArc[] = [];

    const visibleOnFront = (lon: number, lat: number) =>
      geoDistance([lon, lat], [-lambda, -phi]) < Math.PI / 2 - 0.01;

    function resize() {
      if (!stage || !canvas || !ctx) return;
      width = Math.max(120, stage.clientWidth);
      height = Math.max(110, stage.clientHeight);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      radius = Math.min(width * 0.36, height * 0.45);
      cx = width * 0.5;
      cy = height * 0.52;
    }

    function spawnArc() {
      const pts = pointsRef.current;
      if (pts.length < 2) return;
      const a = pts[Math.floor(Math.random() * pts.length)];
      let b = a;
      let guard = 0;
      while (b === a && guard++ < 6) {
        b = pts[Math.floor(Math.random() * pts.length)];
      }
      arcs.push({
        t0: performance.now(),
        life: 4400 + Math.random() * 2000,
        interp: geoInterpolate([a.lng, a.lat], [b.lng, b.lat]) as (t: number) => [number, number],
        alt: 0.14 + geoDistance([a.lng, a.lat], [b.lng, b.lat]) * 0.14,
      });
      if (arcs.length > 8) arcs.shift();
    }

    let dragState: { x: number; y: number; l: number; p: number } | null = null;

    function frame(t: number) {
      if (stopped || !ctx) return;

      if (!dragState && !reducedMotion) {
        lambda = (lambda + 0.08) % 360;
      }

      proj.rotate([lambda, phi]).scale(radius).translate([cx, cy]);
      ctx.clearRect(0, 0, width, height);

      // Subtle violet/emerald atmosphere rim
      const atmo = ctx.createRadialGradient(cx, cy, radius * 0.88, cx, cy, radius * 1.24);
      atmo.addColorStop(0, "rgba(124, 58, 237, 0.2)");
      atmo.addColorStop(0.55, "rgba(16, 185, 129, 0.06)");
      atmo.addColorStop(1, "rgba(8, 9, 14, 0)");
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 1.24, 0, Math.PI * 2);
      ctx.fillStyle = atmo;
      ctx.fill();

      // Obsidian sphere body
      const sphereGrad = ctx.createRadialGradient(
        cx - radius * 0.34,
        cy - radius * 0.36,
        radius * 0.08,
        cx,
        cy,
        radius * 1.04,
      );
      sphereGrad.addColorStop(0, "#191C2B");
      sphereGrad.addColorStop(0.6, "#0E1019");
      sphereGrad.addColorStop(1, "#07080C");
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = sphereGrad;
      ctx.fill();

      // Hairline sphere edge
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Subtle wireframe graticule
      ctx.beginPath();
      path(graticule);
      ctx.strokeStyle = "rgba(167, 139, 250, 0.08)";
      ctx.lineWidth = 0.65;
      ctx.stroke();

      // Landmass dot lattice
      const center: [number, number] = [-lambda, -phi];
      for (const d of dots) {
        const dist = geoDistance(d.p, center);
        if (dist > Math.PI / 2 - 0.01) continue;
        const projected = proj(d.p);
        if (!projected) continue;
        const lit = Math.max(0, Math.min(1, Math.cos(dist) * 1.15));
        ctx.beginPath();
        ctx.arc(projected[0], projected[1], 0.65 + 0.55 * lit, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(167, 139, 250, ${0.14 + 0.38 * lit})`;
        ctx.fill();
      }

      // Live traffic arcs
      ctx.lineCap = "round";
      ctx.lineWidth = 1.1;
      for (let i = arcs.length - 1; i >= 0; i--) {
        const arc = arcs[i];
        const age = (t - arc.t0) / arc.life;
        if (age > 1) {
          arcs.splice(i, 1);
          continue;
        }
        const grow = Math.min(1, age / 0.4);
        const fade = age > 0.72 ? 1 - (age - 0.72) / 0.28 : 1;
        const segs: [number, number, boolean][] = [];
        for (let s = 0; s <= 40; s++) {
          const u = s / 40;
          if (u > grow) break;
          const coord = arc.interp(u);
          const lift = 1 + arc.alt * Math.sin(Math.PI * u);
          const pt = proj(coord);
          if (!pt) continue;
          segs.push([
            cx + (pt[0] - cx) * lift,
            cy + (pt[1] - cy) * lift,
            visibleOnFront(coord[0], coord[1]) || lift > 1.02,
          ]);
        }
        for (let s = 1; s < segs.length; s++) {
          ctx.beginPath();
          ctx.moveTo(segs[s - 1][0], segs[s - 1][1]);
          ctx.lineTo(segs[s][0], segs[s][1]);
          ctx.strokeStyle = `rgba(16, 185, 129, ${(segs[s][2] ? 0.75 : 0.16) * fade})`;
          ctx.stroke();
        }
      }

      // Live visitor markers
      for (const pt of pointsRef.current) {
        pt._x = undefined;
        pt._y = undefined;
        if (!visibleOnFront(pt.lng, pt.lat)) continue;
        const projected = proj([pt.lng, pt.lat]);
        if (!projected) continue;
        pt._x = projected[0];
        pt._y = projected[1];

        const isActive = pt.activeNow > 0;
        const r = isActive ? 2.6 : 1.9;
        const colorRgb = isActive ? "16, 185, 129" : "167, 139, 250";

        if (isActive && !reducedMotion) {
          const ph = (t * 0.002 + pt.lat * 0.12) % (Math.PI * 2);
          const pulseR = r + (1 + Math.sin(ph)) * 3.2;
          ctx.beginPath();
          ctx.arc(projected[0], projected[1], pulseR, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${colorRgb}, ${0.38 * (1 - (pulseR - r) / 6.4)})`;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(projected[0], projected[1], r, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${colorRgb}, 0.95)`;
        ctx.shadowColor = `rgba(${colorRgb}, 0.85)`;
        ctx.shadowBlur = isActive ? 10 : 6;
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      raf = requestAnimationFrame(frame);
    }

    const onPointerDown = (e: PointerEvent) => {
      dragState = { x: e.clientX, y: e.clientY, l: lambda, p: phi };
      setDragging(true);
      setTooltip(null);
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerUp = () => {
      dragState = null;
      setDragging(false);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (dragState) {
        lambda = dragState.l + (e.clientX - dragState.x) * 0.35;
        phi = Math.max(-75, Math.min(75, dragState.p - (e.clientY - dragState.y) * 0.35));
        return;
      }

      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      let best: PositionedPoint | null = null;
      let bestDist = 14;

      for (const pt of pointsRef.current) {
        if (pt._x == null || pt._y == null) continue;
        const dist = Math.hypot(pt._x - mx, pt._y - my);
        if (dist < bestDist) {
          bestDist = dist;
          best = pt;
        }
      }

      if (best && best._x != null && best._y != null) {
        setTooltip({
          x: best._x,
          y: best._y,
          label: formatLocation(best),
          detail: `${best.sessions} session${best.sessions === 1 ? "" : "s"} · ${best.activeNow} active`,
        });
      } else {
        setTooltip(null);
      }
    };

    const onPointerLeave = () => {
      setTooltip(null);
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(stage);

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerleave", onPointerLeave);

    const arcTimer = setInterval(spawnArc, 1400);

    loadLandDots().then((loadedDots) => {
      if (stopped) return;
      dots = loadedDots;
      for (let i = 0; i < 3; i++) spawnArc();
    });

    raf = requestAnimationFrame(frame);

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      clearInterval(arcTimer);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
    };
  }, []);

  const activeNow = data?.totals.activeNow ?? 0;

  const topPills = useMemo(() => {
    const pts = data?.points ?? [];
    if (pts.length === 0) return [];

    // Aggregate by country/city prioritizing active visitors, then 24h sessions
    const activePts = pts.filter((p) => p.activeNow > 0);
    if (activePts.length > 0) {
      return activePts.slice(0, 3).map((p) => ({
        label: shortLocation(p),
        count: p.activeNow,
        isActive: true,
      }));
    }

    const byCountry = new Map<string, number>();
    for (const p of pts) {
      const key = p.country ?? p.city ?? "Unknown";
      byCountry.set(key, (byCountry.get(key) ?? 0) + p.sessions);
    }
    return Array.from(byCountry.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([label, count]) => ({ label, count, isActive: false }));
  }, [data]);

  return (
    <section className={styles.globeCard} aria-label="Live Global Pulse">
      <div className={styles.globeAmbient} aria-hidden="true" />

      <div className={styles.globeHeader}>
        <div className={styles.globeTitleGroup}>
          <span className="adm-dot adm-dot-emerald is-pulsing" aria-hidden="true" />
          <span className={styles.globeTitle}>LIVE GLOBAL PULSE</span>
        </div>
        <Link href="/admin/analytics" className={styles.globeMapLink}>
          Open Live Map →
        </Link>
      </div>

      <div className={styles.globeStage} ref={stageRef}>
        <canvas
          ref={canvasRef}
          className={`${styles.globeCanvas} ${dragging ? styles.isDragging : ""}`}
          aria-label="Interactive rotating global traffic globe"
        />
        {tooltip && (
          <div
            className={styles.globeTooltip}
            style={{ left: `${tooltip.x}px`, top: `${tooltip.y}px` }}
          >
            <div style={{ fontWeight: 600 }}>{tooltip.label}</div>
            <div style={{ color: "var(--adm-text-2)" }}>{tooltip.detail}</div>
          </div>
        )}
      </div>

      <div className={styles.globeFooter}>
        <div className={styles.globeCountWrap}>
          <span className={styles.globeCount}>{activeNow.toLocaleString("en-US")}</span>
          <span className={styles.globeStatusText}>
            {activeNow > 0
              ? `active right now${data?.totals.countries ? ` · ${data.totals.countries} regions` : ""}`
              : "active right now · Monitoring traffic"}
          </span>
        </div>

        {topPills.length > 0 && (
          <div className={styles.globePills}>
            {topPills.map((pill) => (
              <span
                key={pill.label}
                className={`${styles.globeCountryPill} ${pill.isActive ? styles.isActive : ""}`}
              >
                <span>{pill.label}</span>
                <span style={{ color: "var(--adm-text-3)" }}>·</span>
                <span>{pill.count}</span>
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

async function loadLandDots(): Promise<DotPoint[]> {
  try {
    const res = await fetch(WORLD_TOPOLOGY_URL);
    if (!res.ok) return [];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const topo: any = await res.json();
    const countriesObj = topo?.objects?.countries;
    if (!countriesObj) return [];
    const land = topojson.feature(topo, countriesObj);
    const dots: DotPoint[] = [];
    const step = 3.2;
    for (let lat = -80; lat <= 80; lat += step) {
      const count = Math.max(6, Math.round((360 / step) * Math.cos(lat * D2R)));
      for (let i = 0; i < count; i++) {
        const lon = -180 + (360 * i) / count;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        if (geoContains(land as any, [lon, lat])) {
          dots.push({ p: [lon, lat] });
        }
      }
    }
    return dots;
  } catch {
    return [];
  }
}

"use client";

import { DiagramDefs } from "./diagram-defs";
import { DiagramBackground } from "./diagram-background";
import { PipeNetwork } from "./pipe-network";
import { FlowLayer } from "./flow-layer";
import { TankCylinder } from "./symbols/tank-cylinder";
import { GateValve } from "./symbols/gate-valve";
import { BallValve } from "./symbols/ball-valve";
import { PeristalticPump } from "./symbols/peristaltic-pump";
import { PressureSwitch } from "./symbols/pressure-switch";
import { TankLevelProbes } from "./symbols/tank-level-probes";
import {
  AnalysisChamber,
  AnalysisChamberBody,
  AnalysisChamberFlow,
} from "./symbols/analysis-chamber";
import { HoneycombWindow } from "./symbols/honeycomb-window";
import { InternalChamber } from "./symbols/internal-chamber";
import { InterchangerArm } from "./symbols/interchanger-arm";
import { ChamberLock } from "./symbols/chamber-lock";
import { MaintenanceDoor } from "./symbols/maintenance-door";
import { ChamberLeakSensor } from "./symbols/chamber-leak-sensor";
import { FlowMeter } from "./symbols/flow-meter";
import { MeasurementProgress } from "./symbols/measurement-progress";

// viewBox width preserved at 932 from the earlier layout; rightmost content
// is now the internal chamber (~x=742) so the right margin is intentionally wide.
const VIEWBOX_WIDTH = 932;
const VIEWBOX_HEIGHT = 600;

/**
 * Left margin for the tank level readout, which sits outside the recirculation
 * tank on its left (close to x=0). The viewBox starts at -LEFT_MARGIN, so the
 * whole drawing (three layers and hotspots alike) shows shifted right; only
 * the background is moved back to cover the visible area. The right side has
 * room: the rightmost content ends well before x=932.
 */
const LEFT_MARGIN = 20;

/** Analysis chamber geometry — shared by its three layer pieces. */
const CHAMBER = { x: 594, y: 310, width: 132, height: 88 };

/**
 * The diagram is drawn as three stacked SVGs with the same viewBox, each in
 * its own compositor layer:
 *   1. base     — background, pipes, analysis-chamber body (static)
 *   2. flow     — the moving particles (the only thing animating normally)
 *   3. symbols  — every component, glows included, plus the hotspots
 * With everything in one SVG, Chrome repainted the blurred glows on every
 * animation frame (up to the screen's refresh rate) and the GPU went to
 * 70-80 %. Split like this, only the cheap particle layer repaints, and the
 * stacking order (pipes < particles < components) is the same as before.
 * Glow filters/gradients are defined once in the base layer and referenced
 * from the symbols layer (same document, so url(#id) resolves).
 */
const LAYER_SVG = {
  viewBox: `${-LEFT_MARGIN} 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`,
  preserveAspectRatio: "xMidYMid meet",
} as const;
const OVERLAY_CLASS = "absolute inset-0 h-full w-full";
const OWN_LAYER = { willChange: "transform" } as const;

/**
 * Visual state the diagram renders. Field names are the diagram's own
 * vocabulary; the useScadaTelemetry hook maps real equipment telemetry into
 * this shape. `interchangerMode` only drives the arm's physical pose — the raw
 * position string is shown in the parameters panel, not here.
 */
export interface ScadaDiagramState {
  waterValve: boolean;
  brineValve: boolean;
  retroValveOut: boolean;
  retroValveIn: boolean;
  inletValve: boolean;
  outletValve: boolean;
  pumpState: "FORWARD" | "REVERSE" | "STOP";
  interchangerMode: "NORMAL" | "RECAL";
  detectorMeasuring: boolean;
  generatorHvOn: boolean;
  pressureOk: boolean;
  tankLevelOk: boolean;
  tankPercentLevel: number;
  chamberLocked: boolean;
  maintenanceDoorClosed: boolean;
  chamberLeakOk: boolean;
  flowRate: number;
  flowRateOut: number;
  /** Measurement in progress (null/absent = no run active, or no live data). */
  measurementProgress?: {
    /** 0–1 of the acquisition target already reached. */
    fraction: number;
    /** Estimated real time left, already formatted ("2:58"), or null. */
    remaining: string | null;
  } | null;
}

/** Modules that can be rendered as clickable action targets (Operator screen).
 * Grows module by module as the operator rollout advances. */
export type ActionableModule =
  | "interchanger"
  | "circulation"
  | "vacuum"
  | "generator";

/** Clickable region per actionable module (diagram viewBox coordinates). */
const MODULE_HOTSPOTS: Record<
  ActionableModule,
  { x: number; y: number; width: number; height: number }
> = {
  // Interchanger arm + analysis chamber area.
  interchanger: { x: 556, y: 300, width: 182, height: 106 },
  // Recirculation tank + its two retro valves — where the operator's
  // circulation actions (fill / empty / operation mode) take effect.
  circulation: { x: 36, y: 410, width: 226, height: 118 },
  // The internal chamber holds both the X-ray tube (upper) and the detector
  // (lower), and is the volume the vacuum system pumps down. Split
  // horizontally so each module gets an unambiguous click target: the tube
  // half for the generator, the lower half — with the leak sensor and the
  // maintenance door — for the vacuum.
  generator: { x: 742, y: 304, width: 126, height: 50 },
  vacuum: { x: 742, y: 356, width: 126, height: 58 },
};

interface ProcessDiagramProps {
  /** Live diagram state, mapped from telemetry by useScadaTelemetry. */
  state: ScadaDiagramState;
  /** Whether to render P&ID tags (TK-101, PV-101, etc.). Default off; the Service screen turns it on. */
  showTags?: boolean;
  /** Modules rendered with a clickable hotspot (halo on hover + pulsing dot). */
  actionableModules?: ActionableModule[];
  onModuleClick?: (module: ActionableModule) => void;
}

export function ProcessDiagram({
  state,
  showTags = false,
  actionableModules,
  onModuleClick,
}: ProcessDiagramProps) {
  // Helper: returns the tag string only when tags are enabled, undefined otherwise
  const t = (tag: string) => (showTags ? tag : undefined);

  const sampleState = state;

  // Safety interlock chain: the X-ray tube may only emit when the analysis
  // chamber is sealed, the maintenance door is closed, AND the leak sensor
  // reports dry. The honeycomb window and tube beam follow this gated state.
  const effectiveHvOn =
    sampleState.generatorHvOn &&
    sampleState.chamberLocked &&
    sampleState.maintenanceDoorClosed &&
    sampleState.chamberLeakOk;

  // ON-STREAM: liquid is moving whenever the measured flow says so — the
  // process stream flows through the equipment even with the pump stopped.
  const flowing = sampleState.pumpState !== "STOP" || sampleState.flowRate > 0.1;
  // Outlet counts as flowing only when meaningful vs the inlet (>5%) — filters
  // sensor noise (e.g. out=8 while in=1591 during a chamber blockage).
  const flowingOut =
    sampleState.flowRateOut > 0.1 &&
    sampleState.flowRateOut > sampleState.flowRate * 0.05;

  return (
    <div className="relative w-full overflow-hidden rounded-2xl border border-white/10 bg-[#020617] shadow-2xl">
      {/* === 1. BASE LAYER (static) — sizes the container === */}
      <svg {...LAYER_SVG} className="w-full h-auto">
        <DiagramDefs />
        <g transform={`translate(${-LEFT_MARGIN} 0)`}>
          <DiagramBackground width={VIEWBOX_WIDTH} height={VIEWBOX_HEIGHT} />
        </g>

        {/* Pipes go below all components */}
        <PipeNetwork />

        {/* Chamber body sits under the in-chamber particles */}
        <AnalysisChamberBody
          {...CHAMBER}
          interchangerMode={sampleState.interchangerMode}
        />
      </svg>

      {/* === 2. FLOW LAYER — animated particles travelling along active pipes === */}
      <svg
        {...LAYER_SVG}
        className={`${OVERLAY_CLASS} pointer-events-none`}
        style={OWN_LAYER}
        aria-hidden="true"
      >
        <FlowLayer state={sampleState} />
        <AnalysisChamberFlow
          {...CHAMBER}
          interchangerMode={sampleState.interchangerMode}
          pumping={flowing}
        />
      </svg>

      {/* === 3. SYMBOLS LAYER (static except alarm blinkers) === */}
      <svg {...LAYER_SVG} className={OVERLAY_CLASS} style={OWN_LAYER}>
        {/* === TANKS (left column) === */}
        <TankCylinder
          x={50}
          y={75}
          label="Water"
          fluidColor="#3b82f6"
          fluidLevel={0.75}
          tag={t("TK-101")}
        />
        <TankCylinder
          x={50}
          y={185}
          label="Brine"
          fluidColor="#fbbf24"
          fluidLevel={0.6}
          tag={t("TK-102")}
        />
        <TankCylinder
          x={50}
          y={425}
          label="Recirculation Tank"
          labelPosition="above"
          fluidColor="#d97706"
          fluidLevel={Math.min(1, Math.max(0, sampleState.tankPercentLevel / 100))}
          tag={t("TK-103")}
        />
        {/* Level instrumentation — two measuring probes inside the tank */}
        <TankLevelProbes
          tankX={50}
          tankY={425}
          tankWidth={110}
          tankHeight={80}
          levelOk={sampleState.tankLevelOk}
          percentLevel={sampleState.tankPercentLevel}
        />

        {/* === VALVES on tank outputs === */}
        <GateValve
          x={207}
          y={110}
          isOpen={sampleState.waterValve}
          label="Water in Valve"
          tag={t("PV-101")}
        />
        <GateValve
          x={207}
          y={220}
          isOpen={sampleState.brineValve}
          label="Brine in Valve"
          tag={t("PV-102")}
        />
        {/* Retro Valve IN (top): the pump PULLS liquid from the recirculation
            tank into the feed line through this valve. Label goes ABOVE so it
            isn't hidden by the valve below. */}
        <GateValve
          x={207}
          y={440}
          isOpen={sampleState.retroValveIn}
          label="Retro Valve in"
          tag={t("PV-104")}
          labelPosition="top"
        />

        {/* Retro Valve OUT (bottom): with the Outlet Valve closed, the flow
            leaving the analysis chamber returns to the recirculation tank
            through this valve (chamber drain → tank). */}
        <GateValve
          x={207}
          y={490}
          isOpen={sampleState.retroValveOut}
          label="Retro Valve out"
          tag={t("PV-103")}
        />

        {/* === PERISTALTIC PUMP — aligned with Water+Brine merger at y=165 === */}
        <PeristalticPump
          x={660}
          y={165}
          state={sampleState.pumpState}
          tag={t("P-101")}
          labelPosition="right"
        />

        {/* === INLET VALVE — now a liquid bypass around the peristaltic pump === */}
        {/* Feed (before pump) → Inlet Valve → pump-output line (after pump). */}
        {/* Formerly the atmospheric/gas line to the detector (both removed). */}
        <GateValve
          x={738}
          y={211}
          isOpen={sampleState.inletValve}
          label="Inlet Valve"
          tag={t("PV-201")}
          labelPosition="right"
          orientation="vertical"
        />

        {/* === CENTRAL ASSEMBLY — two chambers facing each other === */}
        {/* Analysis chamber (left): sample flows in (top) and out (bottom).
            Body is in the base layer and its particles in the flow layer. */}
        <AnalysisChamber
          {...CHAMBER}
          tag={t("AC-001")}
          interchangerMode={sampleState.interchangerMode}
        />

        {/* Honeycomb window between the chambers — radiation crosses here. */}
        <HoneycombWindow
          x={726}
          y={324}
          width={14}
          height={60}
          active={effectiveHvOn}
        />

        {/* Measurement in progress — read-out above the internal chamber. */}
        {sampleState.measurementProgress && (
          <MeasurementProgress
            x={744}
            y={268}
            width={118}
            fraction={sampleState.measurementProgress.fraction}
            remaining={sampleState.measurementProgress.remaining}
          />
        )}

        {/* Internal chamber (right): X-ray tube + detector, aimed at the window. */}
        <InternalChamber
          x={744}
          y={310}
          width={118}
          height={88}
          hvOn={effectiveHvOn}
          measuring={sampleState.detectorMeasuring}
          pointX={733}
          pointY={354}
          showTags={showTags}
        />

        {/* Interchanger arm — pivot OUTSIDE the chamber on the left wall, mid-height. */}
        {/* In RECAL the arm reaches in through the wall to place the recal target  */}
        {/* in front of the window; in NORMAL it parks pointing left, outside.       */}
        <InterchangerArm
          pivotX={580}
          pivotY={354}
          recalTipX={714}
          recalTipY={354}
          parkRotation={180}
          mode={sampleState.interchangerMode}
          tag={t("IC-001")}
        />
        {/* === CHAMBER LOCK — safety interlock on the analysis chamber lid === */}
        {/* Positioned well left of the PressureSwitch and chamber, label on the */}
        {/* far side of the balloon so nothing overlaps either instrument.        */}
        <ChamberLock
          x={515}
          y={320}
          locked={sampleState.chamberLocked}
          connectX={594}
          connectY={320}
          label="Chamber Lock"
          tag={t("ZS-001")}
          labelPosition="left"
        />

        {/* === CHAMBER LEAK SENSOR — leak detector probe in the internal chamber === */}
        {/* Two-prong electrode at the bottom-LEFT of the internal chamber, opposite  */}
        {/* the maintenance door. If water reaches it (e.g. a window/seal failure),   */}
        {/* the HV is interlocked off as an emergency response.                       */}
        <ChamberLeakSensor
          x={760}
          y={398}
          dry={sampleState.chamberLeakOk}
          tag={t("LD-001")}
        />

        {/* === MAINTENANCE DOOR — access panel at the bottom-RIGHT of the internal chamber === */}
        {/* Opens for service on the tube/detector side; while open the HV is interlocked off. */}
        <MaintenanceDoor
          x={806}
          y={398}
          width={48}
          height={8}
          closed={sampleState.maintenanceDoorClosed}
          openAngle={30}
        />


        {/* === FLOW METER — inline flow element just BEFORE the analysis chamber inlet === */}
        {/* Co-located with the inlet pressure switch (PS on the left, FE on the right) */}
        {/* so the two critical inlet readings sit together right at the chamber.         */}
        <FlowMeter
          x={660}
          y={288}
          flowRate={sampleState.flowRate}
          active={sampleState.flowRate > 0.1}
          tag={t("FE-101")}
          displaySide="right"
          unit=""
        />

        {/* === FLOW METER — inline flow element at the chamber outlet === */}
        {/* Measures the flow exiting the analysis chamber, before the drain joins  */}
        {/* the retro-in line. Display sits to the left like the inlet meter.       */}
        <FlowMeter
          x={660}
          y={450}
          flowRate={sampleState.flowRateOut}
          active={flowingOut}
          tag={t("FE-102")}
          unit=""
        />

        {/* === PRESSURE SWITCH — measures pressure of sample entering the analysis chamber === */}
        {/* Tapped just above the chamber inlet (after the bypass merges). */}
        <PressureSwitch
          x={610}
          y={265}
          pressureOk={sampleState.pressureOk}
          connectX={660}
          connectY={270}
          label="Pressure"
          tag={t("PS-101")}
        />

        {/* === OUTLET VALVE — on the analysis chamber drain, before off-screen vent === */}
        <BallValve
          x={660}
          y={532}
          isOpen={sampleState.outletValve}
          label="Outlet Valve"
          tag={t("PV-301")}
          labelPosition="right"
          orientation="vertical"
        />

        {/* === ACTIONABLE HOTSPOTS (Operator screen) ===
            Top layer: a dashed halo marks each module the operator can act on;
            clicking focuses the module's action cards in the Opciones panel. */}
        {actionableModules?.map((module) => {
          const h = MODULE_HOTSPOTS[module];
          if (!h) return null;
          return (
            <g
              key={module}
              onClick={() => onModuleClick?.(module)}
              className="cursor-pointer"
            >
              <rect
                x={h.x}
                y={h.y}
                width={h.width}
                height={h.height}
                rx={10}
                strokeWidth={1.2}
                strokeDasharray="6 4"
                className="fill-transparent stroke-cyan-400/25 transition-all duration-300 hover:fill-cyan-400/[0.05] hover:stroke-cyan-300/80"
              >
                <title>Módulo accionable — clic para ver opciones</title>
              </rect>
              {/* Pulsing "actionable" beacon at the hotspot corner */}
              <circle
                cx={h.x + 9}
                cy={h.y + 9}
                r={3}
                className="pointer-events-none fill-cyan-400"
              >
                <animate
                  attributeName="opacity"
                  values="1;0.2;1"
                  dur="2.2s"
                  repeatCount="indefinite"
                />
              </circle>
            </g>
          );
        })}

      </svg>
    </div>
  );
}

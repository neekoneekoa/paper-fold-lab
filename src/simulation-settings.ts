export type SimulationSettings = {
  enabled: boolean;
  gravityEnabled: boolean;
  gravity: number;
  collisions: boolean;
};

export const defaultSimulationSettings: SimulationSettings = {
  enabled: true,
  gravityEnabled: true,
  gravity: 9.81,
  collisions: true,
};

export function normalizeSimulationSettings(value?: Partial<SimulationSettings> | null): SimulationSettings {
  return {
    enabled: value?.enabled !== false,
    gravityEnabled: value?.gravityEnabled !== false,
    gravity: typeof value?.gravity === 'number' && Number.isFinite(value.gravity)
      ? Math.max(0, Math.min(50, value.gravity))
      : defaultSimulationSettings.gravity,
    collisions: value?.collisions !== false,
  };
}
